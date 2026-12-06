import { useQuery } from "@tanstack/react-query";
import { getPendingWhatsappHandoffs } from "@/serverFunctions/whatsappHandoff";

export function usePendingHandoffs() {
  return useQuery({
    queryKey: ["whatsapp", "handoffs"],
    queryFn: () => getPendingWhatsappHandoffs(),
  });
}
export function HandoffStatus({
  rows,
  conversationId,
}: {
  rows: Awaited<ReturnType<typeof getPendingWhatsappHandoffs>>;
  conversationId: string;
}) {
  const alerts = rows.filter(
    (row) => row.handoff.conversationId === conversationId,
  );
  if (!alerts.length) return null;
  const first = alerts[0];
  return (
    <details
      key={conversationId}
      className="wa-handoff border-b border-warning/40 bg-warning/10 p-2 text-xs"
    >
      <summary className="cursor-pointer font-medium">
        Waiting for a person
        {alerts.some(
          (row) =>
            !row.status || row.status === "failed" || row.status === "unknown",
        ) && (
          <span className="ml-2 text-base-content/70">· Check staff alert</span>
        )}
      </summary>
      <div className="mt-2 break-words">
        <p>{first.handoff.reason}</p>
        <p>{first.handoff.summary}</p>
        {alerts.map((row, i) => (
          <p key={i}>
            {row.contactName ?? "Staff WhatsApp alert"}:{" "}
            {row.status === "sent"
              ? "Alert accepted by provider"
              : row.status === "pending"
                ? row.alertId?.includes(":followup:") && row.attempts === 0
                  ? `Escalation scheduled for ${row.dueAt ? new Date(row.dueAt).toLocaleString() : "follow-up"}`
                  : "Alert queued"
                : row.status === "processing" || row.status === "sending"
                  ? "Alert sending"
                  : row.status === "unknown"
                    ? "Alert delivery uncertain"
                    : row.status === "cancelled"
                      ? "Alert cancelled"
                      : "Alert failed"}
            {row.attempts ? ` · attempt ${row.attempts}/3` : ""}
            {row.error ? ` · ${row.error}` : ""}
            {!row.status ? " · No handoff contact configured" : ""}
          </p>
        ))}
        <p>
          A staff reply is still required. Provider acceptance does not confirm
          follow-up. The bot stays silent until handed back.
        </p>
      </div>
    </details>
  );
}
