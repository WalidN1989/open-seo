import { CommunicationsReport } from "./voice/CommunicationsReport";
import { getCustomerWorkflowAvailability } from "@/serverFunctions/customer-workflow";
import { usePendingHandoffs, HandoffStatus } from "./whatsapp/HandoffPending";
import { PushNotificationSettings } from "@/client/features/notifications/PushNotificationSettings";
/* oxlint-disable max-lines, max-lines-per-function, complexity */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import type React from "react";
import {
  Bot,
  Cable,
  FileText,
  MessageCircleMore,
  Plus,
  Search,
  UserRound,
  Webhook,
  Download,
  CheckCircle2,
  MessageSquarePlus,
  Settings2,
  ArrowLeft,
  X,
  Trash2,
} from "lucide-react";
import { toast } from "sonner";
import { AssistantConfigSection } from "./whatsapp/AssistantConfigSection";
import { CasesSection } from "./voice/CasesSection";
import { PhoneCallsSection } from "./voice/PhoneCallsSection";
import { ContactEditButton } from "./crm/ContactEditButton";
import {
  AskedQuestionsSection,
  InstantAnswersSection,
} from "./whatsapp/AssistantKnowledgeSections";
import {
  createIntegration,
  createWebhookEndpoint,
  createWhatsappConnection,
  updateWhatsappConnection,
  createWhatsappAutomation,
  createWhatsappCampaign,
  createWhatsappOrder,
  createWhatsappTemplate,
  getIntegrationsWorkspace,
  getWhatsappWorkspace,
  markWhatsappConversationRead,
  getWhatsappOperations,
  launchWhatsappCampaign,
  deleteWhatsappCampaign,
  retryWebhookDelivery,
  testWebhookEndpoint,
  testIntegration,
  sendWhatsappMessage,
  updateWhatsappConversation,
  updateWhatsappContactProfile,
  addWhatsappContactTag,
  upsertWhatsappContactAttribute,
  createWhatsappInternalNote,
  runIntegrationAction,
} from "@/serverFunctions/communications";
import {
  deleteWhatsappTemplate,
  refreshWhatsappTemplate,
} from "@/serverFunctions/communications-admin";
import { createCrmContact } from "@/serverFunctions/crm";
import { OrderRequestsSection } from "./whatsapp/OrderRequestsSection";
import { getStandardErrorMessage } from "@/client/lib/error-messages";
import {
  createWhatsappConnectionSchema,
  updateWhatsappConnectionSchema,
} from "@/types/schemas/communications";
import { integrationProviders } from "@/shared/integration-providers";
import { formatWhatsappTimestamp } from "@/shared/whatsapp-time";

const whatsappConversationStatuses = ["open", "pending", "closed"] as const;
/** Sections whose data the inbox poll has no reason to carry. */
const OPERATIONS_SECTIONS = new Set([
  "Templates",
  "Campaigns",
  "Automation",
  "Order Requests",
  "Completed",
  "Reports",
]);

const whatsappSections = [
  "Inbox",
  "Contacts",
  "Templates",
  "Campaigns",
  "Automation",
  "AI Config",
  "Instant Answers",
  "Questions & Blog",
  "Order Requests",
  "Completed",
  "Reports",
  "Settings",
] as const;

const whatsappSettingsGroups = [
  { label: "Messaging", sections: ["Templates", "Campaigns"] },
  {
    label: "Intelligence",
    sections: [
      "Automation",
      "AI Config",
      "Instant Answers",
      "Questions & Blog",
    ],
  },
  { label: "Workspace", sections: ["Reports", "Settings"] },
] as const;

function formatConversationAge(value?: string | null) {
  if (!value) return "00:00";
  const elapsedSeconds = Math.max(
    0,
    Math.floor((Date.now() - new Date(value).getTime()) / 1_000),
  );
  const hours = Math.floor(elapsedSeconds / 3_600);
  const minutes = Math.floor((elapsedSeconds % 3_600) / 60);
  return `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}`;
}

const quoteCsvValue = (value: string) => `"${value.replaceAll('"', '""')}"`;

function exportWhatsappContacts(data: {
  contacts: Array<{
    id: string;
    firstName: string;
    lastName: string | null;
    email: string | null;
    phone: string | null;
    whatsappPhone: string | null;
  }>;
  contactProfiles: Array<{
    contactId: string;
    marketingOptIn: boolean;
    utilityOptIn: boolean;
  }>;
  tags: Array<{ id: string; name: string }>;
  contactTagAssignments: Array<{ contactId: string; tagId: string }>;
}) {
  const rows = data.contacts.map((contact) => {
    const profile = data.contactProfiles.find(
      (item) => item.contactId === contact.id,
    );
    const tagIds = new Set(
      data.contactTagAssignments
        .filter((item) => item.contactId === contact.id)
        .map((item) => item.tagId),
    );
    return [
      contact.firstName,
      contact.lastName ?? "",
      contact.email ?? "",
      contact.phone ?? "",
      contact.whatsappPhone ?? "",
      data.tags
        .filter((tag) => tagIds.has(tag.id))
        .map((tag) => tag.name)
        .join("; "),
      profile?.marketingOptIn ? "yes" : "no",
      profile?.utilityOptIn ? "yes" : "no",
    ];
  });
  const csv = [
    [
      "First name",
      "Last name",
      "Email",
      "Phone",
      "WhatsApp phone",
      "Tags",
      "Marketing opt-in",
      "Utility opt-in",
    ],
    ...rows,
  ]
    .map((row) => row.map((value) => quoteCsvValue(value)).join(","))
    .join("\n");
  const url = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = `whatsapp-contacts-${new Date().toISOString().slice(0, 10)}.csv`;
  anchor.click();
  URL.revokeObjectURL(url);
}

/**
 * What each status means to the person reading it. "Pending" said nothing
 * about the thing that matters: the assistant has gone quiet.
 */
const CONVERSATION_STATUS_LABEL: Record<string, string> = {
  open: "Open",
  pending: "Waiting for a person",
  closed: "Solved",
};

type ConversationStatusFilter =
  | "all"
  | (typeof whatsappConversationStatuses)[number];

/**
 * Narrow a select's value against the real status list. A cast would compile
 * even after the options and the list drift apart.
 */
function isConversationStatusFilter(
  value: string,
): value is ConversationStatusFilter {
  return (
    value === "all" ||
    (whatsappConversationStatuses as readonly string[]).includes(value)
  );
}

