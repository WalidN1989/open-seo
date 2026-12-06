import { emailWhatsappOrderRequest } from "./whatsappOrderEmail";
import { WhatsappHandoffService } from "./WhatsappHandoffService";
import { WhatsappHandoffOutboxRepository } from "../repositories/WhatsappHandoffOutboxRepository";
/* oxlint-disable max-lines, max-depth, max-params */
import { waitUntil } from "cloudflare:workers";
import { requireWhatsappSendAllowed } from "./WhatsappSendPolicyService";
import { wakeWhatsappReply } from "./WhatsappReplyWakeupService";
import type { z } from "zod";
import { BusinessModuleService } from "@/server/features/business-modules/services/BusinessModuleService";
import { AppError } from "@/server/lib/errors";
import {
  decryptCredentials,
  encryptCredentials,
  mergeCredentials,
  stripCredentials,
} from "@/server/lib/connection-secrets";
import { integrationCatalogue } from "@/shared/integration-catalogue";
import { getRequiredEnvValue } from "@/server/lib/runtime-env";
import type {
  createIntegrationSchema,
  deleteIntegrationSchema,
  revealIntegrationCredentialSchema,
  createVoiceAgentSchema,
  appendVoiceTranscriptSchema,
  createWebhookEndpointSchema,
  createWhatsappConnectionSchema,
  updateWhatsappConnectionSchema,
  createWhatsappAutomationSchema,
  createWhatsappCampaignSchema,
  createWhatsappOrderSchema,
  createWhatsappTemplateSchema,
  sendWhatsappMessageSchema,
  testWebhookEndpointSchema,
  testIntegrationSchema,
  updateIntegrationSchema,
  retryWebhookDeliverySchema,
  startVoiceConversationSchema,
  transcribeVoiceAudioSchema,
  endVoiceConversationSchema,
  launchWhatsappCampaignSchema,
  updateWhatsappConversationSchema,
  updateWhatsappContactProfileSchema,
  addWhatsappContactTagSchema,
  upsertWhatsappContactAttributeSchema,
  createWhatsappInternalNoteSchema,
  runIntegrationActionSchema,
} from "@/types/schemas/communications";
import { CommunicationsRepository } from "../repositories/CommunicationsRepository";
import type {
  InboundWhatsappMessage,
  WhatsappDeliveryUpdate,
} from "../providers/whatsapp";
import {
  createContentTemplate,
  fetchApproval,
  submitForApproval,
} from "../providers/twilioContent";
import {
  isWhatsappSandbox,
  parseMetaPayload,
  parseTwilioPayload,
  resolveCredential,
  sendWhatsappText,
  sendWhatsappTemplate,
} from "../providers/whatsapp";
import {
  verifyMetaSignature,
  verifyTwilioSignature,
} from "../providers/signatures";
import { deliverWebhook, validateWebhookUrl } from "../providers/webhooks";
import { speakWithDeepgram, transcribeWithDeepgram } from "../providers/voice";
import { buildVoiceAgentContext } from "./VoiceAgentContext";
import { learnFromConversation, rememberNow } from "./VoiceLearningService";
import { asksToRemember } from "@/server/features/voice/remember";
import { isFarewell } from "@/server/features/voice/remember";
import {
  runApifyActor,
  scrapeWithFirecrawl,
  testIntegrationConnection,
} from "../providers/integrations";
import { generateVoiceAgentReply } from "../providers/voice-ai";
import { VoiceAnalystService } from "@/server/features/voice/services/VoiceAnalystService";
import { BusinessAuditRepository } from "@/server/features/business-modules/repositories/BusinessAuditRepository";
import { isUniqueViolation } from "@/server/lib/db-errors";
import { replyToInbound } from "./WhatsappAssistantReplyService";
import { runWhatsappAutomationFallback } from "./WhatsappAutomationFallback";
import { WhatsappAssistantRepository } from "../repositories/WhatsappAssistantRepository";
import { WhatsappReplyJobRepository } from "../repositories/WhatsappReplyJobRepository";
import { findAccessCodeCandidate } from "@/server/features/clients/codeInMessage";
import { BusinessModuleRepository } from "@/server/features/business-modules/repositories/BusinessModuleRepository";

async function auditMutation(
  organizationId: string,
  userId: string,
  action: string,
  targetType: string,
  targetId: string,
  metadata?: Record<string, unknown>,
) {
  await BusinessAuditRepository.record({
    organizationId,
    actorUserId: userId,
    action,
    targetType,
    targetId,
    metadata,
  });
}

async function whatsappWorkspace(organizationId: string, userId: string) {
  await BusinessModuleService.requireAccess(organizationId, userId, "whatsapp");
  const [workspace, members] = await Promise.all([
    CommunicationsRepository.getWhatsappWorkspace(organizationId),
    BusinessModuleRepository.listMembers(organizationId),
  ]);
  // The encrypted token never leaves the server. The UI is told which
  // credentials are set so it can say "configured", never their values.
  return {
    ...workspace,
    connections: await Promise.all(
      workspace.connections.map((connection) => stripCredentials(connection)),
    ),
    members,
  };
}

async function markWhatsappConversationRead(
  organizationId: string,
  userId: string,
  data: { conversationId: string; inboundMessageId: string },
) {
  await BusinessModuleService.requireAccess(organizationId, userId, "whatsapp");
  await CommunicationsRepository.markWhatsappConversationRead(
    organizationId,
    data.conversationId,
    data.inboundMessageId,
  );
}
/**
 * The tabs that are not the inbox. Fetched when one of them is opened, so
 * the inbox's poll does not carry five collections nobody is looking at.
 */
async function whatsappOperations(organizationId: string, userId: string) {
  await BusinessModuleService.requireAccess(organizationId, userId, "whatsapp");
  return CommunicationsRepository.getWhatsappOperations(organizationId);
}

/**
 * The key a provider's adapter reads its secret under.
 *
 * Meta calls it an access token and every Meta path resolves ACCESS_TOKEN.
 * Twilio calls it an auth token and every Twilio path — send, template,
 * webhook signature — resolves AUTH_TOKEN. Storing every provider's secret
 * as ACCESS_TOKEN meant a Twilio connection saved cleanly and then failed on
 * its first message, with the secret sitting encrypted under the wrong name.
 */
/**
 * Drops fields the form left empty. An empty optional string is not "no
 * value" to the database: Postgres treats "" as a real value in a unique
 * index, so two Twilio connections with no Meta phone number ID would
 * collide on ("twilio", ""). Null does not collide.
 */
function withoutBlanks<T extends Record<string, unknown>>(
  input: T,
): Partial<T> {
  const kept: Partial<T> = {};
  for (const [key, value] of Object.entries(input)) {
    if (value !== undefined && value !== "")
      Object.assign(kept, { [key]: value });
  }
  return kept;
}

function credentialKeyFor(provider: string) {
  return provider === "twilio" ? "AUTH_TOKEN" : "ACCESS_TOKEN";
}

