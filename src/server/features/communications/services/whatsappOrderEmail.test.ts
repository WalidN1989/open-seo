import { afterEach, describe, expect, it, vi } from "vitest";
import { emailWhatsappOrderRequest } from "./whatsappOrderEmail";

const { send } = vi.hoisted(() => ({ send: vi.fn() }));
vi.mock("@/server/email/transactional", () => ({
  sendClientActionEmail: send,
}));

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  send.mockReset();
});

function configure() {
  vi.stubEnv("BETTER_AUTH_URL", "https://app.example.com");
  vi.stubEnv(
    "WHATSAPP_ORDER_ALERT",
    JSON.stringify({
      organizationId: "designated-org",
      recipient: "orders@example.com",
      project: "designated-project",
    }),
  );
}

describe("WhatsApp order staff email", () => {
  it("sends a private reference and a workspace link for the configured organization", async () => {
    configure();
    send.mockResolvedValue("sent");
    await emailWhatsappOrderRequest("designated-org", "request-123");
    expect(send).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        email: "orders@example.com",
        actionUrl:
          "https://app.example.com/p/designated-project/modules/whatsapp",
        body: [
          "A new order request was saved. It is not a confirmed order yet.",
          "Open WhatsApp and select Orders to review the request before confirming it.",
          "Request reference: request-123",
        ],
      }),
    );
  });

  it("defaults to off and never sends for a different organization", async () => {
    vi.stubEnv("WHATSAPP_ORDER_ALERT", "");
    await emailWhatsappOrderRequest("designated-org", "request-123");
    configure();
    await emailWhatsappOrderRequest("other-org", "request-456");
    expect(send).not.toHaveBeenCalled();
  });

  it("does not propagate a provider failure to the order workflow", async () => {
    configure();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    send.mockRejectedValue(new Error("provider unavailable"));
    await expect(
      emailWhatsappOrderRequest("designated-org", "request-123"),
    ).resolves.toBeUndefined();
    expect(warn).toHaveBeenCalledWith("Could not send WhatsApp order email", {
      requestId: "request-123",
    });
  });
});
