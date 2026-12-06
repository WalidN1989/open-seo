import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { OrderRequestNotificationDialog } from "./OrderRequestNotificationDialog";
import { formatMoney } from "@/shared/currencies";
import { getStandardErrorMessage } from "@/client/lib/error-messages";
import type { getWhatsappOperations } from "@/serverFunctions/communications";
import { convertWhatsappOrderRequest } from "@/serverFunctions/commerce";
import { updateWhatsappOrderRequest } from "@/serverFunctions/whatsappOrderRequests";
import {
  isClosedWhatsappRequestStatus,
  whatsappActiveRequestStatuses,
  whatsappCancellationReason,
  whatsappClosedRequestStatuses,
} from "@/shared/whatsapp-order-status";

type Request = Awaited<
  ReturnType<typeof getWhatsappOperations>
>["orders"][number];
const STATUSES = [
  ...whatsappActiveRequestStatuses,
  ...whatsappClosedRequestStatuses,
];
const LABELS = {
  requested: "Pending",
  ordered: "Ordered",
  available: "Available",
  completed: "Fulfilled",
  cancelled: "Canceled",
};

export function OrderRequestsSection({
  requests,
  completed,
  onCreate,
  onOpenChat,
}: {
  requests: Request[];
  completed: boolean;
  onCreate: () => void;
  onOpenChat: (id: string) => void;
}) {
  const [search, setSearch] = useState("");
  const [notifying, setNotifying] = useState<Request | null>(null);
  const term = search.trim().toLowerCase();
  const sectionTitle = completed ? "Completed orders" : "Order requests";
  const sectionRows = requests.filter(
    (row) => isClosedWhatsappRequestStatus(row.status) === completed,
  );
  const rows = sectionRows.filter((row) =>
    [row.summary, row.customerName, row.customerPhone].some((value) =>
      value?.toLowerCase().includes(term),
    ),
  );
  return (
    <section className="rounded-xl border border-base-300 bg-base-100">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-base-300 p-4">
        <h2 className="font-semibold">
          {sectionTitle}{" "}
          <span className="badge badge-ghost badge-sm">
            {sectionRows.length}
          </span>
        </h2>
        <div className="flex flex-wrap gap-2">
          <input
            className="input input-bordered input-sm w-full sm:w-72"
            aria-label="Search order requests"
            placeholder="Search product, customer or phone…"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
          {!completed && (
            <button className="btn btn-primary btn-sm" onClick={onCreate}>
              + Order request
            </button>
          )}
        </div>
      </div>
      <div className="lg:overflow-x-auto">
        <table
          className="table table-sm block lg:table"
          role="table"
          aria-label={sectionTitle}
        >
          <thead className="hidden lg:table-header-group">
            <tr>
              {[
                "Requested",
                "Product / request",
                "Customer",
                "WhatsApp",
                "Expected arrival",
                "Status",
                "Actions",
              ].map((label) => (
                <th scope="col" key={label}>
                  {label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="block lg:table-row-group" role="rowgroup">
            {rows.map((row) => (
              <RequestRow
                key={row.id}
                row={row}
                onOpenChat={onOpenChat}
                onNotify={() => setNotifying(row)}
              />
            ))}
          </tbody>
        </table>
        {!rows.length && (
          <p className="p-6 text-center text-base-content/60">
            {sectionRows.length
              ? "No matching requests."
              : completed
                ? "No completed orders yet."
                : "No active order requests."}
          </p>
        )}
      </div>
      {notifying && (
        <OrderRequestNotificationDialog
          request={notifying}
          onClose={() => setNotifying(null)}
        />
      )}
    </section>
  );
}

function RequestRow({
  row,
  onOpenChat,
  onNotify,
}: {
  row: Request;
  onOpenChat: (id: string) => void;
  onNotify: () => void;
}) {
  const client = useQueryClient();
  const refresh = () => client.invalidateQueries({ queryKey: ["whatsapp"] });
  const update = useMutation({
    mutationFn: updateWhatsappOrderRequest,
    onSuccess: async (_, { data }) => {
      await refresh();
      if (isClosedWhatsappRequestStatus(data.status)) {
        toast.success("Request moved to Completed");
      }
    },
    onError: (error) => toast.error(getStandardErrorMessage(error)),
  });
  const convert = useMutation({
    mutationFn: () =>
      convertWhatsappOrderRequest({ data: { requestId: row.id } }),
    onSuccess: async () => {
      await refresh();
      await client.invalidateQueries({ queryKey: ["commerce", "orders"] });
      toast.success("Draft order created");
    },
    onError: (error) => toast.error(getStandardErrorMessage(error)),
  });
  const closed = isClosedWhatsappRequestStatus(row.status);
  const cancelled = row.status === "cancelled";
  const busy = update.isPending || convert.isPending;
  const locked = Boolean(row.notificationState);
  const notificationLabel =
    row.notificationState === "sent"
      ? "Notified"
      : row.notificationState === "sending"
        ? "Sending notification"
        : "Check send history";
  return (
    <tr className="order-request-row" role="row">
      <td className="order-request-wide whitespace-nowrap" role="cell">
        <span className="lg:hidden">Requested </span>
        <time dateTime={row.createdAt}>
          {new Date(row.createdAt).toLocaleDateString(undefined, {
            day: "numeric",
            month: "short",
            year: "numeric",
          })}
        </time>
      </td>
      <td className="order-request-wide lg:min-w-56 lg:max-w-80" role="cell">
        <p className="break-words font-medium">{row.summary}</p>
        <span className="text-xs text-base-content/60">
          {formatMoney(row.amountCents, row.currency)}
        </span>
      </td>
      <td role="cell">
        <span className="order-request-label">Customer</span>
        {row.customerName || row.customerPhone || "Customer not linked"}
      </td>
      <td role="cell">
        <span className="order-request-label">WhatsApp</span>
        {row.customerPhone ? (
          <a
            className="link link-primary whitespace-nowrap"
            href={`tel:${row.customerPhone}`}
          >
            {row.customerPhone}
          </a>
        ) : (
          "No number linked"
        )}
        {row.conversationId && (
          <button
            className="btn btn-ghost btn-xs mt-1 block"
            onClick={() => row.conversationId && onOpenChat(row.conversationId)}
          >
            Open chat
          </button>
        )}
      </td>
      <td role="cell">
        <span className="order-request-label">Expected arrival</span>
        <input
          type="date"
          className="input input-bordered input-sm w-full min-w-0 lg:w-36"
          aria-label={`Expected arrival for ${row.summary}`}
          value={row.expectedArrival ?? ""}
          disabled={closed || locked || busy}
          onChange={(event) =>
            update.mutate({
              data: {
                requestId: row.id,
                expectedArrival: event.target.value || null,
              },
            })
          }
        />
      </td>
      <td role="cell">
        <span className="order-request-label">Status</span>
        {closed ? (
          <div>
            <span
              className={`badge ${cancelled ? "badge-ghost" : "badge-success"}`}
            >
              {cancelled ? "Canceled" : "Fulfilled"}
            </span>
            {cancelled && (
              <p className="mt-1 text-xs">{whatsappCancellationReason}</p>
            )}
          </div>
        ) : (
          <>
            <select
              className="select select-bordered select-sm max-w-full"
              aria-label={`Status for ${row.summary}`}
              value={locked ? "notification" : row.status}
              disabled={busy || row.notificationState === "sending"}
              onChange={(event) => {
                const status = STATUSES.find(
                  (value) => value === event.target.value,
                );
                if (!status) return;
                if (
                  isClosedWhatsappRequestStatus(status) &&
                  !window.confirm(
                    status === "cancelled"
                      ? `Cancel this request and move it to Completed?\nReason: ${whatsappCancellationReason}`
                      : "Mark this request fulfilled and move it to Completed?",
                  )
                )
                  return;
                update.mutate({ data: { requestId: row.id, status } });
              }}
            >
              {locked && (
                <option value="notification" disabled>
                  {notificationLabel}
                </option>
              )}
              {STATUSES.map((status) => (
                <option
                  value={status}
                  key={status}
                  disabled={locked && !isClosedWhatsappRequestStatus(status)}
                >
                  {LABELS[status]}
                </option>
              ))}
            </select>
            {row.notifiedAt && (
              <p className="mt-1 text-xs">
                {new Date(row.notifiedAt).toLocaleString()}
              </p>
            )}
          </>
        )}
      </td>
      <td className="order-request-wide" role="cell">
        <div className="flex flex-wrap items-start gap-2 lg:flex-col">
          {!closed && (
            <button
              className="btn btn-primary btn-xs"
              disabled={
                busy ||
                locked ||
                row.status !== "available" ||
                !row.conversationId ||
                !row.customerPhone
              }
              onClick={onNotify}
            >
              Notify customer
            </button>
          )}
          {row.externalOrderId ? (
            <span className="badge badge-ghost badge-sm">Order created</span>
          ) : !closed ? (
            <button
              className="btn btn-outline btn-xs"
              disabled={busy}
              onClick={() => convert.mutate()}
            >
              Create draft order
            </button>
          ) : null}
        </div>
      </td>
    </tr>
  );
}