async function createWhatsappConnection(
  organizationId: string,
  userId: string,
  input: z.infer<typeof createWhatsappConnectionSchema>,
) {
  await BusinessModuleService.requireAccess(
    organizationId,
    userId,
    "whatsapp",
    "admin",
  );
  // A Meta connection is routed by phone_number_id. Creating one without it
  // produces a connection that looks configured and silently receives nothing,
  // so it is refused at the boundary rather than discovered later.
  if (input.provider === "meta_cloud" && !input.phoneNumberId) {
    throw new AppError(
      "VALIDATION_ERROR",
      "A Meta connection needs its phone number ID from WhatsApp Manager, or it cannot receive messages.",
    );
  }
  const { accessToken, ...rest } = input;
  const credentials = await encryptCredentials(
    accessToken ? { [credentialKeyFor(input.provider)]: accessToken } : {},
  );
  const connection = await CommunicationsRepository.createWhatsappConnection(
    organizationId,
    { ...withoutBlanks(rest), provider: input.provider, credentials },
  ).catch((error: unknown) => {
    if (!isUniqueViolation(error)) throw error;
    throw new AppError(
      "CONFLICT",
      "This number is already connected. Open its row under Settings and use Update connection to change the token or details.",
    );
  });
  await auditMutation(
    organizationId,
    userId,
    "whatsapp.connection.created",
    "whatsapp_connection",
    connection.id,
    { provider: connection.provider },
  );
  return connection;
}
async function createWhatsappTemplate(
  organizationId: string,
  userId: string,
  input: z.infer<typeof createWhatsappTemplateSchema>,
) {
  await BusinessModuleService.requireAccess(
    organizationId,
    userId,
    "whatsapp",
    "manage",
  );
  const template = await CommunicationsRepository.createWhatsappTemplate(
    organizationId,
    input,
  );
  // A real WhatsApp number cannot message anyone out of the blue until Meta
  // has approved the wording, so a new template is written at Twilio and put
  // to Meta straight away. An already-approved id is left alone.
  const submitted = input.externalTemplateId
    ? null
    : await submitTemplateForApproval(organizationId, template).catch(
        (error: unknown) => {
          console.error("WhatsApp template submission failed", error);
          return null;
        },
      );
  await auditMutation(
    organizationId,
    userId,
    "whatsapp.template.created",
    "whatsapp_template",
    template.id,
    { status: submitted?.status ?? template.status },
  );
  return submitted ?? template;
  return template;
}

/**
 * Writes one template at Twilio and asks Meta to approve it. Returns the row
 * as it now stands: pending while Meta decides.
 */
async function submitTemplateForApproval(
  organizationId: string,
  template: {
    id: string;
    name: string;
    languageCode: string;
    category: string;
    body: string;
    mediaUrl: string | null;
  },
) {
  const connection =
    await CommunicationsRepository.firstWhatsappConnection(organizationId);
  if (!connection || connection.provider !== "twilio") return null;
  const draft = {
    name: template.name,
    languageCode: template.languageCode,
    body: template.body,
    mediaUrl: template.mediaUrl,
    category:
      template.category === "utility"
        ? ("UTILITY" as const)
        : template.category === "authentication"
          ? ("AUTHENTICATION" as const)
          : ("MARKETING" as const),
  };
  const contentSid = await createContentTemplate(connection, draft);
  const approval = await submitForApproval(connection, contentSid, draft);
  return CommunicationsRepository.updateWhatsappTemplate(
    organizationId,
    template.id,
    { externalTemplateId: contentSid, status: approval.status },
  );
}

/**
 * Where a submitted template stands with Meta. Approval takes minutes to a
 * day, so this is asked for rather than waited on.
 */
async function refreshWhatsappTemplate(
  organizationId: string,
  userId: string,
  input: { templateId: string },
) {
  await BusinessModuleService.requireAccess(
    organizationId,
    userId,
    "whatsapp",
    "manage",
  );
  const template = await CommunicationsRepository.getWhatsappTemplate(
    organizationId,
    input.templateId,
  );
  if (!template) throw new AppError("NOT_FOUND", "Template not found.");
  const connection =
    await CommunicationsRepository.firstWhatsappConnection(organizationId);
  if (!template.externalTemplateId || connection?.provider !== "twilio") {
    return { status: template.status, reason: null };
  }
  const approval = await fetchApproval(connection, template.externalTemplateId);
  await CommunicationsRepository.updateWhatsappTemplate(
    organizationId,
    template.id,
    { status: approval.status },
  );
  return approval;
}

/**
 * Removes a template from the list. A rejected one cannot be edited and
 * resubmitted — WhatsApp wants a fresh submission — so it is deleted and
 * written again.
 */
async function deleteWhatsappTemplate(
  organizationId: string,
  userId: string,
  input: { templateId: string },
) {
  await BusinessModuleService.requireAccess(
    organizationId,
    userId,
    "whatsapp",
    "manage",
  );
  const removed = await CommunicationsRepository.deleteWhatsappTemplate(
    organizationId,
    input.templateId,
  );
  if (!removed) throw new AppError("NOT_FOUND", "Template not found.");
  await auditMutation(
    organizationId,
    userId,
    "whatsapp.template.deleted",
    "whatsapp_template",
    removed.id,
    { name: removed.name },
  );
  return { templateId: removed.id };
}

async function updateWhatsappConversation(
  organizationId: string,
  userId: string,
  input: z.infer<typeof updateWhatsappConversationSchema>,
) {
  await BusinessModuleService.requireAccess(
    organizationId,
    userId,
    "whatsapp",
    "manage",
  );
  const [contactValid, memberValid] = await Promise.all([
    input.contactId
      ? CommunicationsRepository.contactBelongsToOrganization(
          organizationId,
          input.contactId,
        )
      : true,
    input.assignedMemberId
      ? CommunicationsRepository.memberBelongsToOrganization(
          organizationId,
          input.assignedMemberId,
        )
      : true,
  ]);
  if (!contactValid || !memberValid)
    throw new Error("Contact or assignee not found.");
  const conversation =
    await CommunicationsRepository.updateWhatsappConversation(
      organizationId,
      input,
    );
  if (!conversation) throw new Error("WhatsApp conversation not found.");
  await BusinessAuditRepository.record({
    organizationId,
    actorUserId: userId,
    action: "whatsapp.conversation.updated",
    targetType: "whatsapp_conversation",
    targetId: conversation.id,
    metadata: {
      assignedMemberId: conversation.assignedMemberId,
      contactId: conversation.contactId,
      status: conversation.status,
      replyMode: conversation.replyMode,
      requestedReplyMode: input.replyMode,
      replyRevision: conversation.replyRevision,
    },
  });
  return conversation;
}

async function updateWhatsappContactProfile(
  organizationId: string,
  userId: string,
  input: z.infer<typeof updateWhatsappContactProfileSchema>,
) {
  await BusinessModuleService.requireAccess(
    organizationId,
    userId,
    "whatsapp",
    "manage",
  );
  if (
    !(await CommunicationsRepository.contactBelongsToOrganization(
      organizationId,
      input.contactId,
    ))
  )
    throw new Error("WhatsApp contact not found.");
  return CommunicationsRepository.updateWhatsappContactProfile(
    organizationId,
    input,
  );
}

async function addWhatsappContactTag(
  organizationId: string,
  userId: string,
  input: z.infer<typeof addWhatsappContactTagSchema>,
) {
  await BusinessModuleService.requireAccess(
    organizationId,
    userId,
    "whatsapp",
    "manage",
  );
  if (
    !(await CommunicationsRepository.contactBelongsToOrganization(
      organizationId,
      input.contactId,
    ))
  )
    throw new Error("WhatsApp contact not found.");
  return CommunicationsRepository.addWhatsappContactTag(organizationId, input);
}

async function upsertWhatsappContactAttribute(
  organizationId: string,
  userId: string,
  input: z.infer<typeof upsertWhatsappContactAttributeSchema>,
) {
  await BusinessModuleService.requireAccess(
    organizationId,
    userId,
    "whatsapp",
    "manage",
  );
  if (
    !(await CommunicationsRepository.contactBelongsToOrganization(
      organizationId,
      input.contactId,
    ))
  )
    throw new Error("WhatsApp contact not found.");
  return CommunicationsRepository.upsertWhatsappContactAttribute(
    organizationId,
    input,
  );
}

