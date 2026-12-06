export const whatsappActiveRequestStatuses = [
  "requested",
  "ordered",
  "available",
] as const;

export const whatsappClosedRequestStatuses = [
  "completed",
  "cancelled",
] as const;

export const whatsappCancellationReason = "Customer changed their mind";

export type WhatsappClosedRequestStatus =
  (typeof whatsappClosedRequestStatuses)[number];

export function isClosedWhatsappRequestStatus(
  status: string | undefined,
): status is WhatsappClosedRequestStatus {
  return whatsappClosedRequestStatuses.some((closed) => closed === status);
}