export function WhatsappWorkspace({
  initialConversationId,
}: { initialConversationId?: string } = {}) {
  const handoffs = usePendingHandoffs();
  const client = useQueryClient();
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [chatControlsFor, setChatControlsFor] = useState<string | null>(null);
  const [mobileConversationOpen, setMobileConversationOpen] = useState(
    Boolean(initialConversationId),
  );
  const [form, setForm] = useState<
    | "connection"
    | "connection-update"
    | "template"
    | "campaign"
    | "automation"
    | "order"
    | "contact"
    | null
  >(null);
  const [editingConnectionId, setEditingConnectionId] = useState<string | null>(
    null,
  );
  const [launchingCampaignId, setLaunchingCampaignId] = useState<string | null>(
    null,
  );
  const [webhookOrigin, setWebhookOrigin] = useState("");
  useEffect(() => setWebhookOrigin(window.location.origin), []);
  const [selectedConversationId, setSelectedConversationId] = useState<
    string | null
  >(initialConversationId ?? null);
  const [conversationSearch, setConversationSearch] = useState("");
  const [conversationStatusFilter, setConversationStatusFilter] =
    useState<ConversationStatusFilter>("all");
  const [tagName, setTagName] = useState("");
  const [attributeKey, setAttributeKey] = useState("");
  const [attributeValue, setAttributeValue] = useState("");
  const [internalNote, setInternalNote] = useState("");
  const [newContactName, setNewContactName] = useState("");
  const [activeSection, setActiveSection] =
    useState<(typeof whatsappSections)[number]>("Inbox");
  const transcriptEndRef = useRef<HTMLDivElement>(null);
  const query = useQuery({
    queryKey: ["whatsapp", "workspace"],
    queryFn: () => getWhatsappWorkspace(),
    // Incoming activity is refreshed only while the inbox is open and visible.
    refetchInterval: activeSection === "Inbox" ? 15_000 : false,
    refetchIntervalInBackground: false,
  });
  const { mutate: markRead } = useMutation({
    mutationFn: (data: { conversationId: string; inboundMessageId: string }) =>
      markWhatsappConversationRead({ data }),
    onSuccess: () =>
      client.invalidateQueries({ queryKey: ["whatsapp", "workspace"] }),
    onError: showError,
  });
  const initialOpen = useRef(initialConversationId);
  useEffect(() => {
    const id = initialOpen.current;
    if (!id || !query.data || activeSection !== "Inbox") return;
    initialOpen.current = undefined;
    const conversation = query.data.conversations.find((row) => row.id === id);
    const inboundMessageId = conversation?.unreadInboundMessageId;
    if (
      inboundMessageId &&
      query.data.messages.some((message) => message.id === inboundMessageId)
    ) {
      markRead({ conversationId: id, inboundMessageId });
    }
  }, [activeSection, markRead, query.data]);
  const operations = useQuery({
    queryKey: ["whatsapp", "operations"],
    queryFn: () => getWhatsappOperations(),
    // Only what these tabs show, and only once one of them is open.
    enabled: OPERATIONS_SECTIONS.has(activeSection),
  });
  const ops = operations.data;
  const connection = useMutation({
    mutationFn: (data: {
      provider: "meta_cloud" | "twilio" | "custom";
      displayPhoneNumber?: string;
      externalAccountId?: string;
      credentialReference?: string;
    }) => createWhatsappConnection({ data }),
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey: ["whatsapp"] });
      setForm(null);
      toast.success("WhatsApp connection saved");
    },
    onError: showError,
  });

  // Rotating a token is a separate action from creating a number: the token is
  // never sent to the browser, so a blank field here means "keep the one you
  // have" rather than "clear it".
  const connectionUpdate = useMutation({
    mutationFn: (data: {
      connectionId: string;
      accessToken?: string;
      displayPhoneNumber?: string;
      phoneNumberId?: string;
      businessAccountId?: string;
    }) => updateWhatsappConnection({ data }),
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey: ["whatsapp"] });
      setForm(null);
      toast.success("Connection updated");
    },
    onError: showError,
  });
  const template = useMutation({
    mutationFn: (data: {
      name: string;
      body: string;
      mediaUrl?: string;
      languageCode: string;
      category: "marketing" | "utility" | "authentication";
      connectionId?: string;
      externalTemplateId?: string;
      status?: "draft" | "approved";
    }) => createWhatsappTemplate({ data }),
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey: ["whatsapp"] });
      setForm(null);
      toast.success(
        "Template sent to WhatsApp for approval — usually minutes, up to a day",
      );
    },
    onError: showError,
  });
  const reply = useMutation({
    mutationFn: (data: { conversationId: string; body: string }) =>
      sendWhatsappMessage({ data }),
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey: ["whatsapp"] });
      toast.success("Message sent");
    },
    onError: showError,
  });
  const updateConversation = useMutation({
    mutationFn: (data: {
      conversationId: string;
      assignedMemberId?: string | null;
      contactId?: string | null;
      status?: "open" | "pending" | "closed";
      replyMode?: "auto" | "manual";
    }) => updateWhatsappConversation({ data }),
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey: ["whatsapp"] });
      toast.success("Conversation updated");
    },
    onError: showError,
  });
  const updateContactProfile = useMutation({
    mutationFn: (data: {
      contactId: string;
      marketingOptIn?: boolean;
      utilityOptIn?: boolean;
      useWhatsappName?: boolean;
    }) => updateWhatsappContactProfile({ data }),
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey: ["whatsapp"] });
    },
    onError: showError,
  });
  const addContactTag = useMutation({
    mutationFn: (data: { contactId: string; name: string }) =>
      addWhatsappContactTag({ data }),
    onSuccess: async () => {
      setTagName("");
      await client.invalidateQueries({ queryKey: ["whatsapp"] });
    },
    onError: showError,
  });
  const saveContactAttribute = useMutation({
    mutationFn: (data: { contactId: string; key: string; value: string }) =>
      upsertWhatsappContactAttribute({ data }),
    onSuccess: async () => {
      setAttributeKey("");
      setAttributeValue("");
      await client.invalidateQueries({ queryKey: ["whatsapp"] });
    },
    onError: showError,
  });
  const addInternalNote = useMutation({
    mutationFn: (data: { conversationId: string; body: string }) =>
      createWhatsappInternalNote({ data }),
    onSuccess: async () => {
      setInternalNote("");
      await client.invalidateQueries({ queryKey: ["whatsapp"] });
    },
    onError: showError,
  });
  const checkTemplate = useMutation({
    mutationFn: (templateId: string) =>
      refreshWhatsappTemplate({ data: { templateId } }),
    onSuccess: async (result) => {
      await client.invalidateQueries({ queryKey: ["whatsapp"] });
      toast.success(
        result.status === "approved"
          ? "Approved by WhatsApp — it can be sent now"
          : result.status === "rejected"
            ? `WhatsApp rejected it${result.reason ? `: ${result.reason}` : ""}`
            : "Still with WhatsApp; check again shortly",
      );
    },
    onError: showError,
  });
  const forgetTemplate = useMutation({
    mutationFn: (templateId: string) =>
      deleteWhatsappTemplate({ data: { templateId } }),
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey: ["whatsapp"] });
      toast.success("Template deleted");
    },
    onError: showError,
  });
  const campaign = useMutation({
    mutationFn: (data: {
      name: string;
      connectionId: string;
      templateId: string;
    }) => createWhatsappCampaign({ data }),
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey: ["whatsapp"] });
      setForm(null);
      toast.success("Campaign draft created");
    },
    onError: showError,
  });
  const deleteCampaign = useMutation({
    mutationFn: (campaignId: string) =>
      deleteWhatsappCampaign({ data: { campaignId } }),
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey: ["whatsapp"] });
      toast.success("Campaign deleted");
    },
    onError: showError,
  });
  const launchCampaign = useMutation({
    mutationFn: (data: {
      campaignId: string;
      variables: Record<string, string>;
    }) => launchWhatsappCampaign({ data }),
    onSuccess: async (result) => {
      await client.invalidateQueries({ queryKey: ["whatsapp"] });
      setLaunchingCampaignId(null);
      toast.success(
        `Campaign finished: ${result.sent} sent, ${result.failed} failed, ${result.skipped} skipped`,
      );
    },
    onError: showError,
  });
  const automation = useMutation({
    mutationFn: (data: {
      name: string;
      triggerType: "keyword";
      matchValue?: string;
      responseTemplateId: string;
    }) => createWhatsappAutomation({ data }),
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey: ["whatsapp"] });
      setForm(null);
      toast.success("Automation activated");
    },
    onError: showError,
  });
  const order = useMutation({
    mutationFn: (data: {
      summary: string;
      amountCents: number;
      conversationId?: string;
    }) => createWhatsappOrder({ data }),
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey: ["whatsapp"] });
      setForm(null);
      toast.success("Order request created");
    },
    onError: showError,
  });
  const createContact = useMutation({
    mutationFn: (data: {
      firstName: string;
      lastName?: string;
      email?: string;
      phone?: string;
      whatsappPhone?: string;
    }) => createCrmContact({ data }),
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey: ["whatsapp"] });
      setForm(null);
      toast.success("Contact created");
    },
    onError: showError,
  });
  const createAndLinkContact = useMutation({
    mutationFn: async (data: {
      conversationId: string;
      displayName: string;
      whatsappPhone: string;
    }) => {
      const nameParts = data.displayName.trim().split(/\s+/);
      const firstName = nameParts.shift()!;
      const contact = await createCrmContact({
        data: {
          firstName,
          lastName: nameParts.join(" ") || undefined,
          phone: data.whatsappPhone,
          whatsappPhone: data.whatsappPhone,
        },
      });
      await updateWhatsappConversation({
        data: {
          conversationId: data.conversationId,
          contactId: contact.id,
        },
      });
      return contact;
    },
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey: ["whatsapp"] });
      setNewContactName("");
      toast.success("Contact created and linked to this conversation");
    },
    onError: showError,
  });
  useEffect(() => {
    const conversations = query.data?.conversations;
    if (
      conversations?.length &&
      !conversations.some(
        (conversation) => conversation.id === selectedConversationId,
      )
    ) {
      setSelectedConversationId(conversations[0].id);
    }
  }, [query.data?.conversations, selectedConversationId]);
  const currentConversationId =
    selectedConversationId ?? query.data?.conversations[0]?.id;
  const latestMessageId = query.data?.messages.findLast(
    (message) => message.conversationId === currentConversationId,
  )?.id;
  useEffect(() => {
    if (activeSection !== "Inbox") return;
    const transcript = transcriptEndRef.current?.parentElement;
    const scrollToLatest = () => {
      if (transcript) transcript.scrollTop = transcript.scrollHeight;
    };
    const frame = requestAnimationFrame(() => {
      scrollToLatest();
    });
    // The shell and responsive header can settle after the query renders.
    // Keep the newest message visible when the available chat height changes.
    const observer = new ResizeObserver(scrollToLatest);
    if (transcript) observer.observe(transcript);
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
    };
  }, [activeSection, latestMessageId, selectedConversationId]);
  if (query.isLoading) return <Loading />;
  if (query.isError) return <ErrorBox error={query.error} />;
  const data = query.data!;
  const unreadCount = data.conversations.filter(
    (conversation) => conversation.unreadInboundMessageId,
  ).length;
  const configuredConnections = data.connections
    .filter((sender) => sender !== undefined)
    .toSorted(
      (a, b) =>
        Number(b.provider === "twilio" && b.status === "connected") -
        Number(a.provider === "twilio" && a.status === "connected"),
    );
  const editingConnection = configuredConnections.find(
    (sender) => sender.id === editingConnectionId,
  );
  const messageCount = (direction?: string, status?: string) =>
    (ops?.messageStats ?? [])
      .filter(
        (item) =>
          (!direction || item.direction === direction) &&
          (!status || item.status === status),
      )
      .reduce((sum, item) => sum + item.count, 0);
  const selectedConversation =
    data.conversations.find((item) => item.id === selectedConversationId) ??
    data.conversations[0];
  const selectedContact = data.contacts.find(
    (contact) => contact.id === selectedConversation?.contactId,
  );
  const selectedMessages = selectedConversation
    ? data.messages.filter(
        (message) => message.conversationId === selectedConversation.id,
      )
    : [];
  const selectedProfile = data.contactProfiles.find(
    (profile) => profile.contactId === selectedContact?.id,
  );
  const selectedTagIds = new Set(
    data.contactTagAssignments
      .filter((assignment) => assignment.contactId === selectedContact?.id)
      .map((assignment) => assignment.tagId),
  );
  const selectedTags = data.tags.filter((tag) => selectedTagIds.has(tag.id));
  const selectedAttributes = data.contactAttributes.filter(
    (attribute) => attribute.contactId === selectedContact?.id,
  );
  const selectedNotes = data.internalNotes.filter(
    (note) => note.conversationId === selectedConversation?.id,
  );
  const visibleConversations = data.conversations.filter((conversation) => {
    if (
      conversationStatusFilter !== "all" &&
      conversation.status !== conversationStatusFilter
    )
      return false;
    const term = conversationSearch.trim().toLowerCase();
    if (!term) return true;
    const contact = data.contacts.find(
      (candidate) => candidate.id === conversation.contactId,
    );
    return [
      conversation.externalConversationId,
      contact?.firstName,
      contact?.lastName,
      contact?.phone,
      contact?.whatsappPhone,
    ].some((value) => value?.toLowerCase().includes(term));
  });
  const workspaceTabs = [
    "Inbox",
    "Contacts",
    "Order Requests",
    "Completed",
  ] as const;
  const isSettings = !workspaceTabs.some(
    (section) => section === activeSection,
  );
  return (
    <div className="wa-workspace">
      <nav aria-label="WhatsApp workspace" className="wa-navigation">
        {workspaceTabs.map((section) => (
          <button
            key={section}
            aria-current={activeSection === section ? "page" : undefined}
            className={`shrink-0 border-b-2 px-3 py-2 text-sm transition-colors ${activeSection === section ? "border-primary font-semibold text-base-content" : "border-transparent text-base-content/60 hover:text-base-content"}`}
            onClick={() => {
              setActiveSection(section);
              setForm(null);
            }}
          >
            {section === "Order Requests" ? "Orders" : section}
            {section === "Inbox" && unreadCount > 0 ? (
              <span
                className="rounded-full bg-red-600 px-1.5 text-xs font-semibold text-white"
                aria-label={`${unreadCount} unread chats`}
              >
                {unreadCount}
              </span>
            ) : null}
          </button>
        ))}
        <button
          className={`btn btn-sm ml-auto ${isSettings ? "wa-settings-active" : "btn-ghost"}`}
          aria-current={isSettings ? "page" : undefined}
          aria-label="Settings"
          onClick={() => {
            setActiveSection("Automation");
            setForm(null);
          }}
        >
          <Settings2 className="size-4" />{" "}
          <span className="hidden min-[390px]:inline">Settings</span>
        </button>
      </nav>
      <div className={isSettings ? "wa-settings-layout" : "wa-content"}>
        {isSettings ? (
          <aside className="wa-settings-nav" aria-label="WhatsApp settings">
            <button
              className="btn btn-ghost btn-sm mb-5 justify-start"
              onClick={() => {
                setActiveSection("Inbox");
                setForm(null);
              }}
            >
              <ArrowLeft className="size-4" /> Back to inbox
            </button>
            {whatsappSettingsGroups.map((group) => (
              <div key={group.label} className="mb-6">
                <p className="mb-2 px-3 text-[10px] font-medium uppercase tracking-widest text-base-content/50">
                  {group.label}
                </p>
                {group.sections.map((section) => (
                  <button
                    key={section}
                    aria-current={
                      activeSection === section ? "page" : undefined
                    }
                    className={`wa-settings-link ${activeSection === section ? "wa-settings-active" : ""}`}
                    onClick={() => {
                      setActiveSection(section);
                      setForm(null);
                    }}
                  >
                    {section === "Settings"
                      ? "Connection"
                      : section === "AI Config"
                        ? "AI configuration"
                        : section}
                  </button>
                ))}
              </div>
            ))}
          </aside>
        ) : null}
        <div
          className={isSettings ? "wa-settings-content" : "wa-section-content"}
        >
          {form === "connection" ? (
            <SimpleForm
              stacked
              meta={CONNECTION_FIELD_META}
              fields={[
                "displayPhoneNumber",
                "accessToken",
                "externalAccountId",
                "phoneNumberId",
                "businessAccountId",
                "credentialReference",
              ]}
              select={{
                name: "provider",
                options: ["meta_cloud", "twilio", "custom"],
              }}
              onSubmit={(values) => {
                const parsed = createWhatsappConnectionSchema.safeParse(values);
                if (parsed.success) connection.mutate(parsed.data);
              }}
            />
          ) : null}
          {form === "connection-update" ? (
            <SimpleForm
              key={editingConnectionId}
              stacked
              meta={CONNECTION_FIELD_META}
              select={{
                name: "provider",
                options: ["meta_cloud", "twilio", "custom"],
              }}
              fields={[
                "connectionId",
                "accessToken",
                "displayPhoneNumber",
                "externalAccountId",
                "phoneNumberId",
                "businessAccountId",
              ]}
              locked={["connectionId"]}
              defaults={{
                connectionId: editingConnection?.id,
                provider: editingConnection?.provider,
                displayPhoneNumber:
                  editingConnection?.displayPhoneNumber ?? undefined,
                externalAccountId:
                  editingConnection?.externalAccountId ?? undefined,
                phoneNumberId: editingConnection?.phoneNumberId ?? undefined,
                businessAccountId:
                  editingConnection?.businessAccountId ?? undefined,
              }}
              onSubmit={(values) => {
                const parsed = updateWhatsappConnectionSchema.safeParse(values);
                if (parsed.success) connectionUpdate.mutate(parsed.data);
              }}
            />
          ) : null}
          {form === "template" ? (
            <SimpleForm
              stacked
              isSubmitting={template.isPending}
              select={{
                name: "category",
                options: ["marketing", "utility", "authentication"],
              }}
              fields={["name", "body", "mediaUrl", "externalTemplateId"]}
              meta={{
                name: { label: "Template name", hint: "For your list only." },
                body: {
                  label: "Message",
                  hint: "What the customer reads. *bold* and emojis work.",
                },
                mediaUrl: {
                  label: "Image link (optional)",
                  hint: "A public https image, such as a product photo from your website.",
                },
                category: {
                  label: "What it is for",
                  hint: "Marketing for offers and news; utility for order or account updates. WhatsApp judges the wording against this.",
                },
                externalTemplateId: {
                  label: "Existing approved ID (optional)",
                  hint: "Only if WhatsApp already approved this template elsewhere. Leave empty and it is submitted for you.",
                },
              }}
              onSubmit={(values) =>
                template.mutate({
                  name: values.name,
                  body: values.body,
                  mediaUrl: values.mediaUrl.trim() || undefined,
                  languageCode: "en",
                  category:
                    values.category === "utility"
                      ? "utility"
                      : values.category === "authentication"
                        ? "authentication"
                        : "marketing",
                  connectionId: data.connections[0]?.id,
                  externalTemplateId: values.externalTemplateId || undefined,
                  status: values.externalTemplateId ? "approved" : "draft",
                })
              }
            />
          ) : null}
          {form === "campaign" ? (
            <SimpleForm
              isSubmitting={campaign.isPending}
              fields={["name"]}
              select={{
                name: "template",
                options: (ops?.templates ?? []).map((item) => item.name),
              }}
              onSubmit={(values) => {
                // Picked by name; the connection is the workspace's own.
                const picked = (ops?.templates ?? []).find(
                  (item) => item.name === values.template,
                );
                const connectionId = data.connections[0]?.id;
                if (!picked || !connectionId) {
                  toast.error(
                    "Create a template and a WhatsApp connection first.",
                  );
                  return;
                }
                campaign.mutate({
                  name: values.name,
                  connectionId,
                  templateId: picked.id,
                });
              }}
            />
          ) : null}
          {form === "automation" ? (
            <SimpleForm
              fields={["name", "matchValue", "responseTemplateId"]}
              onSubmit={(values) =>
                automation.mutate({
                  name: values.name,
                  matchValue: values.matchValue,
                  responseTemplateId: values.responseTemplateId,
                  triggerType: "keyword",
                })
              }
            />
          ) : null}
          {form === "order" ? (
            <SimpleForm
              fields={["summary", "amount", "conversationId"]}
              onSubmit={(values) =>
                order.mutate({
                  summary: values.summary,
                  amountCents: Math.round(Number(values.amount || 0) * 100),
                  conversationId: values.conversationId || undefined,
                })
              }
            />
          ) : null}
          {form === "contact" ? (
            <SimpleForm
              fields={[
                "firstName",
                "lastName",
                "email",
                "phone",
                "whatsappPhone",
              ]}
              onSubmit={(values) =>
                createContact.mutate({
                  firstName: values.firstName,
                  lastName: values.lastName || undefined,
                  email: values.email || undefined,
                  phone: values.phone || undefined,
                  whatsappPhone: values.whatsappPhone || undefined,
                })
              }
            />
          ) : null}
          {activeSection === "Reports" ? (
            <Metrics
              items={[
                ["Connections", data.connections.length],
                [
                  "Open conversations",
                  data.conversations.filter((item) => item.status === "open")
                    .length,
                ],
                [
                  "Waiting for a person",
                  data.conversations.filter((item) => item.status === "pending")
                    .length,
                ],
                ["Templates", (ops?.templates ?? []).length],
                ["Campaigns", (ops?.campaigns ?? []).length],
                ["Automations", (ops?.automations ?? []).length],
                ["Order requests", (ops?.orders ?? []).length],
                ["Inbound messages", messageCount("inbound")],
                ["Outbound messages", messageCount("outbound")],
                ["Failed messages", messageCount(undefined, "failed")],
              ]}
            />
          ) : null}
          {activeSection === "Inbox" ? (
            <section className="wa-inbox">
              {data.conversations.length ? (
                <div
                  className={`wa-inbox-grid ${mobileConversationOpen ? "wa-mobile-chat" : ""}`}
                >
                  <aside className="wa-conversation-list">
                    <div className="space-y-2 border-b border-base-300 p-2.5">
                      <div className="flex gap-1.5">
                        <label className="input input-bordered input-sm flex min-w-0 flex-1 items-center gap-2">
                          <Search className="size-4 opacity-50" />
                          <input
                            aria-label="Search conversations"
                            className="min-w-0 grow"
                            placeholder="Search conversations…"
                            value={conversationSearch}
                            onChange={(event) =>
                              setConversationSearch(event.target.value)
                            }
                          />
                        </label>
                        <button
                          aria-label="Add a WhatsApp contact"
                          className="btn btn-outline btn-square btn-sm"
                          title="Add a contact"
                          onClick={() => {
                            setActiveSection("Contacts");
                            setForm("contact");
                          }}
                        >
                          <MessageSquarePlus className="size-4" />
                        </button>
                      </div>
                      <select
                        aria-label="Filter conversations"
                        className="select select-bordered select-sm w-full"
                        value={conversationStatusFilter}
                        onChange={(event) => {
                          const next = event.currentTarget.value;
                          if (isConversationStatusFilter(next)) {
                            setConversationStatusFilter(next);
                          }
                        }}
                      >
                        <option value="all">All</option>
                        <option value="open">Open</option>
                        <option value="pending">Pending</option>
                        <option value="closed">Solved</option>
                      </select>
                    </div>
                    <div className="min-h-0 flex-1 overflow-y-auto p-2">
                      {visibleConversations.map((conversation) => {
                        const contact = data.contacts.find(
                          (candidate) =>
                            candidate.id === conversation.contactId,
                        );
                        const name =
                          [contact?.firstName, contact?.lastName]
                            .filter(Boolean)
                            .join(" ") ||
                          conversation.externalConversationId ||
                          "WhatsApp contact";
                        const lastMessage = data.messages
                          .filter(
                            (message) =>
                              message.conversationId === conversation.id,
                          )
                          .at(-1);
                        return (
                          <button
                            key={conversation.id}
                            className={`wa-conversation-item ${selectedConversation?.id === conversation.id ? "wa-selected" : ""}`}
                            onClick={() => {
                              setSelectedConversationId(conversation.id);
                              setMobileConversationOpen(true);
                              const inboundMessageId =
                                conversation.unreadInboundMessageId;
                              if (
                                inboundMessageId &&
                                data.messages.some(
                                  (message) => message.id === inboundMessageId,
                                )
                              ) {
                                markRead({
                                  conversationId: conversation.id,
                                  inboundMessageId,
                                });
                              }
                            }}
                          >
                            <div className="flex size-9 shrink-0 items-center justify-center rounded-full bg-primary/10 font-semibold text-primary">
                              {contact ? (
                                name.charAt(0).toUpperCase()
                              ) : (
                                <UserRound className="size-4" />
                              )}
                            </div>
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-1.5">
                                <p className="truncate text-sm font-semibold">
                                  {name}
                                </p>
                                {conversation.unreadInboundMessageId ? (
                                  <>
                                    <span
                                      className="size-2 shrink-0 rounded-full bg-red-600"
                                      aria-hidden="true"
                                    />
                                    <span className="sr-only">Unread</span>
                                  </>
                                ) : null}
                              </div>
                              <time
                                dateTime={
                                  conversation.lastMessageAt ?? undefined
                                }
                                className="block text-[10px] text-base-content/50"
                              >
                                {formatWhatsappTimestamp(
                                  conversation.lastMessageAt,
                                )}
                              </time>
                              <p className="truncate text-xs text-base-content/60">
                                {handoffs.data?.some(
                                  (row) =>
                                    row.handoff.conversationId ===
                                    conversation.id,
                                )
                                  ? "Waiting for staff · check handoff"
                                  : lastMessage?.body || "No messages yet"}
                              </p>
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  </aside>

                  <div className="wa-chat">
                    {selectedConversation ? (
                      <HandoffStatus
                        rows={handoffs.data ?? []}
                        conversationId={selectedConversation.id}
                      />
                    ) : null}
                    <header className="wa-chat-header">
                      <button
                        className="btn btn-ghost btn-square btn-sm wa-mobile-back"
                        aria-label="Back to conversations"
                        onClick={() => setMobileConversationOpen(false)}
                      >
                        <ArrowLeft className="size-4" />
                      </button>
                      <div className="wa-chat-identity">
                        <p className="truncate font-semibold">
                          {[
                            selectedContact?.firstName,
                            selectedContact?.lastName,
                          ]
                            .filter(Boolean)
                            .join(" ") ||
                            selectedConversation?.externalConversationId ||
                            "Conversation"}
                        </p>
                        <p className="text-xs text-base-content/55">
                          {selectedContact
                            ? selectedConversation?.externalConversationId
                            : "WhatsApp"}
                        </p>
                      </div>
                      {selectedConversation ? (
                        <>
                          <button
                            className="btn btn-ghost btn-sm wa-chat-controls-toggle"
                            aria-expanded={
                              chatControlsFor === selectedConversation.id
                            }
                            aria-controls="wa-chat-controls"
                            onClick={() =>
                              setChatControlsFor(
                                chatControlsFor === selectedConversation.id
                                  ? null
                                  : selectedConversation.id,
                              )
                            }
                          >
                            Chat options
                          </button>
                          <div
                            id="wa-chat-controls"
                            className={`wa-chat-controls ${chatControlsFor === selectedConversation.id ? "wa-chat-controls-open" : ""}`}
                          >
                            <select
                              aria-label="Assign conversation"
                              className="select select-bordered select-sm wa-assignment"
                              value={
                                selectedConversation.assignedMemberId ?? ""
                              }
                              disabled={updateConversation.isPending}
                              onChange={(event) =>
                                updateConversation.mutate({
                                  conversationId: selectedConversation.id,
                                  assignedMemberId:
                                    event.currentTarget.value || null,
                                })
                              }
                            >
                              <option value="">Unassigned</option>
                              {data.members.map((member) => (
                                <option key={member.id} value={member.id}>
                                  {member.name || member.email}
                                </option>
                              ))}
                            </select>
                            <label className="flex items-center gap-2 text-sm">
                              Replies
                              <select
                                className="select select-sm select-bordered"
                                aria-label="Automatic replies for this chat"
                                value={selectedConversation.replyMode}
                                disabled={updateConversation.isPending}
                                onChange={(event) => {
                                  updateConversation.mutate({
                                    conversationId: selectedConversation.id,
                                    replyMode:
                                      event.target.value === "auto"
                                        ? "auto"
                                        : "manual",
                                  });
                                }}
                                title="Manual stops all automatic replies. You can still send messages yourself."
                              >
                                <option value="auto">Auto</option>
                                <option value="manual">
                                  Manual — auto replies off
                                </option>
                              </select>
                            </label>
                            <span
                              className={`wa-status badge badge-sm ${
                                selectedConversation.status === "pending"
                                  ? "badge-warning"
                                  : ""
                              }`}
                              title={
                                selectedConversation.status === "pending"
                                  ? "The assistant has stepped back and is not replying. Hand it back to start it answering again."
                                  : undefined
                              }
                            >
                              {CONVERSATION_STATUS_LABEL[
                                selectedConversation.status
                              ] ?? selectedConversation.status}
                            </span>
                            {/*
                            A flagged chat is waiting for a person, and the
                            assistant stays silent until someone says
                            otherwise. Without this there was nothing in the
                            product that said otherwise, so a conversation
                            nobody picked up went quiet for good.
                          */}
                            {selectedConversation.status === "pending" ? (
                              <button
                                className="btn btn-primary btn-sm"
                                disabled={updateConversation.isPending}
                                onClick={() => {
                                  updateConversation.mutate({
                                    conversationId: selectedConversation.id,
                                    status: "open",
                                    replyMode: "auto",
                                  });
                                }}
                              >
                                <Bot className="size-4" />
                                Hand back to assistant
                              </button>
                            ) : null}
                            <button
                              className="btn btn-outline btn-sm"
                              disabled={updateConversation.isPending}
                              onClick={() => {
                                updateConversation.mutate({
                                  conversationId: selectedConversation.id,
                                  status:
                                    selectedConversation.status === "closed"
                                      ? "open"
                                      : "closed",
                                });
                              }}
                            >
                              <CheckCircle2 className="size-4" />
                              {selectedConversation.status === "closed"
                                ? "Reopen"
                                : "Resolve"}
                            </button>
                            <span
                              className="badge badge-ghost badge-sm font-mono text-[10px]"
                              title="Time since last message"
                            >
                              {formatConversationAge(
                                selectedConversation.lastMessageAt,
                              )}
                            </span>
                            <button
                              className="btn btn-outline btn-square btn-sm"
                              aria-label="Contact details"
                              aria-expanded={detailsOpen}
                              aria-controls="wa-contact-details"
                              onClick={() => setDetailsOpen(!detailsOpen)}
                            >
                              <UserRound className="size-4" />
                            </button>
                          </div>
                        </>
                      ) : null}
                    </header>
                    <div className="wa-transcript" aria-label="Messages">
                      {selectedMessages.map((message) => (
                        <div
                          key={message.id}
                          className={`flex ${message.direction === "outbound" ? "justify-end" : "justify-start"}`}
                        >
                          <div
                            className={`wa-bubble ${message.direction === "outbound" ? "wa-outbound" : "wa-inbound"}`}
                          >
                            <p className="whitespace-pre-wrap">
                              {message.body}
                            </p>
                            <p className="mt-1 text-right text-[10px] opacity-60">
                              {formatWhatsappTimestamp(
                                message.sentAt || message.createdAt,
                              )}
                            </p>
                          </div>
                        </div>
                      ))}
                      {!selectedMessages.length ? (
                        <Empty text="No messages in this conversation yet." />
                      ) : null}
                      <div ref={transcriptEndRef} aria-hidden="true" />
                    </div>
                    {selectedConversation ? (
                      <div className="wa-composer">
                        <SimpleForm
                          fields={["body"]}
                          submitLabel="Send"
                          isSubmitting={reply.isPending}
                          resetOnSubmit
                          onSubmit={(values) =>
                            reply.mutate({
                              conversationId: selectedConversation.id,
                              body: values.body,
                            })
                          }
                        />
                      </div>
                    ) : null}
                  </div>

                  {detailsOpen ? (
                    <aside
                      id="wa-contact-details"
                      aria-label="Contact details"
                      className="wa-contact-details"
                    >
                      <button
                        className="btn btn-ghost btn-square btn-sm float-right"
                        aria-label="Close contact details"
                        onClick={() => setDetailsOpen(false)}
                      >
                        <X className="size-4" />
                      </button>
                      <div className="mb-3 border-b border-base-300 pb-3 text-center">
                        <div className="mx-auto mb-2 flex size-12 items-center justify-center rounded-full bg-base-200">
                          <UserRound className="size-5" />
                        </div>
                        <p className="font-semibold">
                          {[
                            selectedContact?.firstName,
                            selectedContact?.lastName,
                          ]
                            .filter(Boolean)
                            .join(" ") || "WhatsApp contact"}
                        </p>
                        <p className="text-xs text-base-content/55">
                          {selectedConversation?.externalConversationId}
                        </p>
                        {selectedContact ? (
                          <ContactEditButton contact={selectedContact} />
                        ) : null}
                      </div>
                      {selectedConversation ? (
                        <div className="space-y-4">
                          <label className="form-control gap-1">
                            <span className="text-xs font-medium">
                              CRM contact
                            </span>
                            <select
                              className="select select-bordered select-sm w-full"
                              value={selectedConversation.contactId ?? ""}
                              disabled={updateConversation.isPending}
                              onChange={(event) =>
                                updateConversation.mutate({
                                  conversationId: selectedConversation.id,
                                  contactId: event.currentTarget.value || null,
                                })
                              }
                            >
                              <option value="">Not linked</option>
                              {data.contacts.map((contact) => (
                                <option key={contact.id} value={contact.id}>
                                  {[contact.firstName, contact.lastName]
                                    .filter(Boolean)
                                    .join(" ") ||
                                    contact.whatsappPhone ||
                                    contact.phone}
                                </option>
                              ))}
                            </select>
                          </label>
                          {!selectedContact ? (
                            <div className="space-y-2 rounded-lg border border-primary/25 bg-primary/5 p-2.5">
                              <p className="text-xs font-medium">
                                Create contact from this chat
                              </p>
                              <p className="text-[11px] text-base-content/55">
                                {selectedConversation.externalConversationId}
                              </p>
                              <input
                                aria-label="New contact name"
                                className="input input-bordered input-sm w-full"
                                placeholder="Contact name"
                                value={newContactName}
                                onChange={(event) =>
                                  setNewContactName(event.target.value)
                                }
                              />
                              <button
                                className="btn btn-primary btn-sm w-full"
                                disabled={
                                  !newContactName.trim() ||
                                  !selectedConversation.externalConversationId ||
                                  createAndLinkContact.isPending
                                }
                                onClick={() =>
                                  createAndLinkContact.mutate({
                                    conversationId: selectedConversation.id,
                                    displayName: newContactName,
                                    whatsappPhone:
                                      selectedConversation.externalConversationId!,
                                  })
                                }
                              >
                                {createAndLinkContact.isPending
                                  ? "Creating…"
                                  : "Create & link"}
                              </button>
                            </div>
                          ) : null}
                          <div className="rounded-lg bg-base-200/60 p-3 text-xs text-base-content/65">
                            Messages: {selectedMessages.length}
                            <br />
                            Status: {selectedConversation.status}
                          </div>
                          {selectedContact ? (
                            <>
                              <div className="space-y-2 border-t border-base-300 pt-4">
                                <ContactToggle
                                  label="Marketing opt-in"
                                  checked={
                                    selectedProfile?.marketingOptIn ?? false
                                  }
                                  disabled={updateContactProfile.isPending}
                                  onChange={(marketingOptIn) =>
                                    updateContactProfile.mutate({
                                      contactId: selectedContact.id,
                                      marketingOptIn,
                                    })
                                  }
                                />
                                <ContactToggle
                                  label="Utility opt-in"
                                  checked={
                                    selectedProfile?.utilityOptIn ?? false
                                  }
                                  disabled={updateContactProfile.isPending}
                                  onChange={(utilityOptIn) =>
                                    updateContactProfile.mutate({
                                      contactId: selectedContact.id,
                                      utilityOptIn,
                                    })
                                  }
                                />
                                <ContactToggle
                                  label="Use WhatsApp name"
                                  checked={
                                    selectedProfile?.useWhatsappName ?? true
                                  }
                                  disabled={updateContactProfile.isPending}
                                  onChange={(useWhatsappName) =>
                                    updateContactProfile.mutate({
                                      contactId: selectedContact.id,
                                      useWhatsappName,
                                    })
                                  }
                                />
                              </div>
                              <div className="space-y-2 border-t border-base-300 pt-4">
                                <p className="text-xs font-semibold">Tags</p>
                                <div className="flex flex-wrap gap-1">
                                  {selectedTags.map((tag) => (
                                    <span
                                      key={tag.id}
                                      className="badge badge-ghost badge-sm"
                                    >
                                      {tag.name}
                                    </span>
                                  ))}
                                </div>
                                <div className="flex gap-1">
                                  <input
                                    aria-label="New contact tag"
                                    className="input input-bordered input-sm min-w-0 flex-1"
                                    placeholder="Add tag"
                                    value={tagName}
                                    onChange={(event) =>
                                      setTagName(event.target.value)
                                    }
                                  />
                                  <button
                                    className="btn btn-outline btn-sm"
                                    disabled={
                                      !tagName.trim() || addContactTag.isPending
                                    }
                                    onClick={() =>
                                      addContactTag.mutate({
                                        contactId: selectedContact.id,
                                        name: tagName,
                                      })
                                    }
                                  >
                                    <Plus className="size-3" />
                                  </button>
                                </div>
                              </div>
                              <div className="space-y-2 border-t border-base-300 pt-4">
                                <p className="text-xs font-semibold">
                                  Custom parameters
                                </p>
                                {selectedAttributes.map((attribute) => (
                                  <p
                                    key={attribute.id}
                                    className="text-xs text-base-content/65"
                                  >
                                    <span className="font-medium text-base-content">
                                      {attribute.key}:
                                    </span>{" "}
                                    {attribute.value}
                                  </p>
                                ))}
                                <div className="grid grid-cols-2 gap-1">
                                  <input
                                    aria-label="Parameter key"
                                    className="input input-bordered input-sm min-w-0"
                                    placeholder="Key"
                                    value={attributeKey}
                                    onChange={(event) =>
                                      setAttributeKey(event.target.value)
                                    }
                                  />
                                  <input
                                    aria-label="Parameter value"
                                    className="input input-bordered input-sm min-w-0"
                                    placeholder="Value"
                                    value={attributeValue}
                                    onChange={(event) =>
                                      setAttributeValue(event.target.value)
                                    }
                                  />
                                </div>
                                <button
                                  className="btn btn-outline btn-sm w-full"
                                  disabled={
                                    !attributeKey.trim() ||
                                    !attributeValue.trim() ||
                                    saveContactAttribute.isPending
                                  }
                                  onClick={() =>
                                    saveContactAttribute.mutate({
                                      contactId: selectedContact.id,
                                      key: attributeKey,
                                      value: attributeValue,
                                    })
                                  }
                                >
                                  Save parameter
                                </button>
                              </div>
                            </>
                          ) : null}
                          <div className="space-y-2 border-t border-base-300 pt-4">
                            <p className="text-xs font-semibold">
                              Internal notes
                            </p>
                            <div className="max-h-28 space-y-2 overflow-y-auto">
                              {selectedNotes.map((note) => (
                                <div
                                  key={note.id}
                                  className="rounded-lg bg-base-200/60 p-2 text-xs"
                                >
                                  <p>{note.body}</p>
                                  <p className="mt-1 text-[10px] text-base-content/45">
                                    {formatWhatsappTimestamp(note.createdAt)}
                                  </p>
                                </div>
                              ))}
                            </div>
                            <textarea
                              aria-label="Internal note"
                              className="textarea textarea-bordered textarea-sm w-full"
                              placeholder="Only your team can see notes…"
                              value={internalNote}
                              onChange={(event) =>
                                setInternalNote(event.target.value)
                              }
                            />
                            <button
                              className="btn btn-outline btn-sm w-full"
                              disabled={
                                !internalNote.trim() ||
                                addInternalNote.isPending
                              }
                              onClick={() =>
                                addInternalNote.mutate({
                                  conversationId: selectedConversation.id,
                                  body: internalNote,
                                })
                              }
                            >
                              Add note
                            </button>
                          </div>
                        </div>
                      ) : null}
                    </aside>
                  ) : null}
                </div>
              ) : (
                <div className="p-10">
                  <Empty text="No conversations yet. Send a WhatsApp message to your connected number and it will appear here." />
                </div>
              )}
            </section>
          ) : null}
          {activeSection === "Contacts" ? (
            <Panel title="Contacts" icon={UserRound}>
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-base-300 p-3">
                <p className="text-sm text-base-content/60">
                  {data.contacts.length} contact
                  {data.contacts.length === 1 ? "" : "s"}
                </p>
                <div className="flex gap-2">
                  <button
                    className="btn btn-outline btn-sm"
                    disabled={!data.contacts.length}
                    onClick={() => exportWhatsappContacts(data)}
                  >
                    <Download className="size-4" /> Export
                  </button>
                  <button
                    className="btn btn-primary btn-sm"
                    onClick={() => setForm("contact")}
                  >
                    <Plus className="size-4" /> Add contact
                  </button>
                </div>
              </div>
              {data.contacts.length ? (
                <div className="overflow-x-auto">
                  <table className="table table-sm">
                    <thead>
                      <tr>
                        <th>Name</th>
                        <th>Phone</th>
                        <th>Tags</th>
                        <th>Marketing</th>
                        <th>Utility</th>
                        <th>Added</th>
                        <th>Actions</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.contacts.map((contactRow) => {
                        const profile = data.contactProfiles.find(
                          (item) => item.contactId === contactRow.id,
                        );
                        const tagIds = new Set(
                          data.contactTagAssignments
                            .filter((item) => item.contactId === contactRow.id)
                            .map((item) => item.tagId),
                        );
                        return (
                          <tr key={contactRow.id}>
                            <td className="font-medium">
                              {[contactRow.firstName, contactRow.lastName]
                                .filter(Boolean)
                                .join(" ") || "WhatsApp contact"}
                            </td>
                            <td>
                              {contactRow.whatsappPhone ||
                                contactRow.phone ||
                                "—"}
                            </td>
                            <td>
                              <div className="flex flex-wrap gap-1">
                                {data.tags
                                  .filter((tag) => tagIds.has(tag.id))
                                  .map((tag) => (
                                    <span
                                      key={tag.id}
                                      className="badge badge-ghost badge-sm"
                                    >
                                      {tag.name}
                                    </span>
                                  ))}
                              </div>
                            </td>
                            <td>
                              {profile?.marketingOptIn ? "Opted in" : "No"}
                            </td>
                            <td>{profile?.utilityOptIn ? "Opted in" : "No"}</td>
                            <td>
                              {new Date(
                                contactRow.createdAt,
                              ).toLocaleDateString()}
                            </td>
                            <td>
                              <ContactEditButton contact={contactRow} />
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              ) : (
                <Empty text="Contacts linked from WhatsApp conversations will appear here." />
              )}
            </Panel>
          ) : null}
          {activeSection === "Templates" ? (
            <Panel title="Templates" icon={FileText}>
              <div className="border-b border-base-300 p-3">
                <button
                  className="btn btn-primary btn-sm"
                  onClick={() => setForm("template")}
                >
                  <Plus className="size-4" /> Template
                </button>
              </div>
              {(ops?.templates ?? []).length ? (
                (ops?.templates ?? []).map((item) => (
                  <div key={item.id} className="flex items-center gap-2 pr-4">
                    <div className="min-w-0 flex-1">
                      <Row
                        title={item.name}
                        detail={`${item.languageCode} · ${TEMPLATE_STATUS[item.status] ?? item.status}${item.mediaUrl ? " · image" : ""}`}
                      />
                    </div>
                    {item.externalTemplateId && item.status !== "approved" ? (
                      <button
                        className="btn btn-ghost btn-xs"
                        disabled={checkTemplate.isPending}
                        onClick={() => checkTemplate.mutate(item.id)}
                      >
                        Check approval
                      </button>
                    ) : null}
                    <button
                      type="button"
                      aria-label={`Delete template ${item.name}`}
                      className="p-1 text-base-content/20 transition-colors hover:text-error"
                      disabled={forgetTemplate.isPending}
                      onClick={() => forgetTemplate.mutate(item.id)}
                    >
                      <Trash2 className="size-3.5" />
                    </button>
                  </div>
                ))
              ) : (
                <Empty text="No message templates yet." />
              )}
            </Panel>
          ) : null}
          {activeSection === "Campaigns" ? (
            <Panel title="Campaigns" icon={MessageCircleMore}>
              <div className="border-b border-base-300 p-3">
                <button
                  className="btn btn-primary btn-sm"
                  onClick={() => setForm("campaign")}
                >
                  <Plus className="size-4" /> Campaign
                </button>
              </div>
              {(ops?.campaigns ?? []).length ? (
                (ops?.campaigns ?? []).map((item) => {
                  const selectedTemplate = (ops?.templates ?? []).find(
                    (candidate) => candidate.id === item.templateId,
                  );
                  const templateText = `${selectedTemplate?.body ?? ""}\n${selectedTemplate?.mediaUrl ?? ""}`;
                  const variableKeys = [
                    ...new Set(
                      [...templateText.matchAll(/\{\{\s*(\d+)\s*\}\}/g)].map(
                        (match) => match[1],
                      ),
                    ),
                  ].toSorted((left, right) => Number(left) - Number(right));
                  const mediaVariableKeys = new Set(
                    [
                      ...(selectedTemplate?.mediaUrl ?? "").matchAll(
                        /\{\{\s*(\d+)\s*\}\}/g,
                      ),
                    ].map((match) => match[1]),
                  );
                  const variableFields = variableKeys.map(
                    (key) => `variable${key}`,
                  );
                  return (
                    <div key={item.id} className="border-b border-base-300">
                      <div className="flex items-center gap-2 pr-4">
                        <div className="min-w-0 flex-1">
                          <Row title={item.name} detail={item.status} />
                        </div>
                        {item.status === "draft" ||
                        item.status === "scheduled" ? (
                          <button
                            className="btn btn-primary btn-xs"
                            disabled={launchCampaign.isPending}
                            onClick={() =>
                              setLaunchingCampaignId(
                                launchingCampaignId === item.id
                                  ? null
                                  : item.id,
                              )
                            }
                          >
                            Launch
                          </button>
                        ) : null}
                        {item.status !== "running" ? (
                          <button
                            className="btn btn-ghost btn-xs text-error"
                            aria-label={`Delete campaign ${item.name}`}
                            disabled={deleteCampaign.isPending}
                            onClick={() => {
                              if (
                                window.confirm(
                                  `Delete "${item.name}"? Messages it already sent stay in the chats.`,
                                )
                              ) {
                                deleteCampaign.mutate(item.id);
                              }
                            }}
                          >
                            <Trash2 className="size-3.5" />
                          </button>
                        ) : null}
                      </div>
                      {launchingCampaignId === item.id ? (
                        <div className="p-3 pt-0">
                          <SimpleForm
                            stacked
                            isSubmitting={launchCampaign.isPending}
                            submitLabel="Send campaign"
                            fields={variableFields}
                            meta={Object.fromEntries(
                              variableKeys.map((key) => [
                                `variable${key}`,
                                {
                                  label: `Template variable ${key}`,
                                  hint: mediaVariableKeys.has(key)
                                    ? `Used in the image URL pattern: ${selectedTemplate?.mediaUrl}`
                                    : "Used in the approved message text.",
                                },
                              ]),
                            )}
                            onSubmit={(values) => {
                              if (
                                !window.confirm(
                                  "Send this marketing message to every opted-in WhatsApp contact with an open conversation?",
                                )
                              ) {
                                return;
                              }
                              launchCampaign.mutate({
                                campaignId: item.id,
                                variables: Object.fromEntries(
                                  variableKeys.map((key) => [
                                    key,
                                    values[`variable${key}`],
                                  ]),
                                ),
                              });
                            }}
                          />
                        </div>
                      ) : null}
                    </div>
                  );
                })
              ) : (
                <Empty text="No campaigns yet." />
              )}
            </Panel>
          ) : null}
          {activeSection === "Automation" ? (
            <Panel title="Automations" icon={Bot}>
              <div className="border-b border-base-300 p-3">
                <button
                  className="btn btn-primary btn-sm"
                  onClick={() => setForm("automation")}
                >
                  <Plus className="size-4" /> Automation
                </button>
              </div>
              {(ops?.automations ?? []).length ? (
                (ops?.automations ?? []).map((item) => (
                  <Row
                    key={item.id}
                    title={item.name}
                    detail={`${item.triggerType} · ${item.status}`}
                  />
                ))
              ) : (
                <Empty text="No automations yet." />
              )}
            </Panel>
          ) : null}
          {activeSection === "Order Requests" ||
          activeSection === "Completed" ? (
            <OrderRequestsSection
              key={activeSection}
              requests={ops?.orders ?? []}
              completed={activeSection === "Completed"}
              onCreate={() => setForm("order")}
              onOpenChat={(id) => {
                setSelectedConversationId(id);
                setActiveSection("Inbox");
                setMobileConversationOpen(true);
              }}
            />
          ) : null}
          {activeSection === "AI Config" ? <AssistantConfigSection /> : null}
          {activeSection === "Instant Answers" ? (
            <InstantAnswersSection />
          ) : null}
          {activeSection === "Questions & Blog" ? (
            <AskedQuestionsSection />
          ) : null}
          {activeSection === "Settings" ? (
            <div className="space-y-4">
              <PushNotificationSettings />
              <Panel title="WhatsApp connections" icon={Cable}>
                {configuredConnections.map((sender) => (
                  <div key={sender.id} className="border-b border-base-300 p-4">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div>
                        <p className="font-medium">
                          {sender.displayPhoneNumber || "WhatsApp number"}
                        </p>
                        <p className="text-sm text-base-content/55">
                          {sender.provider === "twilio"
                            ? "Twilio"
                            : sender.provider === "meta_cloud"
                              ? "Meta"
                              : "Custom"}{" "}
                          · {sender.status}
                        </p>
                      </div>
                      <button
                        className="btn btn-outline btn-sm"
                        onClick={() => {
                          setEditingConnectionId(sender.id);
                          setForm("connection-update");
                        }}
                      >
                        Update connection
                      </button>
                    </div>
                    {sender.provider === "twilio" ? (
                      <label className="form-control mt-3">
                        <span className="mb-1 text-sm">
                          Incoming messages and delivery status webhook
                        </span>
                        <input
                          className="input input-bordered input-sm w-full"
                          readOnly
                          value={`${webhookOrigin}/api/whatsapp/${sender.id}`}
                        />
                        <span className="mt-1 text-xs text-base-content/60">
                          Use HTTP POST in the Twilio sender settings. Connected
                          status is confirmed after a verified callback arrives.
                        </span>
                      </label>
                    ) : null}
                  </div>
                ))}
                <div className="flex flex-wrap items-center justify-between gap-3 p-4">
                  {!configuredConnections.length ? (
                    <p>No WhatsApp number connected</p>
                  ) : null}
                  <button
                    className="btn btn-primary btn-sm"
                    onClick={() => setForm("connection")}
                  >
                    <Plus className="size-4" /> Connect number
                  </button>
                </div>
              </Panel>
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}

function ContactToggle({
  label,
  checked,
  disabled,
  onChange,
}: {
  label: string;
  checked: boolean;
  disabled: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <label className="flex cursor-pointer items-center justify-between gap-3 text-xs">
      <span>{label}</span>
      <input
        type="checkbox"
        className="toggle toggle-primary toggle-sm"
        checked={checked}
        disabled={disabled}
        onChange={(event) => onChange(event.currentTarget.checked)}
      />
    </label>
  );
}

export function VoiceWorkspace() {
  const [tab, setTab] = useState<
    "activity" | "outbound" | "cases" | "reporting"
  >("activity");
  const [caseId, setCaseId] = useState<string | null>(null);
  const workflow = useQuery({
    queryKey: ["voice", "southside", "workflow-availability"],
    queryFn: () => getCustomerWorkflowAvailability(),
    staleTime: 60000,
  });
  return (
    <Workspace
      title="Voice Agent"
      subtitle="Phone calls handled by ElevenLabs."
      actions={null}
    >
      <Panel title="ElevenLabs" icon={Bot}>
        <p className="text-sm text-base-content/65">
          Manage your ElevenLabs connection under Integrations. Calls and
          transcripts appear below.
        </p>
      </Panel>
      <div role="tablist" className="tabs tabs-border">
        {(
          [
            "activity",
            "outbound",
            "cases",
            ...(workflow.data?.enabled ? ["reporting" as const] : []),
          ] as const
        ).map((value) => (
          <button
            key={value}
            role="tab"
            aria-selected={tab === value}
            className={`tab ${tab === value ? "tab-active" : ""}`}
            onClick={() => setTab(value)}
          >
            {value === "activity"
              ? "Call activity"
              : value === "outbound"
                ? "Outbound"
                : value === "reporting"
                  ? "Reporting"
                  : "Cases"}
          </button>
        ))}
      </div>
      {tab === "reporting" ? (
        <CommunicationsReport />
      ) : tab === "cases" ? (
        <CasesSection caseId={caseId} onSelect={setCaseId} />
      ) : (
        <PhoneCallsSection
          key={tab}
          direction={tab === "outbound" ? "outbound" : undefined}
          onCase={(id) => {
            setCaseId(id);
            setTab("cases");
          }}
        />
      )}
    </Workspace>
  );
}

export function IntegrationsWorkspace() {
  const client = useQueryClient();
  const [adding, setAdding] = useState<"integration" | "webhook" | null>(null);
  const [runningProvider, setRunningProvider] = useState<{
    id: string;
    providerKey: string;
  } | null>(null);
  const [actionResult, setActionResult] = useState<string | null>(null);
  const query = useQuery({
    queryKey: ["integrations", "workspace"],
    queryFn: () => getIntegrationsWorkspace(),
  });
  const mutation = useMutation({
    mutationFn: (data: {
      providerKey: string;
      displayName: string;
      credentialReference?: string;
    }) => createIntegration({ data }),
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey: ["integrations"] });
      setAdding(null);
      toast.success("Integration added");
    },
    onError: showError,
  });
  const webhook = useMutation({
    mutationFn: (data: {
      name: string;
      url: string;
      secretReference: string;
      eventTypes: string[];
    }) => createWebhookEndpoint({ data }),
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey: ["integrations"] });
      setAdding(null);
      toast.success("Signed webhook created");
    },
    onError: showError,
  });
  const retryDelivery = useMutation({
    mutationFn: (deliveryId: string) =>
      retryWebhookDelivery({ data: { deliveryId } }),
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey: ["integrations"] });
      toast.success("Webhook delivery retried");
    },
    onError: showError,
  });
  const webhookTest = useMutation({
    mutationFn: (endpointId: string) =>
      testWebhookEndpoint({
        data: {
          endpointId,
          eventType: "openseo.webhook.test",
          payload: { message: "Digital Urgency signed webhook test" },
        },
      }),
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey: ["integrations"] });
      toast.success("Test webhook delivered");
    },
    onError: showError,
  });
  const integrationTest = useMutation({
    mutationFn: (connectionId: string) =>
      testIntegration({ data: { connectionId } }),
    onSuccess: async (result) => {
      await client.invalidateQueries({ queryKey: ["integrations"] });
      toast.success(result.detail);
    },
    onError: showError,
  });
  const providerAction = useMutation({
    mutationFn: (
      data:
        | {
            connectionId: string;
            action: "apify_run_actor";
            actorId: string;
            inputJson: string;
          }
        | {
            connectionId: string;
            action: "firecrawl_scrape";
            url: string;
          },
    ) => runIntegrationAction({ data }),
    onSuccess: (result) => {
      setActionResult(result.resultPreview);
      toast.success("Provider action completed");
    },
    onError: showError,
  });
  if (query.isLoading) return <Loading />;
  if (query.isError) return <ErrorBox error={query.error} />;
  return (
    <Workspace
      className="connections-workspace"
      title="Connections"
      subtitle="Your connected services and webhook activity."
      actions={
        <>
          <button
            className="btn btn-outline btn-sm"
            onClick={() => setAdding("webhook")}
          >
            <Webhook className="size-4" /> Webhook
          </button>
          <button
            className="btn btn-primary btn-sm"
            onClick={() => setAdding("integration")}
          >
            <Plus className="size-4" /> Integration
          </button>
        </>
      }
    >
      <div className="connections-summary">
        <div>
          <Cable className="size-5" />
          <strong>
            {
              query.data!.connections.filter(
                (item) => item.status === "connected",
              ).length
            }
          </strong>
          <span>Connected services</span>
        </div>
        <div>
          <Webhook className="size-5" />
          <strong>{query.data!.webhooks.length}</strong>
          <span>Webhook endpoints</span>
        </div>
        <div>
          <FileText className="size-5" />
          <strong>{query.data!.deliveries.length}</strong>
          <span>Recent deliveries</span>
        </div>
      </div>
      {adding === "integration" ? (
        <SimpleForm
          fields={["displayName", "providerKey", "credentialReference"]}
          onSubmit={(values) =>
            mutation.mutate({
              providerKey: values.providerKey,
              displayName: values.displayName,
              credentialReference: values.credentialReference || undefined,
            })
          }
        />
      ) : null}
      {adding === "webhook" ? (
        <SimpleForm
          fields={["name", "url", "secretReference", "eventTypes"]}
          onSubmit={(values) =>
            webhook.mutate({
              name: values.name,
              url: values.url,
              secretReference: values.secretReference,
              eventTypes: values.eventTypes
                .split(",")
                .map((item) => item.trim())
                .filter(Boolean),
            })
          }
        />
      ) : null}
      <div className="grid gap-4 md:grid-cols-2">
        <Panel title="Connections" icon={Cable}>
          {query.data!.connections.length ? (
            query.data!.connections.map((item) => (
              <div key={item.id} className="flex items-center gap-2 pr-4">
                <div className="min-w-0 flex-1">
                  <Row title={item.displayName} detail={item.providerKey} />
                </div>
                <span
                  className={`badge badge-sm ${item.status === "connected" ? "badge-success badge-outline" : "badge-ghost"}`}
                >
                  {item.status}
                </span>
                <button
                  className="btn btn-ghost btn-xs"
                  disabled={integrationTest.isPending}
                  onClick={() => integrationTest.mutate(item.id)}
                >
                  Test
                </button>
                {item.status === "connected" &&
                (item.providerKey === "apify" ||
                  item.providerKey === "firecrawl") ? (
                  <button
                    className="btn btn-primary btn-xs"
                    onClick={() => {
                      setRunningProvider({
                        id: item.id,
                        providerKey: item.providerKey,
                      });
                      setActionResult(null);
                    }}
                  >
                    Run
                  </button>
                ) : null}
              </div>
            ))
          ) : (
            <Empty text="Add Claude Haiku, WooCommerce, Apify, Firecrawl, Hunter, Make, SMS, or another provider." />
          )}
        </Panel>
        <Panel title="Webhooks" icon={Webhook}>
          {query.data!.webhooks.length ? (
            query.data!.webhooks.map((item) => (
              <div key={item.id} className="flex items-center gap-2 pr-4">
                <div className="min-w-0 flex-1">
                  <Row
                    title={item.name}
                    detail={`${item.direction} · ${item.status}`}
                  />
                </div>
                <button
                  className="btn btn-ghost btn-xs"
                  disabled={webhookTest.isPending}
                  onClick={() => webhookTest.mutate(item.id)}
                >
                  Test
                </button>
              </div>
            ))
          ) : (
            <Empty text="No signed webhook endpoints configured." />
          )}
        </Panel>
      </div>
      {runningProvider?.providerKey === "apify" ? (
        <Panel title="Run Apify actor" icon={Cable}>
          <SimpleForm
            fields={["actorId", "inputJson"]}
            onSubmit={(values) =>
              providerAction.mutate({
                connectionId: runningProvider.id,
                action: "apify_run_actor",
                actorId: values.actorId,
                inputJson: values.inputJson || "{}",
              })
            }
          />
        </Panel>
      ) : null}
      {runningProvider?.providerKey === "firecrawl" ? (
        <Panel title="Scrape with Firecrawl" icon={Cable}>
          <SimpleForm
            fields={["url"]}
            onSubmit={(values) =>
              providerAction.mutate({
                connectionId: runningProvider.id,
                action: "firecrawl_scrape",
                url: values.url,
              })
            }
          />
        </Panel>
      ) : null}
      {actionResult ? (
        <Panel title="Provider result" icon={FileText}>
          <pre className="max-h-96 overflow-auto whitespace-pre-wrap p-4 text-xs">
            {actionResult}
          </pre>
        </Panel>
      ) : null}
      <Panel title="Available provider adapters" icon={Cable}>
        <div className="connections-adapters">
          {integrationProviders.map((provider) => (
            <Row
              key={provider.key}
              title={provider.name}
              detail={provider.capabilities.join(" · ")}
            />
          ))}
        </div>
      </Panel>
      <Panel title="Recent webhook deliveries" icon={Webhook}>
        {query.data!.deliveries.length ? (
          query.data!.deliveries.map((item) => (
            <div key={item.id} className="flex items-center gap-2 pr-4">
              <div className="min-w-0 flex-1">
                <Row
                  title={item.eventType}
                  detail={`${item.status} · ${item.attemptCount} attempt${item.attemptCount === 1 ? "" : "s"}${item.responseStatus ? ` · HTTP ${item.responseStatus}` : ""}`}
                />
              </div>
              {item.status === "failed" ? (
                <button
                  className="btn btn-ghost btn-xs"
                  onClick={() => retryDelivery.mutate(item.id)}
                >
                  Retry
                </button>
              ) : null}
            </div>
          ))
        ) : (
          <Empty text="No webhook deliveries yet." />
        )}
      </Panel>
    </Workspace>
  );
}