async function createWhatsappInternalNote(
  organizationId: string,
  userId: string,
  input: z.infer<typeof createWhatsappInternalNoteSchema>,
) {
  await BusinessModuleService.requireAccess(
    organizationId,
    userId,
    "whatsapp",
    "manage",
  );
  if (
    !(await CommunicationsRepository.whatsappEntityBelongsToOrganization(
      organizationId,
      "conversation",
      input.conversationId,
    ))
  )
    throw new Error("WhatsApp conversation not found.");
  const membership = await BusinessModuleRepository.findMembership(
    organizationId,
    userId,
  );
  if (!membership) throw new Error("Organization member not found.");
  return CommunicationsRepository.createWhatsappInternalNote(
    organizationId,
    membership.id,
    input,
  );
}

async function createWhatsappCampaign(
  organizationId: string,
  userId: string,
  input: z.infer<typeof createWhatsappCampaignSchema>,
) {
  await BusinessModuleService.requireAccess(
    organizationId,
    userId,
    "whatsapp",
    "manage",
  );
  const [connectionValid, templateValid] = await Promise.all([
    CommunicationsRepository.whatsappEntityBelongsToOrganization(
      organizationId,
      "connection",
      input.connectionId,
    ),
    CommunicationsRepository.whatsappEntityBelongsToOrganization(
      organizationId,
      "template",
      input.templateId,
    ),
  ]);
  if (!connectionValid || !templateValid) {
    throw new Error("WhatsApp connection or template not found.");
  }
  // One campaign per name: a double-clicked Save used to leave three
  // identical drafts, each of which could be launched.
  if (
    await CommunicationsRepository.whatsappCampaignNameTaken(
      organizationId,
      input.name,
    )
  ) {
    throw new AppError(
      "CONFLICT",
      `A campaign named "${input.name.trim()}" already exists. Pick another name.`,
    );
  }
  const campaign = await CommunicationsRepository.createWhatsappCampaign(
    organizationId,
    input,
  );
  await auditMutation(
    organizationId,
    userId,
    "whatsapp.campaign.created",
    "whatsapp_campaign",
    campaign.id,
  );
  return campaign;
}

/**
 * Removes a campaign from the list. Messages it already sent stay in each
 * chat; only a campaign in the middle of sending cannot be removed.
 */
async function deleteWhatsappCampaign(
  organizationId: string,
  userId: string,
  input: { campaignId: string },
) {
  await BusinessModuleService.requireAccess(
    organizationId,
    userId,
    "whatsapp",
    "manage",
  );
  const context = await CommunicationsRepository.getWhatsappCampaignContext(
    organizationId,
    input.campaignId,
  );
  if (context?.campaign.status === "running") {
    throw new AppError("CONFLICT", "This campaign is still sending.");
  }
  const removed = await CommunicationsRepository.deleteWhatsappCampaign(
    organizationId,
    input.campaignId,
  );
  if (!removed) throw new AppError("NOT_FOUND");
  await auditMutation(
    organizationId,
    userId,
    "whatsapp.campaign.deleted",
    "whatsapp_campaign",
    removed.id,
    { name: removed.name },
  );
  return { campaignId: removed.id };
}

async function launchWhatsappCampaign(
  organizationId: string,
  userId: string,
  input: z.infer<typeof launchWhatsappCampaignSchema>,
) {
  await BusinessModuleService.requireAccess(
    organizationId,
    userId,
    "whatsapp",
    "manage",
  );
  const context = await CommunicationsRepository.getWhatsappCampaignContext(
    organizationId,
    input.campaignId,
  );
  if (!context) throw new Error("WhatsApp campaign not found.");
  if (
    context.campaign.status !== "draft" &&
    context.campaign.status !== "scheduled"
  ) {
    throw new Error("Only draft or scheduled campaigns can be launched.");
  }
  // The sandbox can hold no approved templates, but everyone who has joined
  // it has an open session, and a plain message with the template's text and
  // image reaches them. A real sender still needs the approved template.
  const sandbox = isWhatsappSandbox(context.connection);
  if (!sandbox && context.template.status !== "approved") {
    throw new Error("Campaigns require a provider-approved WhatsApp template.");
  }
  if (!context.conversations.length) {
    throw new AppError(
      "VALIDATION_ERROR",
      "No open WhatsApp conversations are linked to contacts who opted in to marketing.",
    );
  }
  const templateText = `${context.template.body}\n${context.template.mediaUrl ?? ""}`;
  const requiredVariableKeys = [
    ...new Set(
      [...templateText.matchAll(/\{\{\s*(\d+)\s*\}\}/g)].map(
        (match) => match[1],
      ),
    ),
  ];
  const missingVariableKeys = requiredVariableKeys.filter(
    (key) => !input.variables[key]?.trim(),
  );
  if (missingVariableKeys.length) {
    throw new AppError(
      "VALIDATION_ERROR",
      `Fill template variable${missingVariableKeys.length === 1 ? "" : "s"} ${missingVariableKeys.join(", ")}.`,
    );
  }
  if (
    context.connection.provider === "meta_cloud" &&
    requiredVariableKeys.length
  ) {
    throw new AppError(
      "VALIDATION_ERROR",
      "Variable campaign templates are not supported for Meta Cloud senders yet.",
    );
  }
  const renderTemplate = (value: string) =>
    value.replace(
      /\{\{\s*(\d+)\s*\}\}/g,
      (whole, key: string) => input.variables[key] ?? whole,
    );
  const renderedBody = renderTemplate(context.template.body);
  const renderedMediaUrl = context.template.mediaUrl
    ? renderTemplate(context.template.mediaUrl)
    : undefined;
  if (renderedMediaUrl) {
    let parsedMediaUrl: URL;
    try {
      parsedMediaUrl = new URL(renderedMediaUrl);
    } catch {
      throw new AppError(
        "VALIDATION_ERROR",
        "The campaign image variable did not produce a valid public URL.",
      );
    }
    if (
      parsedMediaUrl.protocol !== "https:" ||
      !/\.(?:jpe?g|png)$/i.test(parsedMediaUrl.pathname)
    ) {
      throw new AppError(
        "VALIDATION_ERROR",
        "WhatsApp image templates require a public HTTPS JPG, JPEG, or PNG image.",
      );
    }
  }
  const startedAt = new Date().toISOString();
  const claimed = await CommunicationsRepository.claimWhatsappCampaign(
    organizationId,
    context.campaign.id,
    startedAt,
  );
  if (!claimed) {
    throw new AppError("CONFLICT", "This campaign has already been launched.");
  }
  let sent = 0;
  let failed = 0;
  let skipped = 0;
  for (const conversation of context.conversations) {
    if (!conversation.externalConversationId) continue;
    if (
      !(await CommunicationsRepository.whatsappCampaignRecipientAllowed(
        organizationId,
        conversation.id,
      ))
    ) {
      skipped += 1;
      continue;
    }
    const queued = await CommunicationsRepository.createQueuedWhatsappMessage(
      organizationId,
      conversation.id,
      renderedBody,
    );
    try {
      const result = sandbox
        ? await sendWhatsappText(
            context.connection,
            conversation.externalConversationId,
            renderedBody,
            undefined,
            renderedMediaUrl,
          )
        : await sendWhatsappTemplate(
            context.connection,
            conversation.externalConversationId,
            { ...context.template, variables: input.variables },
          );
      await CommunicationsRepository.completeWhatsappMessage(
        organizationId,
        queued.id,
        {
          externalMessageId: result.externalMessageId,
          status: result.status,
          sentAt: new Date().toISOString(),
        },
      );
      sent += 1;
    } catch {
      await CommunicationsRepository.completeWhatsappMessage(
        organizationId,
        queued.id,
        { status: "failed" },
      );
      failed += 1;
    }
  }
  await CommunicationsRepository.updateWhatsappCampaign(
    organizationId,
    context.campaign.id,
    {
      status: failed > 0 ? "completed_with_errors" : "completed",
      completedAt: new Date().toISOString(),
    },
  );
  await emitBusinessEvent(organizationId, "whatsapp.campaign.completed", {
    campaignId: context.campaign.id,
    sent,
    failed,
    skipped,
  });
  await auditMutation(
    organizationId,
    userId,
    "whatsapp.campaign.launched",
    "whatsapp_campaign",
    context.campaign.id,
    { sent, failed, skipped },
  );
  return { campaignId: context.campaign.id, sent, failed, skipped };
}

