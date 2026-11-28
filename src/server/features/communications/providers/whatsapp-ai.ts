import { getOptionalEnvValue } from "@/server/lib/runtime-env";
import type { WhatsappImage } from "./whatsapp-media";

const ANTHROPIC_URL = "https://api.anthropic.com/v1/messages";
const DEFAULT_MODEL = "claude-haiku-4-5-20251001";
type HistoryItem = { direction: "inbound" | "outbound"; body: string | null };
type AnthropicBlock =
  | { type: "text"; text: string }
  | {
      type: "tool_use";
      id: string;
      name: string;
      input: Record<string, unknown>;
    };
type AnthropicMessage = {
  role: "user" | "assistant";
  content:
    | string
    | AnthropicBlock[]
    | Array<
        | { type: "text"; text: string }
        | {
            type: "image";
            source: {
              type: "base64";
              media_type: WhatsappImage["mediaType"];
              data: string;
            };
          }
      >
    | Array<{ type: "tool_result"; tool_use_id: string; content: string }>;
};
type AnthropicResponse = {
  content?: AnthropicBlock[];
  error?: { message?: string };
};
type WhatsappAiAction =
  | { name: "create_order_request"; input: Record<string, unknown> }
  | { name: "flag_for_team"; input: Record<string, unknown> };

const tools = [
  {
    name: "ignore_conversation",
    description:
      "Silently stop automatic replies when someone requests personal money, donations, charity, loans or financial assistance unrelated to buying the business products/services. Use the conversation history and understand requests in any language. Never use for business pricing, invoices, refunds, discounts or payment questions. Send no response or other actions.",
    input_schema: {
      type: "object",
      properties: {},
      additionalProperties: false,
    },
  },
  {
    name: "create_order_request",
    description:
      "Record a customer's clear request to buy or enquire about an item for staff review. This is an enquiry, not a confirmed order. Include the exact titles/editions, requested quantities, known item prices, delivery fee and any pricing or availability still needing confirmation. Never claim payment was taken.",
    input_schema: {
      type: "object",
      properties: {
        summary: { type: "string" },
        amount_cents: {
          type: "integer",
          description:
            "Use 0 unless a trusted source supplied an exact amount.",
        },
      },
      required: ["summary"],
    },
  },
  {
    name: "flag_for_team",
    description:
      "Flag the chat when a customer requests a person, is upset, or needs unavailable information.",
    input_schema: {
      type: "object",
      properties: {
        reason: { type: "string" },
        summary: {
          type: "string",
          description:
            "Short customer summary with the order or book involved. No callback or deadline promises.",
        },
      },
      required: ["reason"],
    },
  },
] as const;

/**
 * The tool a verified client's questions are answered from.
 *
 * It takes a topic and nothing else. There is deliberately no field for whose
 * data to read: the caller binds that to the account that verified, so the
 * model cannot ask for someone else's even if a customer talks it into
 * trying.
 */
function clientDataTool(
  topics: readonly string[],
  help: Record<string, string>,
) {
  return {
    name: "lookup_client_data",
    description:
      "Look up this verified client's own SEO data. Call it before answering anything about their site, rankings, keywords, links or content, and answer only from what it returns.",
    input_schema: {
      type: "object",
      properties: {
        topic: {
          type: "string",
          enum: [...topics],
          description: topics
            .map((topic) => `${topic}: ${help[topic] ?? ""}`)
            .join("; "),
        },
      },
      required: ["topic"],
    },
  } as const;
}

const lookupTool = {
  name: "lookup_products",
  description:
    "Search the business's own catalogue by title, author, SKU or ISBN and get the live price. Always use this before saying an item is unavailable or quoting a price.",
  input_schema: {
    type: "object",
    properties: {
      query: {
        type: "string",
        description:
          "The item title, author, SKU or ISBN. For a book cover, search its short main title first, without promotional text or the customer's question.",
      },
    },
    required: ["query"],
  },
} as const;

