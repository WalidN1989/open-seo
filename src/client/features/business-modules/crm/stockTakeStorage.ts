import { useEffect, type Dispatch, type SetStateAction } from "react";
import { useQuery } from "@tanstack/react-query";
import { getInventoryAudit } from "@/serverFunctions/commerce";
import { getErrorCode } from "@/client/lib/error-messages";
import { z } from "zod";
import type { StockTakeState } from "./stockTakeSession";

export const SAVED_SESSION = "stock-take:session";

/** What a resumed session must look like; anything else is started afresh. */
const savedSessionSchema = z.object({
  auditId: z.string().min(1),
  name: z.string(),
  lines: z.record(
    z.string(),
    z.object({
      productId: z.string(),
      name: z.string(),
      sku: z.string(),
      systemStock: z.number(),
      counted: z.number(),
      unsent: z.boolean(),
    }),
  ),
  order: z.array(z.string()),
  unknown: z.array(z.string()),
});

export function readSaved(storageKey: string): StockTakeState | null {
  try {
    const raw = localStorage.getItem(storageKey);
    if (!raw) return null;
    const parsed = savedSessionSchema.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

export function save(state: StockTakeState | null, storageKey: string) {
  try {
    if (state) localStorage.setItem(storageKey, JSON.stringify(state));
    else localStorage.removeItem(storageKey);
    return true;
  } catch {
    return false;
  }
}

export function clearSavedStockTake(branchId: string, auditId: string) {
  const keys = [`${SAVED_SESSION}:${branchId}`];
  if (branchId.startsWith("default:")) keys.push(SAVED_SESSION);
  for (const key of keys) {
    if (readSaved(key)?.auditId === auditId) save(null, key);
  }
}

export function useValidateSavedStockTake(
  auditId: string | undefined,
  online: boolean,
  setSession: Dispatch<SetStateAction<StockTakeState | null>>,
) {
  const storedAudit = useQuery({
    queryKey: ["commerce", "inventory", "audit", auditId],
    queryFn: () => {
      if (!auditId) return null;
      return getInventoryAudit({ data: { auditId } });
    },
    enabled: Boolean(auditId) && online,
    retry: false,
  });

  useEffect(() => {
    if (getErrorCode(storedAudit.error) !== "NOT_FOUND") return;
    setSession((current) => (current?.auditId === auditId ? null : current));
  }, [auditId, setSession, storedAudit.error]);
}