async function createWhatsappAutomation(
  organizationId: string,
  userId: string,
  input: z.infer<typeof createWhatsappAutomationSchema>,
) {
  await BusinessModuleService.requireAccess(
    organizationId,
    userId,
    "whatsapp",
    "manage",
  );
  const templateValid =
    await CommunicationsRepository.whatsappEntityBelongsToOrganization(
      organizationId,
      "template",
      input.responseTemplateId,
    );
  if (!templateValid) throw new Error("WhatsApp template not found.");
  const automation = await CommunicationsRepository.createWhatsappAutomation(
    organizationId,
    input,
  );
  await auditMutation(
    organizationId,
    userId,
    "whatsapp.automation.created",
    "whatsapp_automation",
    automation.id,
  );
  return automation;
}

async function createWhatsappOrder(
  organizationId: string,
  userId: string,
  input: z.infer<typeof createWhatsappOrderSchema>,
) {
  await BusinessModuleService.requireAccess(
    organizationId,
    userId,
    "whatsapp",
    "manage",
  );
  const [conversationValid, contactValid] = await Promise.all([
    input.conversationId
      ? CommunicationsRepository.whatsappEntityBelongsToOrganization(
          organizationId,
          "conversation",
          input.conversationId,
        )
      : true,
    input.contactId
      ? CommunicationsRepository.whatsappEntityBelongsToOrganization(
          organizationId,
          "contact",
          input.contactId,
        )
      : true,
  ]);
  if (!conversationValid || !contactValid) {
    throw new Error("WhatsApp conversation or contact not found.");
  }
  const order = await CommunicationsRepository.createWhatsappOrder(
    organizationId,
    input,
  );
  await emitBusinessEvent(organizationId, "whatsapp.order.requested", {
    orderId: order.id,
    amountCents: order.amountCents,
  });
  await auditMutation(
    organizationId,
    userId,
    "whatsapp.order.created",
    "whatsapp_order",
    order.id,
    { amountCents: order.amountCents },
  );
  if (order.status === "requested") {
    await emailWhatsappOrderRequest(organizationId, order.id);
  }
  return order;
}
async function voiceWorkspace(organizationId: string, userId: string) {
  await BusinessModuleService.requireAccess(organizationId, userId, "voice");
  const workspace =
    await CommunicationsRepository.getVoiceWorkspace(organizationId);
  return {
    ...workspace,
    agents: workspace.agents.filter(
      (agent) =>
        agent.speechToTextProvider !== "microsoft_azure" &&
        agent.textToSpeechProvider !== "microsoft_azure",
    ),
  };
}
async function createVoiceAgent(
  organizationId: string,
  userId: string,
  input: z.infer<typeof createVoiceAgentSchema>,
) {
  await BusinessModuleService.requireAccess(
    organizationId,
    userId,
    "voice",
    "admin",
  );
  if (
    input.speechToTextProvider === "microsoft_azure" ||
    input.textToSpeechProvider === "microsoft_azure"
  ) {
    throw new Error(
      "Azure voice has been removed. Use ElevenLabs for business calls.",
    );
  }
  const agent = await CommunicationsRepository.createVoiceAgent(
    organizationId,
    input,
  );
  await auditMutation(
    organizationId,
    userId,
    "voice.agent.created",
    "voice_agent",
    agent.id,
    { modelProvider: agent.modelProvider },
  );
  return agent;
}

async function startVoiceConversation(
  organizationId: string,
  userId: string,
  input: z.infer<typeof startVoiceConversationSchema>,
) {
  await BusinessModuleService.requireAccess(
    organizationId,
    userId,
    "voice",
    "manage",
  );
  const agent = await CommunicationsRepository.getVoiceAgent(
    organizationId,
    input.agentConfigId,
  );
  const contactValid = input.contactId
    ? await CommunicationsRepository.contactBelongsToOrganization(
        organizationId,
        input.contactId,
      )
    : true;
  if (!agent || !contactValid)
    throw new Error("Voice agent or contact not found.");
  if (
    agent.speechToTextProvider === "microsoft_azure" ||
    agent.textToSpeechProvider === "microsoft_azure"
  ) {
    throw new Error(
      "Azure voice has been removed. Use ElevenLabs for business calls.",
    );
  }
  const conversation = await CommunicationsRepository.startVoiceConversation(
    organizationId,
    input,
  );
  // While the greeting plays, wake the database and read the workspace, so
  // the first question is answered instead of waited on.
  waitUntil(VoiceAnalystService.prewarm(organizationId, userId));
  await emitBusinessEvent(organizationId, "voice.conversation.started", {
    conversationId: conversation.id,
    agentConfigId: conversation.agentConfigId,
  });
  await auditMutation(
    organizationId,
    userId,
    "voice.conversation.started",
    "voice_conversation",
    conversation.id,
    { agentConfigId: conversation.agentConfigId },
  );
  return conversation;
}

async function appendVoiceTranscript(
  organizationId: string,
  userId: string,
  input: z.infer<typeof appendVoiceTranscriptSchema>,
) {
  await BusinessModuleService.requireAccess(
    organizationId,
    userId,
    "voice",
    "manage",
  );
  const conversation = await CommunicationsRepository.getVoiceConversation(
    organizationId,
    input.conversationId,
  );
  if (!conversation || conversation.status !== "active") {
    throw new Error("Active voice conversation not found.");
  }
  return CommunicationsRepository.appendVoiceTranscript(organizationId, input);
}

async function endVoiceConversation(
  organizationId: string,
  userId: string,
  input: z.infer<typeof endVoiceConversationSchema>,
) {
  await BusinessModuleService.requireAccess(
    organizationId,
    userId,
    "voice",
    "manage",
  );
  const existing = await CommunicationsRepository.getVoiceConversation(
    organizationId,
    input.conversationId,
  );
  if (!existing) throw new Error("Voice conversation not found.");
  const conversation = await CommunicationsRepository.endVoiceConversation(
    organizationId,
    input.conversationId,
  );
  await emitBusinessEvent(organizationId, "voice.conversation.completed", {
    conversationId: input.conversationId,
  });
  // Learned from while it is fresh; the reply to "end" does not wait for it.
  waitUntil(
    learnFromConversation(organizationId, input.conversationId).catch((error) =>
      console.error("[voice-learning] conversation failed:", error),
    ),
  );
  await auditMutation(
    organizationId,
    userId,
    "voice.conversation.completed",
    "voice_conversation",
    input.conversationId,
  );
  return conversation;
}

/**
 * Clears voice history: one conversation, or all of them. The transcripts
 * are the person's own record of what was said, so removing them is theirs
 * to decide and takes effect at once.
 */
async function deleteVoiceHistory(
  organizationId: string,
  userId: string,
  input: { conversationId?: string; all?: boolean },
) {
  await BusinessModuleService.requireAccess(
    organizationId,
    userId,
    "voice",
    "manage",
  );
  const ids = input.all
    ? await CommunicationsRepository.listVoiceConversationIds(organizationId)
    : input.conversationId
      ? [input.conversationId]
      : [];
  const removed = await CommunicationsRepository.deleteVoiceConversations(
    organizationId,
    ids,
  );
  await auditMutation(
    organizationId,
    userId,
    "voice.history.deleted",
    "voice_conversation",
    input.conversationId ?? "all",
    { removed },
  );
  return { removed };
}

async function voiceSessionContext(
  organizationId: string,
  conversationId: string,
) {
  const conversation = await CommunicationsRepository.getVoiceConversation(
    organizationId,
    conversationId,
  );
  if (!conversation || conversation.status !== "active") {
    throw new Error("Active voice conversation not found.");
  }
  const agent = await CommunicationsRepository.getVoiceAgent(
    organizationId,
    conversation.agentConfigId,
  );
  if (!agent) throw new Error("Voice agent not found.");
  return { conversation, agent };
}