function Workspace({
  title,
  subtitle,
  actions,
  children,
  compact = false,
  className = "",
}: {
  title: string;
  subtitle: string;
  actions: React.ReactNode;
  children: React.ReactNode;
  compact?: boolean;
  className?: string;
}) {
  return (
    <div className={`${compact ? "space-y-2" : "space-y-5"} ${className}`}>
      {!compact ? (
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h1 className="text-3xl font-semibold tracking-tight">{title}</h1>
            <p className="mt-1 text-base leading-6 text-base-content/65">
              {subtitle}
            </p>
          </div>
          <div className="flex gap-2">{actions}</div>
        </div>
      ) : null}
      {children}
    </div>
  );
}
function Metrics({ items }: { items: Array<[string, number]> }) {
  return (
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
      {items.map(([label, value]) => (
        <div
          key={label}
          className="rounded-xl border border-base-300 bg-base-100 p-4"
        >
          <p className="text-xs font-medium uppercase tracking-wide text-base-content/60">
            {label}
          </p>
          <p className="mt-1 text-2xl font-semibold">{value}</p>
        </div>
      ))}
    </div>
  );
}
function Panel({
  title,
  icon: Icon,
  children,
}: {
  title: string;
  icon: typeof Bot;
  children: React.ReactNode;
}) {
  return (
    <section className="rounded-xl border border-base-300">
      <div className="flex items-center gap-2 border-b border-base-300 px-4 py-3.5">
        <Icon className="size-4" />
        <h2 className="font-semibold">{title}</h2>
      </div>
      <div className="divide-y divide-base-300">{children}</div>
    </section>
  );
}
function Row({ title, detail }: { title: string; detail: string }) {
  return (
    <div className="p-4">
      <p className="font-medium">{title}</p>
      <p className="text-sm text-base-content/60">{detail}</p>
    </div>
  );
}
function Empty({ text }: { text: string }) {
  return <p className="p-6 text-center text-sm text-base-content/60">{text}</p>;
}
function Loading() {
  return (
    <div className="flex justify-center py-16">
      <span className="loading loading-spinner" />
    </div>
  );
}
function ErrorBox({ error }: { error: unknown }) {
  return (
    <div className="alert alert-error">{getStandardErrorMessage(error)}</div>
  );
}
function showError(error: unknown) {
  toast.error(getStandardErrorMessage(error));
}
/** What a template's stored status means to the person reading it. */
const TEMPLATE_STATUS: Record<string, string> = {
  draft: "not submitted",
  pending: "waiting for WhatsApp",
  approved: "approved — ready to send",
  rejected: "rejected by WhatsApp",
};

