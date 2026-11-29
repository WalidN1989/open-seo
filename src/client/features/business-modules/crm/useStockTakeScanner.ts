import { useRef, useState, type Dispatch, type SetStateAction } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { listCountableProducts } from "@/serverFunctions/commerce";
import { matchProduct, scan, type StockTakeState } from "./stockTakeSession";

export function useStockTakeScanner(
  branchId: string,
  setSession: Dispatch<SetStateAction<StockTakeState | null>>,
) {
  const queryClient = useQueryClient();
  const queue = useRef(Promise.resolve());
  const [queuedScans, setQueuedScans] = useState(0);
  const queryKey = ["commerce", "countable-products", branchId] as const;
  const catalogue = useQuery({
    queryKey,
    queryFn: () => listCountableProducts({ data: { branchId } }),
    staleTime: 10 * 60_000,
    gcTime: 60 * 60_000,
    refetchOnMount: "always",
    refetchOnWindowFocus: "always",
  });

  function enqueueScan(auditId: string, code: string) {
    if (!code.trim()) return;
    setQueuedScans((current) => current + 1);
    queue.current = queue.current
      .then(async () => {
        let products =
          queryClient.getQueryData<typeof catalogue.data>(queryKey) ?? [];
        // A cache miss can be a barcode or ISBN just saved in another tab.
        if (
          navigator.onLine &&
          (queryClient.getQueryState(queryKey)?.isInvalidated ||
            !matchProduct(products, code))
        ) {
          const latest = await catalogue.refetch({ cancelRefetch: false });
          if (latest.isError) {
            toast.error("Could not refresh products. Scan again to retry.");
            return;
          }
          products = latest.data ?? products;
        }
        if (!matchProduct(products, code)) {
          toast.error(
            `No product matches ${code.trim()}. Check its barcode or ISBN in Products, then scan again.`,
          );
        }
        setSession((current) =>
          current?.auditId === auditId
            ? scan(current, products, code).state
            : current,
        );
      })
      .catch(() => {
        toast.error("Could not process the scan. Scan again to retry.");
      })
      .finally(() => {
        setQueuedScans((current) => current - 1);
      });
  }

  return { enqueueScan, scanning: queuedScans > 0 };
}