async function transcribeVoiceAudio(
  organizationId: string,
  userId: string,
  input: z.infer<typeof transcribeVoiceAudioSchema>,
) {
  await BusinessModuleService.requireAccess(
    organizationId,
    userId,
    "voice",
    "manage",
  );
  const { agent } = await voiceSessionContext(
    organizationId,
    input.conversationId,
  );
  if (
    agent.speechToTextProvider !== "deepgram" ||
    agent.textToSpeechProvider !== "deepgram"
  ) {
    throw new Error(
      "This browser voice provider is no longer available. Use ElevenLabs for business calls.",
    );
  }
  const startedAt = Date.now();
  const result = await transcribeWithDeepgram(
    agent.credentialReference,
    input.audioBase64,
    input.mimeType,
    input.language,
  );
  const heardAt = Date.now();
  // Nothing was said. Save no turn and generate no reply: an empty message
  // would pollute the transcript and the history the agent learns from.
  if (!result.transcript) return { ...result, heardNothing: true as const };

  await CommunicationsRepository.appendVoiceTranscript(organizationId, {
    conversationId: input.conversationId,
    speaker: "user",
    transcript: result.transcript,
  });
  // "Remember that…" is kept before the reply is written, so the reply can
  // already follow it.
  if (asksToRemember(result.transcript)) {
    await rememberNow(organizationId, agent.id, result.transcript).catch(
      (error) => console.error("[voice-learning] remember failed:", error),
    );
  }
  if (agent.modelProvider === "anthropic") {
    try {
      const history =
        await CommunicationsRepository.getVoiceConversationMessages(
          organizationId,
          input.conversationId,
        );
      // Both contexts are independent reads; waiting on one before starting
      // the other added their latencies to every spoken turn.
      const [businessContext, analystContext] = await Promise.all([
        buildVoiceAgentContext(organizationId, agent.id, result.transcript),
        // The in-app voice is a teammate's, never a customer's: it answers
        // about the projects that teammate can see.
        VoiceAnalystService.contextForTurn(
          organizationId,
          userId,
          history
            .filter((turn) => turn.speaker === "user")
            .map((turn) => turn.transcript),
        ),
      ]);
      const generated = await generateVoiceAgentReply({
        agentName: agent.name,
        credentialReference: agent.credentialReference,
        history,
        businessContext,
        analystContext: analystContext.text,
      });
      const answeredAt = Date.now();
      const spokenReply = generated.reply
        .replaceAll(/https?:\/\/\S+/g, "")
        .replaceAll(/\s{2,}/g, " ")
        .trim();
      const speech = await speakWithDeepgram(
        agent.credentialReference,
        spokenReply,
      );
      await CommunicationsRepository.appendVoiceTranscript(organizationId, {
        conversationId: input.conversationId,
        speaker: "agent",
        transcript: generated.reply,
      });
      // One line per turn, so a slow reply can be blamed on the right step.
      console.info(
        `[voice] turn: heard ${heardAt - startedAt}ms, answered ${answeredAt - heardAt}ms, spoke ${Date.now() - answeredAt}ms`,
      );
      // "Thanks, that's all" ends the conversation once the reply has played.
      return {
        ...result,
        ...speech,
        reply: generated.reply,
        endsConversation: isFarewell(result.transcript),
      };
    } catch (error) {
      console.error("Voice agent response failed after transcription", error);
      return {
        ...result,
        replyError:
          error instanceof Error
            ? error.message
            : "The voice agent could not respond.",
      };
    }
  }
  return result;
}

/**
 * Strip the encrypted credential blob before anything leaves the server and
 * replace it with the field keys that are set. The browser needs to know a
 * secret exists so it can say "leave blank to keep"; it must never be handed
 * the value, encrypted or not.
 */
async function withoutSecrets<
  T extends { credentials?: string | null; providerKey?: string },
>(
  connection: T,
): Promise<
  Omit<T, "credentials"> & {
    credentialKeysSet: string[];
    credentialValues: Record<string, string>;
  }
> {
  const { credentials, ...rest } = connection;
  const stored = await decryptCredentials(credentials);
  const entry = integrationCatalogue.find(
    (item) => item.key === connection.providerKey,
  );
  // A store URL is not a secret, and hiding it means the page cannot tell you
  // which store it is connected to. Only fields declared secret are withheld;
  // those are revealed one at a time through their own audited call.
  const visible: Record<string, string> = {};
  for (const field of entry?.credentialFields ?? []) {
    if (field.type === "secret") continue;
    const value = stored[field.key];
    if (value) visible[field.key] = value;
  }
  return {
    ...rest,
    credentialKeysSet: Object.keys(stored).toSorted(),
    credentialValues: visible,
  };
}

async function integrationsWorkspace(organizationId: string, userId: string) {
  await BusinessModuleService.requireAccess(
    organizationId,
    userId,
    "integrations",
  );
  const workspace =
    await CommunicationsRepository.getIntegrationsWorkspace(organizationId);
  return {
    ...workspace,
    connections: await Promise.all(workspace.connections.map(withoutSecrets)),
  };
}
async function createIntegration(
  organizationId: string,
  userId: string,
  input: z.infer<typeof createIntegrationSchema>,
) {
  await BusinessModuleService.requireAccess(
    organizationId,
    userId,
    "integrations",
    "admin",
  );
  if (input.providerKey === "microsoft_azure") {
    throw new Error(
      "Azure voice has been removed. Use ElevenLabs for business calls.",
    );
  }
  const connection = await CommunicationsRepository.createIntegration(
    organizationId,
    {
      providerKey: input.providerKey,
      displayName: input.displayName,
      credentialReference: input.credentialReference,
      credentials: await encryptCredentials(input.credentials ?? {}),
    },
  );
  await auditMutation(
    organizationId,
    userId,
    "integration.created",
    "integration_connection",
    connection.id,
    { providerKey: connection.providerKey },
  );
  return withoutSecrets(connection);
}

async function updateIntegration(
  organizationId: string,
  userId: string,
  input: z.infer<typeof updateIntegrationSchema>,
) {
  await BusinessModuleService.requireAccess(
    organizationId,
    userId,
    "integrations",
    "admin",
  );
  // Read the stored blob first so an untouched secret field, which arrives
  // blank because the browser is never sent it, keeps its existing value
  // instead of wiping a working credential.
  const current = await CommunicationsRepository.getIntegration(
    organizationId,
    input.connectionId,
  );
  if (!current) throw new Error("Integration connection not found.");
  const connection = await CommunicationsRepository.updateIntegration(
    organizationId,
    input.connectionId,
    {
      displayName: input.displayName,
      credentialReference: input.credentialReference,
      credentials: await mergeCredentials(
        current.credentials,
        input.credentials ?? {},
      ),
    },
  );
  if (!connection) throw new Error("Integration connection not found.");
  await auditMutation(
    organizationId,
    userId,
    "integration.updated",
    "integration_connection",
    connection.id,
    { providerKey: connection.providerKey },
  );
  return withoutSecrets(connection);
}

/**
 * Hand back one stored secret so an owner can check what is configured.
 * Admin-only and audited: reading a credential is a privileged act even when
 * it is your own, and the trail is what makes that safe to offer at all.
 */
async function revealIntegrationCredential(
  organizationId: string,
  userId: string,
  input: z.infer<typeof revealIntegrationCredentialSchema>,
) {
  await BusinessModuleService.requireAccess(
    organizationId,
    userId,
    "integrations",
    "admin",
  );
  const connection = await CommunicationsRepository.getIntegration(
    organizationId,
    input.connectionId,
  );
  if (!connection) throw new Error("Integration connection not found.");
  const stored = await decryptCredentials(connection.credentials);
  const value = stored[input.fieldKey];
  if (!value) throw new Error("That credential is not set.");
  await auditMutation(
    organizationId,
    userId,
    "integration.credential.revealed",
    "integration_connection",
    connection.id,
    { providerKey: connection.providerKey, fieldKey: input.fieldKey },
  );
  return { value };
}