const SECRET_FIELDS = new Set(["accessToken"]);

type FieldMeta = { label: string; hint?: string };

/**
 * Labels and hints for the connection forms. Both providers share one form,
 * so each hint says which provider a field belongs to and where its value
 * comes from — the questions an operator asks while filling it in.
 */
const CONNECTION_FIELD_META: Record<string, FieldMeta> = {
  provider: {
    label: "Provider",
    hint: "meta_cloud for a number on Meta's Cloud API. twilio for a WhatsApp sender in a Twilio account.",
  },
  connectionId: {
    label: "Connection",
    hint: "Filled in from the connection being updated.",
  },
  displayPhoneNumber: {
    label: "Phone number",
    hint: "International format, e.g. +61400000000. Leave blank on an update to keep the stored one.",
  },
  phoneNumberId: {
    label: "Phone number ID (Meta only)",
    hint: "From WhatsApp Manager in Meta Business Suite. Leave empty for Twilio.",
  },
  businessAccountId: {
    label: "Business account ID (Meta only)",
    hint: "The WhatsApp Business Account ID in Meta Business Manager. Leave empty for Twilio.",
  },
  accessToken: {
    label: "Access token (Meta) or Auth token (Twilio)",
    hint: "Meta: a permanent system-user token. Twilio: the Auth Token under Account settings → API keys & tokens, in the account that owns the sender. Never shown again after saving.",
  },
  externalAccountId: {
    label: "Account SID (Twilio only)",
    hint: "The Twilio Account SID that owns the sender, starting with AC. A subaccount SID is fine. Leave empty for Meta.",
  },
  credentialReference: {
    label: "Credential reference (optional)",
    hint: "A note for your team on where this secret is kept.",
  },
};

