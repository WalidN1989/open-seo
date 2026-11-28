import {
  WOO_CATALOGUE_CONNECTION_ENV,
  WOO_CATALOGUE_SYNC_PATH,
} from "../src/shared/wooCatalogue";

export function startWooCatalogueSync() {
  if (!process.env[WOO_CATALOGUE_CONNECTION_ENV]?.trim()) return;
  const secret = process.env.INTERNAL_CRON_SECRET;
  if (!secret)
    throw new Error("WooCommerce catalogue sync requires INTERNAL_CRON_SECRET");
  const base =
    process.env.INTERNAL_CRON_URL ??
    `http://127.0.0.1:${process.env.PORT ?? "3001"}`;
  async function tick() {
    let delay = 15 * 60_000;
    try {
      const response = await fetch(new URL(WOO_CATALOGUE_SYNC_PATH, base), {
        method: "POST",
        headers: { "x-internal-cron-secret": secret! },
        signal: AbortSignal.timeout(240_000),
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const { status } = z
        .object({ status: z.string() })
        .parse(await response.json());
      if (status === "queued") delay = 15_000;
    } catch (error) {
      console.error("[woocommerce-catalogue] Sync check failed", error);
    }
    setTimeout(() => void tick(), delay);
  }
  void tick();
}
import { z } from "zod";
