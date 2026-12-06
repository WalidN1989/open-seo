import { z } from "zod";
import { sendClientActionEmail } from "@/server/email/transactional";
import { getOptionalEnvValue } from "@/server/lib/runtime-env";

const alertConfig = z.object({
  organizationId: z.string().min(1),
  recipient: z.email(),
  project: z.string().regex(/^[a-zA-Z0-9_-]+$/),
});

/** Runs only for a newly persisted request; conversion to a CRM draft is not a second alert. */
export async function emailWhatsappOrderRequest(
  organizationId: string,
  requestId: string,
) {
  try {
    const rawConfig = await getOptionalEnvValue("WHATSAPP_ORDER_ALERT");
    if (!rawConfig) return;
    const {
      organizationId: configuredOrg,
      recipient,
      project,
    } = alertConfig.parse(JSON.parse(rawConfig));
    if (organizationId !== configuredOrg) return;

    const baseUrl = await getOptionalEnvValue("BETTER_AUTH_URL");
    if (!baseUrl) throw new Error("Missing application URL");
    const actionUrl = new URL(`/p/${project}/modules/whatsapp`, baseUrl).href;
    const result = await sendClientActionEmail({
      email: recipient,
      subject: "New WhatsApp order request",
      heading: "A WhatsApp order needs review",
      body: [
        "A new order request was saved. It is not a confirmed order yet.",
        "Open WhatsApp and select Orders to review the request before confirming it.",
        `Request reference: ${requestId}`,
      ],
      actionUrl,
      buttonLabel: "Open WhatsApp",
      footer: "Digital Urgency · WhatsApp",
    });
    if (result !== "sent") {
      console.warn("WhatsApp order email was not accepted", { requestId });
    }
  } catch {
    // Missing configuration or a provider failure never rolls back the order.
    console.warn("Could not send WhatsApp order email", { requestId });
  }
}