async function deleteIntegration(
  organizationId: string,
  userId: string,
  input: z.infer<typeof deleteIntegrationSchema>,
) {
  await BusinessModuleService.requireAccess(
    organizationId,
    userId,
    "integrations",
    "admin",
  );
  const connection = await CommunicationsRepository.deleteIntegration(
    organizationId,
    input.connectionId,
  );
  if (!connection) throw new Error("Integration connection not found.");
  await auditMutation(
    organizationId,
    userId,
    "integration.deleted",
    "integration_connection",
    connection.id,
    { providerKey: connection.providerKey },
  );
  return { id: connection.id };
}

/**
 * Set or rotate a tenant's WhatsApp credentials.
 *
 * A blank access token keeps the stored one. The browser is never sent the
 * value, so an untouched field arrives empty; treating that as "clear it"
 * would wipe a working connection every time someone renamed a number.
 */
async function updateWhatsappConnection(
  organizationId: string,
  userId: string,
  input: z.infer<typeof updateWhatsappConnectionSchema>,
) {
  await BusinessModuleService.requireAccess(
    organizationId,
    userId,
    "whatsapp",
    "admin",
  );
  const current = await CommunicationsRepository.getWhatsappConnection(
    organizationId,
    input.connectionId,
  );
  if (!current) throw new AppError("NOT_FOUND", "Connection not found.");

  const { connectionId, accessToken, provider, ...rest } = input;
  // The form renders every field on every update, so an untouched box arrives
  // as an empty string. Blank means "keep what is stored" — the same rule the
  // token follows — otherwise saving a new token would wipe the number.
  const changes = withoutBlanks(rest);
  const nextProvider = provider ?? current.provider;
  const providerChanged = nextProvider !== current.provider;
  if (providerChanged && !accessToken) {
    throw new AppError(
      "VALIDATION_ERROR",
      "Changing the provider needs that provider's token, or the connection saves and then cannot send.",
    );
  }
  if (
    nextProvider === "meta_cloud" &&
    !(changes.phoneNumberId ?? current.phoneNumberId)
  ) {
    throw new AppError(
      "VALIDATION_ERROR",
      "A Meta connection needs its phone number ID from WhatsApp Manager, or it cannot receive messages.",
    );
  }
  const secret = accessToken
    ? { [credentialKeyFor(nextProvider)]: accessToken }
    : {};
  const updated = await CommunicationsRepository.updateWhatsappConnection(
    organizationId,
    connectionId,
    {
      ...changes,
      ...(provider ? { provider } : {}),
      // A provider change replaces the secret rather than merging: the old
      // provider's token is dead weight and nothing should read it again.
      credentials: providerChanged
        ? await encryptCredentials(secret)
        : await mergeCredentials(current.credentials, secret),
    },
  );
  if (!updated) throw new AppError("NOT_FOUND", "Connection not found.");
  await auditMutation(
    organizationId,
    userId,
    "whatsapp.connection.updated",
    "whatsapp_connection",
    updated.id,
    { rotatedToken: Boolean(accessToken) },
  );
  return stripCredentials(updated);
}

async function testIntegration(
  organizationId: string,
  userId: string,
  input: z.infer<typeof testIntegrationSchema>,
) {
  await BusinessModuleService.requireAccess(
    organizationId,
    userId,
    "integrations",
    "manage",
  );
  const connection = await CommunicationsRepository.getIntegration(
    organizationId,
    input.connectionId,
  );
  if (!connection) throw new Error("Integration connection not found.");
  try {
    const result = await testIntegrationConnection(connection);
    await CommunicationsRepository.recordIntegrationCheck(
      organizationId,
      connection.id,
      { status: "connected", detail: result.detail },
    );
    await BusinessAuditRepository.record({
      organizationId,
      actorUserId: userId,
      action: "integration.test.succeeded",
      targetType: "integration",
      targetId: connection.id,
      metadata: { providerKey: connection.providerKey },
    });
    return result;
  } catch (error) {
    // Keep what the provider actually said. Reported as a coded error so the
    // detail survives the wire: "api.firecrawl.dev responded 401 — the
    // credential was rejected" is actionable, and the generic internal-error
    // copy it used to become is not.
    const detail = error instanceof Error ? error.message : "The check failed.";
    await CommunicationsRepository.recordIntegrationCheck(
      organizationId,
      connection.id,
      { status: "error", detail },
    );
    await BusinessAuditRepository.record({
      organizationId,
      actorUserId: userId,
      action: "integration.test.failed",
      targetType: "integration",
      targetId: connection.id,
      metadata: { providerKey: connection.providerKey },
    });
    throw new AppError("INTEGRATION_CHECK_FAILED", detail);
  }
}

async function runIntegrationAction(
  organizationId: string,
  userId: string,
  input: z.infer<typeof runIntegrationActionSchema>,
) {
  await BusinessModuleService.requireAccess(
    organizationId,
    userId,
    "integrations",
    "manage",
  );
  const connection = await CommunicationsRepository.getIntegration(
    organizationId,
    input.connectionId,
  );
  if (!connection || connection.status !== "connected")
    throw new Error("Connect and test this provider before running actions.");
  const result =
    input.action === "apify_run_actor"
      ? await runApifyActor(connection, input)
      : await scrapeWithFirecrawl(connection, input);
  const resultPreview = JSON.stringify(result).slice(0, 50_000);
  await BusinessAuditRepository.record({
    organizationId,
    actorUserId: userId,
    action: `integration.${input.action}`,
    targetType: "integration_connection",
    targetId: connection.id,
    metadata:
      input.action === "apify_run_actor"
        ? { actorId: input.actorId }
        : { url: input.url },
  });
  return { action: input.action, resultPreview };
}

/**
 * Handle one group's messages and statuses against the connection it was
 * routed to. Split out so Meta (many groups, each resolved by identifier) and
 * Twilio (one connection, resolved before the signature can be checked) share
 * the ingestion path without sharing their routing.
 */