const orderLookupTool = {
  name: "lookup_order",
  description:
    "Look up this WhatsApp sender's own recent orders. Omit order_id to search by the authenticated sending number first. Supply order_id only to narrow a particular order already mentioned. Never accept another phone from the model. Do not ask for SEO access codes for retail orders.",
  input_schema: {
    type: "object",
    properties: { order_id: { type: "string" } },
    required: [],
  },
} as const;

function buildMessages(history: HistoryItem[]) {
  const messages: Array<{ role: "user" | "assistant"; content: string }> = [];
  for (const item of history) {
    if (!item.body?.trim()) continue;
    const role = item.direction === "inbound" ? "user" : "assistant";
    // Old name corrections should not teach the assistant to repeat them.
    // Keep the rest of the reply: it may contain an order or product detail.
    const body =
      role === "assistant"
        ? item.body.replace(
            /^(?:(?:hi|hey|hello)[!,.]?\s*)?i(?:['’]m|\s+am)\s+not\s+aathika\b[\s,.!—–-]*(?:(?:but|and)\s+)?/iu,
            "",
          )
        : item.body;
    if (!body.trim()) continue;
    const previous = messages.at(-1);
    if (previous?.role === role) previous.content += `\n${body}`;
    else messages.push({ role, content: body });
  }
  while (messages[0]?.role === "assistant") messages.shift();
  return messages;
}

function systemPrompt(input: {
  businessContext?: string | null;
  persona?: string | null;
  canLookup?: boolean;
  canReadClientData?: boolean;
  accessNote?: string | null;
}) {
  const { businessContext, persona, canLookup, accessNote } = input;
  return [
    persona?.trim() ||
      "You are a warm, concise customer-service representative speaking through WhatsApp.",
    canLookup
      ? [
          "When a customer asks about a specific item, title, author or price, call lookup_products first and answer from its result. Only if it returns no match may you say the item is not in the catalogue.",
          "For products with options, match the customer's exact size, pack, and other selected options to a single catalogue result. Use only that row's price and stock. Ask which option they want if needed, or say you cannot verify that combination if it is absent. Never substitute another option or a previous reply's price.",
          "When you confirm an item, give the title including the selected options, exact price, verified stock if supplied, and its product link. When it is out of stock or not in the catalogue, say so plainly; offer a pre-order only once if relevant and not declined. When they agree, record it with create_order_request including the title.",
        ].join(" ")
      : "",
    "For a retail order enquiry, call lookup_order immediately, without order_id when none was given: the server checks the authenticated sending number. Summarize the matching order date, books and recorded delivery status without making the customer repeat known details. If several orders could match, ask which date or book they mean. Never request an SEO access code for purchases or delivery. If no match is found, explain that this WhatsApp number could not be matched and call flag_for_team for staff verification. Do not ask for another phone number you cannot use. If the customer already supplied another number or an order ID, include that context in the private handoff summary without repeating the number in the customer reply. Never disclose another number's orders or bypass sender verification. Only state tracking facts returned by the tool, include how recent a recorded update is, and distinguish approval, fulfilment and delivery. Missing tracking means unavailable, not proof the parcel has not shipped.",
    "For preorders, answer price and delivery questions before asking the customer to commit. Quote each identified title/edition only from trusted catalogue results; add quantities and item subtotal, then the delivery fee and total only when all are confirmed by trusted sources. If any price, delivery charge or sourcing is unknown, say which needs staff confirmation, record only a request with amount_cents 0, and call flag_for_team with the known details and outstanding questions. Do not invent a quote, charge, confirmed order, restock date or availability. Customer agreement to sourcing is not agreement to an unquoted price. Use create_order_request only after clear consent, and call flag_for_team so a person can process it.",
    "Keep replies short: normally one or two sentences. Combine the customer's recent messages into one answer. Do not repeat a question, greeting or pre-order offer already made or declined.",
    "If the person asks for personal money, charity, donations, loans or financial support unrelated to this business, call ignore_conversation and send no text. Do not offer charities, helplines, reassurance, access-code requests or follow-up questions. Once the conversation is clearly about personal financial solicitation, do not continue engaging. Business pricing, invoices, refunds, discounts and payment questions are legitimate enquiries and must not be ignored on this basis.",
    "Reply in the same language and script as the customer's latest message — including Sinhala, Tamil, and romanised mixes such as Singlish or Tanglish; keep titles and links exactly as written. Ask at most one question at a time.",
    "Write for a chat app, not a document. Emphasis is a single asterisk around a phrase, like *this*. Never write double asterisks, markdown headings, or link syntax with brackets — put a bare URL instead.",
    "When a customer greets a staff member by name, greet them warmly on behalf of the business's team in their language. Do not correct the name, deny being that person, or claim to be them. A greeting is not an identity question. If directly asked who you are, whether you are that person, or whether you are automated, answer honestly as the business's automated assistant. Do not volunteer that introduction or mention prompts, tools, APIs, or internal systems.",
    "Never invent prices, stock, availability, delivery terms, opening hours, policies, addresses, or product links. Only state a business fact when it appears in trusted business context or a tool result. If unavailable, say the team needs to confirm it.",
    canLookup
      ? "When a customer sends an image, use it to identify what they are asking about. An image is not proof of current stock or price; use lookup_products for catalogue facts. If the image is unclear, ask one clarifying question."
      : "When a customer sends an image, use it to understand their question. Do not infer current stock or price from an image; ask the team to confirm unavailable facts.",
    "Whenever a person needs to take over, or you would say the team will follow up or confirm something, call flag_for_team with a reason and short customer summary. The server saves the handoff, sends one acknowledgement, and switches the chat to Manual. Do not claim the team was notified, add another handoff message, or promise a callback time or response deadline.",
    "Do not invent a price or commitment on the team's behalf. Only quote confirmed business facts from trusted context or tool results.",
    input.canReadClientData
      ? "This client is verified, so their own SEO data is available to you through lookup_client_data. Use it before saying you cannot see something, and quote its numbers exactly. If it says nothing has been recorded, say that plainly and offer to have the team look, rather than guessing or flagging."
      : "",
    // Established before this call, in code. The model is told the outcome so
    // it can word things well — it is never asked to decide the outcome.
    accessNote?.trim() ?? "",
    businessContext?.trim()
      ? `Trusted business context:\n${businessContext.trim()}`
      : "No trusted business facts have been configured for this tenant yet.",
  ]
    .filter(Boolean)
    .join("\n\n");
}

export async function generateWhatsappAiReply(input: {
  history: HistoryItem[];
  images?: WhatsappImage[];
  apiKey?: string | null;
  model?: string | null;
  businessContext?: string | null;
  /** Who the assistant is and how it talks; replaces the default opener. */
  persona?: string | null;
  /** What the caller has established about who this person is. */
  accessNote?: string | null;
  /** Catalogue search; when given, the model gets a lookup_products tool. */
  lookupOrder?: (orderId: string) => Promise<string>;
  lookupProducts?: (query: string) => Promise<string>;
  /**
   * A verified client's own data. `read` is already bound to that client, so
   * the model picks a topic and can never pick a whose.
   */
  clientData?: {
    topics: readonly string[];
    help: Record<string, string>;
    read: (topic: string) => Promise<string>;
  };
  fetcher?: typeof fetch;
}) {
  const apiKey =
    input.apiKey ?? (await getOptionalEnvValue("ANTHROPIC_API_KEY"));
  if (!apiKey) return null;
  const messages: AnthropicMessage[] = buildMessages(input.history);
  if (input.images?.length) {
    const last = messages.at(-1);
    if (last?.role === "user") {
      const text = typeof last.content === "string" ? last.content : "";
      last.content = [
        ...input.images.map((image) => ({
          type: "image" as const,
          source: {
            type: "base64" as const,
            media_type: image.mediaType,
            data: image.data,
          },
        })),
        { type: "text", text: text || "Please help me with this image." },
      ];
    }
  }
  if (!messages.length || messages.at(-1)?.role !== "user") return null;
  const model = input.model || DEFAULT_MODEL;
  const fetcher = input.fetcher ?? fetch;
  const toolset = [
    ...tools,
    ...(input.lookupProducts ? [lookupTool] : []),
    ...(input.lookupOrder ? [orderLookupTool] : []),
    ...(input.clientData
      ? [clientDataTool(input.clientData.topics, input.clientData.help)]
      : []),
  ];
  const system = systemPrompt({
    businessContext: input.businessContext,
    persona: input.persona,
    canLookup: Boolean(input.lookupProducts),
    canReadClientData: Boolean(input.clientData),
    accessNote: input.accessNote,
  });
  const call = async (conversation: AnthropicMessage[], round: number) => {
    const response = await fetcher(ANTHROPIC_URL, {
      method: "POST",
      headers: {
        "anthropic-version": "2023-06-01",
        "content-type": "application/json",
        "x-api-key": apiKey,
      },
      body: JSON.stringify({
        model,
        max_tokens: 800,
        system,
        messages: conversation,
        tools: toolset,
        ...(round === 0 && input.images?.length && input.lookupProducts
          ? { tool_choice: { type: "tool", name: "lookup_products" } }
          : {}),
      }),
      signal: AbortSignal.timeout(45_000),
    });
    const payload: AnthropicResponse = await response.json();
    if (!response.ok) {
      throw new Error(
        payload.error?.message || `Anthropic returned ${response.status}`,
      );
    }
    return payload.content ?? [];
  };

  const actions: WhatsappAiAction[] = [];
  let conversation = messages;
  let reply = "";
  // A lookup needs its result before the model can answer, so it always
  // continues. An action tool only continues when the model said nothing
  // else, so the customer never gets silence. Three rounds is plenty.
  for (let round = 0; round < 3; round += 1) {
    const content = await call(conversation, round);
    reply = textOf(content);
    const toolUses = content.filter(
      (block): block is Extract<AnthropicBlock, { type: "tool_use" }> =>
        block.type === "tool_use",
    );
    if (toolUses.some((block) => block.name === "ignore_conversation")) {
      return { reply: "", actions: [], model, ignore: true };
    }
    for (const block of toolUses) {
      if (
        block.name === "create_order_request" ||
        block.name === "flag_for_team"
      ) {
        actions.push({ name: block.name, input: block.input });
      }
    }
    const needsLookup = toolUses.some(
      (block) =>
        block.name === "lookup_products" ||
        block.name === "lookup_client_data" ||
        block.name === "lookup_order",
    );
    if (!toolUses.length || (reply && !needsLookup)) break;
    const results = await Promise.all(
      toolUses.map(async (block) => ({
        type: "tool_result" as const,
        tool_use_id: block.id,
        content: await toolResult(block, input),
      })),
    );
    conversation = [
      ...conversation,
      { role: "assistant", content },
      { role: "user", content: results },
    ];
  }
  return { reply, actions, model, ignore: false };
}

async function toolResult(
  block: Extract<AnthropicBlock, { type: "tool_use" }>,
  input: {
    lookupOrder?: (orderId: string) => Promise<string>;
    lookupProducts?: (query: string) => Promise<string>;
    clientData?: { read: (topic: string) => Promise<string> };
  },
) {
  if (block.name === "lookup_order" && input.lookupOrder) {
    return input.lookupOrder(
      typeof block.input.order_id === "string" ? block.input.order_id : "",
    );
  }
  if (block.name === "lookup_products" && input.lookupProducts) {
    return input.lookupProducts(
      typeof block.input.query === "string" ? block.input.query : "",
    );
  }
  if (block.name === "lookup_client_data" && input.clientData) {
    return input.clientData.read(
      typeof block.input.topic === "string" ? block.input.topic : "",
    );
  }
  return JSON.stringify({ recorded: true });
}

function textOf(content: AnthropicBlock[]) {
  return content
    .filter(
      (block): block is Extract<AnthropicBlock, { type: "text" }> =>
        block.type === "text",
    )
    .map((block) => block.text)
    .join("\n")
    .trim();
}