function placeholderFor(field: string) {
  return field === "body"
    ? "Write a message…"
    : field.replace(/([A-Z])/g, " $1");
}

function SimpleForm({
  fields,
  select,
  submitLabel = "Save",
  isSubmitting = false,
  resetOnSubmit = false,
  stacked = false,
  meta,
  defaults,
  locked,
  onSubmit,
}: {
  fields: string[];
  select?: { name: string; options: string[] };
  submitLabel?: string;
  isSubmitting?: boolean;
  resetOnSubmit?: boolean;
  /** One field per row with a label and hint, for forms people read slowly. */
  stacked?: boolean;
  meta?: Record<string, FieldMeta>;
  defaults?: Record<string, string | undefined>;
  /** Fields shown for context but not editable. */
  locked?: readonly string[];
  onSubmit: (values: Record<string, string>) => void;
}) {
  const frame = "rounded-xl border border-primary/30 bg-primary/5 p-4";
  const wrap = (field: string, control: React.ReactNode) => {
    if (!stacked) return control;
    const info = meta?.[field];
    return (
      <label key={field} className="form-control w-full">
        <span className="mb-1 text-sm font-medium">
          {info?.label ?? placeholderFor(field)}
        </span>
        {control}
        {info?.hint ? (
          <span className="mt-1 text-xs text-base-content/60">{info.hint}</span>
        ) : null}
      </label>
    );
  };
  return (
    <form
      className={
        stacked
          ? `grid max-w-2xl gap-3 ${frame}`
          : `flex flex-wrap gap-2 ${frame}`
      }
      onSubmit={(event) => {
        event.preventDefault();
        const data = new FormData(event.currentTarget);
        const values = Object.fromEntries(
          [...fields, ...(select ? [select.name] : [])].map((name) => [
            name,
            fieldValue(data, name),
          ]),
        );
        onSubmit(values);
        if (resetOnSubmit) event.currentTarget.reset();
      }}
    >
      {select
        ? wrap(
            select.name,
            <select
              name={select.name}
              defaultValue={defaults?.[select.name]}
              className={`select select-bordered select-sm ${stacked ? "w-full" : ""}`}
            >
              {select.options.map((item) => (
                <option key={item}>{item}</option>
              ))}
            </select>,
          )
        : null}
      {fields.map((field, index) =>
        wrap(
          field,
          <input
            key={field}
            name={field}
            required={index === 0}
            // A token is masked as it is typed and kept out of the browser's
            // autofill store. It is never rendered back: the server returns
            // which credentials are set, not their values.
            type={SECRET_FIELDS.has(field) ? "password" : "text"}
            autoComplete={SECRET_FIELDS.has(field) ? "off" : undefined}
            disabled={isSubmitting}
            readOnly={locked?.includes(field)}
            defaultValue={defaults?.[field]}
            className={
              stacked
                ? "input input-bordered input-sm w-full"
                : "input input-bordered input-sm min-w-44 flex-1"
            }
            placeholder={placeholderFor(field)}
          />,
        ),
      )}
      <div className={stacked ? "flex justify-end" : "contents"}>
        <button className="btn btn-primary btn-sm" disabled={isSubmitting}>
          {isSubmitting ? "Sending…" : submitLabel}
        </button>
      </div>
    </form>
  );
}

function fieldValue(form: FormData, name: string) {
  const value = form.get(name);
  return typeof value === "string" ? value : "";
}