async function ingestWhatsappGroup(
  connection: NonNullable<
    Awaited<
      ReturnType<typeof CommunicationsRepository.getWhatsappConnectionById>
    >
  >,
  parsed: {
    messages: InboundWhatsappMessage[];
    statuses: WhatsappDeliveryUpdate[];
  },
) {
  for (const message of parsed.messages) {
    const ingestion = await CommunicationsRepository.ingestWhatsappMessage(
      connection,
      message,
    );
    if (!ingestion.duplicate && ingestion.conversationId) {
      const conversationId = ingestion.conversationId;
      void import("@/server/features/notifications/services/PushNotificationService")
        .then(({ PushNotificationService }) =>
          PushNotificationService.notifyWhatsappInbound({
            organizationId: connection.organizationId,
            conversationId,
            externalMessageId: message.externalMessageId,
          }),
        )
        .catch((error: unknown) => {
          console.warn("Could not send inbound-message push notifications", {
            error: error instanceof Error ? error.name : "UnknownError",
          });
        });
      const { VoiceStaffAlertService } =
        await import("@/server/features/voice-calls/services/VoiceStaffAlertService");
      if (
        await VoiceStaffAlertService.staffInbound(
          connection.organizationId,
          ingestion.conversationId,
          message.sender,
        )
      )
        continue;
      const replyState =
        await WhatsappAssistantRepository.getConversationReplyState(
          connection.organizationId,
          ingestion.conversationId,
        );
      if (!replyState) continue;
      if (replyState.replyMode !== "auto") {
        if (replyState.status === "pending")
          await WhatsappHandoffService.followUp(
            connection.organizationId,
            ingestion.conversationId,
          );
        continue;
      }
      const assistantSettings = await WhatsappAssistantRepository.getSettings(
        connection.organizationId,
      );
      if (
        (assistantSettings?.replyDelaySeconds ?? 3) > 8 &&
        (message.messageType === "text" || message.messageType === "image") &&
        !findAccessCodeCandidate(message.body ?? "")
      ) {
        const wakeup = await WhatsappReplyJobRepository.schedule(
          connection.organizationId,
          ingestion.conversationId,
          message.externalMessageId,
          assistantSettings.replyDelaySeconds,
          replyState.replyRevision,
        );
        if (!wakeup) continue;
        await wakeWhatsappReply(wakeup).catch((error: unknown) => {
          // The durable row survives; startup recovery or a manual run can retry it.
          console.error("Could not schedule WhatsApp reply wakeup", error);
        });
        continue;
      }
      const handled = await replyToInbound(
        connection,
        ingestion.conversationId,
        message,
        { replyRevision: replyState.replyRevision },
      );
      if (handled) continue;
      await runWhatsappAutomationFallback(
        connection,
        ingestion.conversationId,
        message.sender,
        message.body,
        {
          isNew: ingestion.isNew,
          revision: replyState.replyRevision,
          messageId: message.externalMessageId,
        },
      );
    }
  }
  for (const update of parsed.statuses) {
    await CommunicationsRepository.updateWhatsappDelivery(connection, update);
    await WhatsappHandoffOutboxRepository.updateDelivery(
      connection.organizationId,
      connection.id,
      update.externalMessageId,
      update.status,
    );
  }
  await CommunicationsRepository.markWhatsappConnectionConnected(connection.id);
}

async function processTwilioWebhook(
  connectionId: string,
  requestUrl: string,
  headers: Headers,
  rawBody: string,
) {
  const connection =
    await CommunicationsRepository.getWhatsappConnectionById(connectionId);
  if (!connection || connection.provider !== "twilio") {
    return { status: 404, body: "Connection not found" };
  }
  // Twilio signs the URL plus its parameters with the account's own token, so
  // the connection has to be resolved before the signature can be verified.
  // That is why this route keeps its connection id and Meta's does not.
  const params = Object.fromEntries(new URLSearchParams(rawBody));
  const authToken = await resolveCredential(connection, "AUTH_TOKEN");
  const valid = await verifyTwilioSignature(
    requestUrl,
    params,
    headers.get("x-twilio-signature"),
    authToken,
  );
  if (!valid) return { status: 401, body: "Invalid signature" };

  await ingestWhatsappGroup(connection, parseTwilioPayload(params));
  await CommunicationsRepository.markWhatsappConnectionConnected(connection.id);
  return { status: 200, body: "ok" };
}

/**
 * Handle a delivery from the shared platform Meta app.
 *
 * The signature is verified against the platform app secret before the body is
 * parsed, and the tenant is then resolved from the payload's own
 * phone_number_id. `urlConnectionId` is only ever compared against what the
 * payload resolved to — never used to decide where anything is written — so
 * the legacy per-connection route can be measured before it is retired.
 */
async function processMetaWebhook(
  requestBody: string,
  headers: Headers,
  urlConnectionId?: string,
) {
  const appSecret = await getRequiredEnvValue("META_APP_SECRET");
  const valid = await verifyMetaSignature(
    requestBody,
    headers.get("x-hub-signature-256"),
    appSecret,
  );
  // Verified before the body is parsed at all, so an unsigned payload never
  // reaches JSON.parse or a database lookup.
  if (!valid) return { status: 401, body: "Invalid signature" };

  let groups;
  try {
    groups = parseMetaPayload(JSON.parse(requestBody));
  } catch {
    return { status: 400, body: "Malformed payload" };
  }
  if (groups.length === 0) return { status: 200, body: "ok" };

  let handled = 0;
  for (const group of groups) {
    if (!group.phoneNumberId) {
      console.warn("whatsapp.webhook.missing_routing_metadata", {
        businessAccountId: group.businessAccountId,
      });
      continue;
    }

    const connection =
      await CommunicationsRepository.findWhatsappConnectionByPhoneNumberId(
        group.phoneNumberId,
      );
    if (!connection) {
      console.warn("whatsapp.webhook.unknown_phone_number_id", {
        phoneNumberId: group.phoneNumberId,
      });
      continue;
    }
    // A newly configured connection starts as disconnected until Meta proves
    // it can deliver. Accept that first signed delivery, then mark it connected
    // below. Only an explicit error state is inactive; otherwise the old guard
    // created an impossible loop where the first message could never connect.
    if (connection.status === "error") {
      console.warn("whatsapp.webhook.inactive_connection", {
        connectionId: connection.id,
        organizationId: connection.organizationId,
      });
      continue;
    }
    // A payload may not claim a number that belongs to a different business
    // account. Only checked when we have stored one, so a connection
    // configured before the WABA id was captured still works.
    if (
      connection.businessAccountId &&
      group.businessAccountId &&
      connection.businessAccountId !== group.businessAccountId
    ) {
      console.warn("whatsapp.webhook.business_account_mismatch", {
        connectionId: connection.id,
        organizationId: connection.organizationId,
      });
      continue;
    }
    if (urlConnectionId && urlConnectionId !== connection.id) {
      // The legacy route's id disagreed with the payload. Recorded, never
      // acted on: the resolved connection is the only authority.
      console.warn("whatsapp.webhook.url_connection_mismatch", {
        urlConnectionId,
        resolvedConnectionId: connection.id,
        organizationId: connection.organizationId,
      });
    }

    await ingestWhatsappGroup(connection, group);
    await CommunicationsRepository.markWhatsappConnectionConnected(
      connection.id,
    );
    handled += 1;
  }

  // Meta retries a non-2xx, and a payload we cannot route will never become
  // routable, so an unresolved delivery is acknowledged rather than retried
  // forever. The warnings above are the record that it happened.
  return { status: 200, body: handled > 0 ? "ok" : "ignored" };
}

/** Dispatch by provider. Meta routes by payload; Twilio by connection id. */
async function processWhatsappWebhook(
  connectionId: string,
  requestUrl: string,
  headers: Headers,
  rawBody: string,
) {
  const connection =
    await CommunicationsRepository.getWhatsappConnectionById(connectionId);
  if (!connection) return { status: 404, body: "Connection not found" };
  if (connection.provider === "twilio") {
    return processTwilioWebhook(connectionId, requestUrl, headers, rawBody);
  }
  if (connection.provider === "meta_cloud") {
    return processMetaWebhook(rawBody, headers, connectionId);
  }
  return { status: 400, body: "Provider does not support webhooks" };
}

/**
 * Meta's one-time callback subscription check.
 *
 * One shared app subscribes one callback, so the token is platform-level. A
 * per-connection token cannot work: Meta calls the endpoint once, for the app,
 * with no tenant in the request at all.
 */
async function verifyMetaWebhook(
  mode: string | null,
  token: string | null,
  challenge: string | null,
) {
  const expected = await getRequiredEnvValue("META_VERIFY_TOKEN");
  if (mode !== "subscribe" || token !== expected) return null;
  return challenge;
}

