import { inArray, and, eq, or } from "drizzle-orm";
import { db } from "@/db";
import { integrationPerformance } from "@/server/features/performance/repositories/operations";
import { CATALOGUE_PROVIDER_KEYS } from "../providers/catalogueProviders";
import { integrationConnections } from "@/db/schema";
import { WOO_CATALOGUE_INTERVAL_MINUTES } from "@/shared/wooCatalogue";

async function getConnection(organizationId: string, connectionId: string) {
  const [row] = await db
    .select()
    .from(integrationConnections)
    .where(
      and(
        eq(integrationConnections.id, connectionId),
        eq(integrationConnections.organizationId, organizationId),
      ),
    )
    .limit(1);
  return row ?? null;
}

async function recordHealth(
  organizationId: string,
  connectionId: string,
  input: { status: "connected" | "error"; healthDetail: string },
) {
  const now = new Date().toISOString();
  const [row] = await db
    .update(integrationConnections)
    .set({
      status: input.status,
      healthDetail: input.healthDetail,
      lastCheckedAt: now,
      updatedAt: now,
    })
    .where(
      and(
        eq(integrationConnections.id, connectionId),
        eq(integrationConnections.organizationId, organizationId),
      ),
    )
    .returning();
  return row ?? null;
}

async function setSyncState(
  organizationId: string,
  connectionId: string,
  input: {
    syncStatus: "idle" | "queued" | "running" | "error";
    syncError: string | null;
    syncedCount?: number;
    lastSyncedAt?: string;
    syncCursor?: number;
    fullResync?: boolean;
  },
  expected?: Pick<
    typeof integrationConnections.$inferSelect,
    "updatedAt" | "syncStatus"
  >,
) {
  const [row] = await db
    .update(integrationConnections)
    .set({ ...input, updatedAt: new Date().toISOString() })
    .where(
      and(
        eq(integrationConnections.id, connectionId),
        eq(integrationConnections.organizationId, organizationId),
        expected
          ? eq(integrationConnections.updatedAt, expected.updatedAt)
          : undefined,
        expected
          ? eq(integrationConnections.syncStatus, expected.syncStatus)
          : undefined,
      ),
    )
    .returning();
  return row ?? null;
}

async function setSchedule(
  organizationId: string,
  connectionId: string,
  input: { autoSync: boolean; syncIntervalMinutes: number },
) {
  const [row] = await db
    .update(integrationConnections)
    .set({ ...input, updatedAt: new Date().toISOString() })
    .where(
      and(
        eq(integrationConnections.id, connectionId),
        eq(integrationConnections.organizationId, organizationId),
      ),
    )
    .returning();
  return row ?? null;
}

/**
 * Connections the scheduler should sync: anything explicitly queued, plus any
 * auto-sync connection whose interval has elapsed.
 *
 * Deliberately not organization-scoped — the scheduler acts for no tenant, and
 * every other read in this file is scoped.
 */
/**
 * A sync still "running" after this long is taken to have died. Runs are
 * bounded to a handful of pages and finish in seconds, so minutes of silence
 * means the process went away — a deploy, a restart, a worker timeout.
 */
const STALE_RUN_MS = 4 * 60_000;

async function getScheduledWooCatalogue(connectionId: string) {
  const [row] = await db
    .select()
    .from(integrationConnections)
    .where(
      and(
        eq(integrationConnections.id, connectionId),
        eq(integrationConnections.providerKey, "woocommerce"),
        eq(integrationConnections.status, "connected"),
      ),
    )
    .limit(1);
  return row ?? null;
}

async function claimWooCatalogue(
  connection: typeof integrationConnections.$inferSelect,
) {
  if (connection.syncStatus === "running" && !isSyncDue(connection, Date.now()))
    return null;
  return setSyncState(
    connection.organizationId,
    connection.id,
    {
      syncStatus: "running",
      syncError: null,
    },
    connection,
  );
}

function saveWooCatalogueState(
  organizationId: string,
  connectionId: string,
  input: Parameters<typeof setSyncState>[2],
  updatedAt: string,
) {
  return setSyncState(organizationId, connectionId, input, {
    updatedAt,
    syncStatus: "running",
  });
}

/**
 * Whether the scheduler should pick this connection up. Pure so the rules —
 * especially reclaiming a dead run — can be tested without a database.
 */
export function isSyncDue(
  row: {
    syncStatus: string;
    autoSync: boolean;
    lastSyncedAt: string | null;
    syncIntervalMinutes: number;
    updatedAt: string;
    providerKey?: string;
  },
  now: number,
): boolean {
  if (row.syncStatus === "queued") return true;
  // A run that died mid-flight leaves "running" behind and nothing else ever
  // clears it. Reclaim it once it is plainly not running any more, or the
  // catalogue silently stops syncing for good. Anything fresher is left alone:
  // two schedulers on one catalogue would fight over the cursor.
  if (row.syncStatus === "running") {
    return now - new Date(row.updatedAt).getTime() >= STALE_RUN_MS;
  }
  if (!row.autoSync) return false;
  const interval =
    row.providerKey === "woocommerce"
      ? WOO_CATALOGUE_INTERVAL_MINUTES
      : row.syncIntervalMinutes;
  if (!row.lastSyncedAt) return true;
  return now - new Date(row.lastSyncedAt).getTime() >= interval * 60_000;
}

async function listDueSyncs(limit: number) {
  const now = Date.now();
  const rows = await db
    .select()
    .from(integrationConnections)
    .where(
      and(
        // Every provider that has a catalogue adapter, not one hardcoded name.
        inArray(integrationConnections.providerKey, CATALOGUE_PROVIDER_KEYS),
        eq(integrationConnections.status, "connected"),
        or(
          eq(integrationConnections.syncStatus, "queued"),
          eq(integrationConnections.syncStatus, "running"),
          eq(integrationConnections.autoSync, true),
        ),
      ),
    )
    .limit(limit * 4);

  return rows.filter((row) => isSyncDue(row, now)).slice(0, limit);
}

export const IntegrationSyncRepository = {
  getPerformance: integrationPerformance,
  getConnection,
  recordHealth,
  setSyncState,
  setSchedule,
  listDueSyncs,
  getScheduledWooCatalogue,
  claimWooCatalogue,
  saveWooCatalogueState,
};