async function sendWhatsappMessage(
  organizationId: string,
  userId: string,
  input: z.infer<typeof sendWhatsappMessageSchema>,
  enforceOutreach = false,
) {
  await BusinessModuleService.requireAccess(
    organizationId,
    userId,
    "whatsapp",
    "manage",
  );
  const context = await CommunicationsRepository.getWhatsappConversationForSend(
    organizationId,
    input.conversationId,
  );
  if (!context?.conversation.externalConversationId) {
    throw new Error("WhatsApp conversation not found.");
  }
  const queued = await CommunicationsRepository.createQueuedWhatsappMessage(
    organizationId,
    context.conversation.id,
    input.body,
  );
  try {
    await requireWhatsappSendAllowed(
      organizationId,
      input.conversationId,
      true,
      { outreach: enforceOutreach, excludeOutboundMessageId: queued.id },
    );
    const result = await sendWhatsappText(
      context.connection,
      context.conversation.externalConversationId,
      input.body,
    );
    const message = await CommunicationsRepository.completeWhatsappMessage(
      organizationId,
      queued.id,
      {
        externalMessageId: result.externalMessageId,
        status: result.status,
        sentAt: new Date().toISOString(),
      },
    );
    if (!["failed", "undelivered"].includes(result.status))
      await WhatsappHandoffService.staffReplied(
        organizationId,
        context.conversation.id,
      ).catch(() => {
        // The provider already accepted the operator's reply. Preserve its receipt.
        console.error(
          "Staff reply saved; could not cancel the handoff escalation.",
        );
      });
    await auditMutation(
      organizationId,
      userId,
      "whatsapp.message.sent",
      "whatsapp_message",
      queued.id,
      { conversationId: context.conversation.id },
    );
    return message;
  } catch (error) {
    await CommunicationsRepository.completeWhatsappMessage(
      organizationId,
      queued.id,
      { status: "failed" },
    );
    throw error;
  }
}

async function createWebhookEndpoint(
  organizationId: string,
  userId: string,
  input: z.infer<typeof createWebhookEndpointSchema>,
) {
  await BusinessModuleService.requireAccess(
    organizationId,
    userId,
    "integrations",
    "admin",
  );
  validateWebhookUrl(input.url);
  const endpoint = await CommunicationsRepository.createWebhookEndpoint(
    organizationId,
    input,
  );
  await auditMutation(
    organizationId,
    userId,
    "webhook.endpoint.created",
    "webhook_endpoint",
    endpoint.id,
    { eventTypes: input.eventTypes },
  );
  return endpoint;
}

async function executeWebhookDelivery(
  organizationId: string,
  delivery: NonNullable<
    Awaited<ReturnType<typeof CommunicationsRepository.getWebhookDelivery>>
  >,
) {
  const endpoint = await CommunicationsRepository.getWebhookEndpoint(
    organizationId,
    delivery.endpointId,
  );
  if (!endpoint) throw new Error("Webhook endpoint not found.");
  const attemptCount = delivery.attemptCount + 1;
  const lastAttemptAt = new Date().toISOString();
  try {
    const result = await deliverWebhook(
      endpoint,
      delivery.eventType,
      delivery.payloadJson,
      delivery.id,
    );
    const failed = !result.ok;
    return CommunicationsRepository.updateWebhookDelivery(
      organizationId,
      delivery.id,
      {
        status: failed ? "failed" : "delivered",
        responseStatus: result.status,
        responseBody: result.responseBody,
        attemptCount,
        lastAttemptAt,
        nextAttemptAt: failed
          ? new Date(
              Date.now() + Math.min(3600, 2 ** attemptCount * 30) * 1000,
            ).toISOString()
          : null,
        errorMessage: failed ? `HTTP ${result.status}` : null,
      },
    );
  } catch (error) {
    await CommunicationsRepository.updateWebhookDelivery(
      organizationId,
      delivery.id,
      {
        status: "failed",
        attemptCount,
        lastAttemptAt,
        nextAttemptAt: new Date(
          Date.now() + Math.min(3600, 2 ** attemptCount * 30) * 1000,
        ).toISOString(),
        errorMessage:
          error instanceof Error
            ? error.message.slice(0, 500)
            : "Delivery failed",
      },
    );
    throw error;
  }
}

// Every failed delivery already records when it should next be tried; until
// now nothing read that column back, so a failure waited for a human to press
// Retry. Runs unauthenticated by design — the scheduler acts for no tenant —
// which is why it re-reads each delivery's own organizationId rather than
// taking one from a caller.
async function retryDueWebhookDeliveries(limit = 25) {
  const due = await CommunicationsRepository.listDueWebhookDeliveries(
    new Date().toISOString(),
    limit,
  );
  let delivered = 0;
  let failed = 0;
  for (const delivery of due) {
    try {
      const result = await executeWebhookDelivery(
        delivery.organizationId,
        delivery,
      );
      if (result?.status === "delivered") delivered += 1;
      else failed += 1;
    } catch {
      // executeWebhookDelivery has already written the failure and the next
      // backoff; one bad endpoint must not stop the rest of the batch.
      failed += 1;
    }
  }
  return { considered: due.length, delivered, failed };
}

async function testWebhookEndpoint(
  organizationId: string,
  userId: string,
  input: z.infer<typeof testWebhookEndpointSchema>,
) {
  await BusinessModuleService.requireAccess(
    organizationId,
    userId,
    "integrations",
    "manage",
  );
  const endpoint = await CommunicationsRepository.getWebhookEndpoint(
    organizationId,
    input.endpointId,
  );
  if (!endpoint) throw new Error("Webhook endpoint not found.");
  const delivery = await CommunicationsRepository.createWebhookDelivery(
    organizationId,
    endpoint.id,
    input.eventType,
    JSON.stringify(input.payload),
  );
  return executeWebhookDelivery(organizationId, delivery);
}

async function retryWebhookDelivery(
  organizationId: string,
  userId: string,
  input: z.infer<typeof retryWebhookDeliverySchema>,
) {
  await BusinessModuleService.requireAccess(
    organizationId,
    userId,
    "integrations",
    "manage",
  );
  const delivery = await CommunicationsRepository.getWebhookDelivery(
    organizationId,
    input.deliveryId,
  );
  if (!delivery) throw new Error("Webhook delivery not found.");
  return executeWebhookDelivery(organizationId, delivery);
}

async function emitBusinessEvent(
  organizationId: string,
  eventType: string,
  data: Record<string, unknown>,
) {
  const rows = await CommunicationsRepository.listWebhookEndpointsForEvent(
    organizationId,
    eventType,
  );
  const payloadJson = JSON.stringify({
    id: crypto.randomUUID(),
    type: eventType,
    createdAt: new Date().toISOString(),
    data,
  });
  for (const { endpoint } of rows) {
    const delivery = await CommunicationsRepository.createWebhookDelivery(
      organizationId,
      endpoint.id,
      eventType,
      payloadJson,
    );
    try {
      await executeWebhookDelivery(organizationId, delivery);
    } catch {
      // Delivery state contains the retry schedule. Customer endpoints must
      // never roll back the business mutation which produced this event.
    }
  }
}

export const CommunicationsService = {
  appendVoiceTranscript,
  createIntegration,
  deleteIntegration,
  revealIntegrationCredential,
  createVoiceAgent,
  createWhatsappConnection,
  updateWhatsappConnection,
  createWhatsappAutomation,
  createWhatsappCampaign,
  createWhatsappOrder,
  createWhatsappTemplate,
  refreshWhatsappTemplate,
  deleteWhatsappTemplate,
  createWebhookEndpoint,
  endVoiceConversation,
  deleteVoiceHistory,
  emitBusinessEvent,
  integrationsWorkspace,
  launchWhatsappCampaign,
  deleteWhatsappCampaign,
  processWhatsappWebhook,
  processMetaWebhook,
  retryWebhookDelivery,
  retryDueWebhookDeliveries,
  runIntegrationAction,
  sendWhatsappMessage,
  startVoiceConversation,
  testWebhookEndpoint,
  testIntegration,
  updateIntegration,
  transcribeVoiceAudio,
  updateWhatsappConversation,
  updateWhatsappContactProfile,
  addWhatsappContactTag,
  upsertWhatsappContactAttribute,
  createWhatsappInternalNote,
  verifyMetaWebhook,
  voiceWorkspace,
  whatsappWorkspace,
  markWhatsappConversationRead,
  whatsappOperations,
};
