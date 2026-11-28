import { stripCredentials } from "@/server/lib/connection-secrets";
import { BusinessModuleService } from "@/server/features/business-modules/services/BusinessModuleService";
import { AppError } from "@/server/lib/errors";
import { WOO_CATALOGUE_INTERVAL_MINUTES } from "@/shared/wooCatalogue";
import { CommerceRepository } from "../repositories/CommerceRepository";
import {
  InventoryRepository,
  type StockMovementDraft,
} from "../repositories/InventoryRepository";
import {
  IntegrationSyncRepository,
  isSyncDue,
} from "../repositories/IntegrationSyncRepository";
import {
  catalogueProviderFor,
  type CataloguePage,
} from "../providers/catalogueProviders";

const UNSUPPORTED = "This provider does not support catalogue sync.";
const PAGE_SIZE = 50;
const WOO_PAGE_SIZE = 10;
/**
 * Pages per run. A catalogue of a few thousand products cannot be fetched,
 * upserted and stock-reconciled inside one request, so a run stops at a page
 * boundary, records where it got to and re-queues itself for the scheduler.
 */
const PAGES_PER_RUN = 5;

/**
 * Ask the provider whether the connection still works, and record the answer.
 * The UI shows when it was last checked rather than implying it is live.
 */
async function checkHealth(
  organizationId: string,
  userId: string,
  connectionId: string,
) {
  await BusinessModuleService.requireAccess(
    organizationId,
    userId,
    "integrations",
    "manage",
  );
  const connection = await requireConnection(organizationId, connectionId);

  try {
    const provider = catalogueProviderFor(connection.providerKey);
    if (!provider) throw new AppError("VALIDATION_ERROR", UNSUPPORTED);
    const health = await provider.health(connection);
    return stripCredentials(
      await IntegrationSyncRepository.recordHealth(
        organizationId,
        connectionId,
        {
          status: "connected",
          healthDetail: `${health.productCount.toLocaleString()} products found in your store`,
        },
      ),
    );
  } catch (error) {
    return stripCredentials(
      await IntegrationSyncRepository.recordHealth(
        organizationId,
        connectionId,
        {
          status: "error",
          healthDetail:
            error instanceof Error
              ? error.message.slice(0, 300)
              : "Check failed",
        },
      ),
    );
  }
}

async function queueSync(
  organizationId: string,
  userId: string,
  connectionId: string,
) {
  await BusinessModuleService.requireAccess(
    organizationId,
    userId,
    "integrations",
    "manage",
  );
  const connection = await requireConnection(organizationId, connectionId);
  if (
    connection.providerKey === "woocommerce" &&
    connection.syncStatus === "running" &&
    !isSyncDue(connection, Date.now())
  )
    return stripCredentials(connection);
  return stripCredentials(
    (await IntegrationSyncRepository.setSyncState(
      organizationId,
      connectionId,
      {
        syncStatus: "queued",
        syncError: null,
        // Pressing the button means "refresh everything", so a fresh pass starts
        // at page one and ignores the incremental filter.
        syncCursor: 0,
        fullResync: true,
      },
      connection.providerKey === "woocommerce" ? connection : undefined,
    )) ?? connection,
  );
}

async function setSchedule(
  organizationId: string,
  userId: string,
  input: {
    connectionId: string;
    autoSync: boolean;
    syncIntervalMinutes: number;
  },
) {
  await BusinessModuleService.requireAccess(
    organizationId,
    userId,
    "integrations",
    "manage",
  );
  const connection = await requireConnection(
    organizationId,
    input.connectionId,
  );
  return stripCredentials(
    await IntegrationSyncRepository.setSchedule(
      organizationId,
      input.connectionId,
      {
        autoSync: input.autoSync,
        syncIntervalMinutes:
          connection.providerKey === "woocommerce"
            ? WOO_CATALOGUE_INTERVAL_MINUTES
            : input.syncIntervalMinutes,
      },
    ),
  );
}

/**
 * Pull the catalogue into commerce_products.
 *
 * Products are keyed on the provider's own id, so a repeated run updates the
 * same rows rather than duplicating them. Stock is applied as a movement, not
 * as an assignment, so the ledger still explains every change and a sync that
 * agrees with us writes nothing at all.
 */
async function runSync(organizationId: string, connectionId: string) {
  const connection = await requireConnection(organizationId, connectionId);
  // requireConnection already refused a provider with no adapter.
  const provider = catalogueProviderFor(connection.providerKey);
  if (!provider) throw new AppError("VALIDATION_ERROR", UNSUPPORTED);
  const isWoo = connection.providerKey === "woocommerce";
  const claim = isWoo
    ? await IntegrationSyncRepository.claimWooCatalogue(connection)
    : null;
  if (isWoo && !claim) return stripCredentials(connection);
  let lease = claim?.updatedAt;
  let leaseRenewedAt = Date.now();
  if (!isWoo) {
    await IntegrationSyncRepository.setSyncState(organizationId, connectionId, {
      syncStatus: "running",
      syncError: null,
    });
  }
  async function saveState(
    input: Parameters<typeof IntegrationSyncRepository.setSyncState>[2],
  ) {
    if (!lease)
      return IntegrationSyncRepository.setSyncState(
        organizationId,
        connectionId,
        input,
      );
    const row = await IntegrationSyncRepository.saveWooCatalogueState(
      organizationId,
      connectionId,
      input,
      lease,
    );
    if (row) {
      lease = row.updatedAt;
      leaseRenewedAt = Date.now();
    }
    return row;
  }

  const wooDeadline = isWoo ? AbortSignal.timeout(90_000) : undefined;
  const startCursor = connection.syncCursor || provider.initialCursor;
  let cursor = startCursor;
  try {
    // WooCommerce child edits need not update the parent modified timestamp.
    // Revisit every parent on each pass to catch variation-only changes.
    const modifiedAfter =
      connection.providerKey !== "woocommerce" &&
      connection.lastSyncedAt &&
      !connection.fullResync
        ? new Date(
            new Date(connection.lastSyncedAt).getTime() - 5 * 60_000,
          ).toISOString()
        : null;

    let synced = 0;
    // A run that starts at the provider's first cursor is a fresh pass, so the running total
    // restarts rather than accumulating across syncs forever.
    const baseCount =
      startCursor === provider.initialCursor
        ? 0
        : (connection.syncedCount ?? 0);
    let finished = true;
    const boundedFetch: typeof fetch = (input, init) =>
      fetch(input, {
        ...init,
        signal:
          wooDeadline && init?.signal
            ? AbortSignal.any([wooDeadline, init.signal])
            : (wooDeadline ?? init?.signal),
      });

    for (let pageIndex = 0; pageIndex < PAGES_PER_RUN; pageIndex += 1) {
      const result = await provider.fetchPage(
        connection,
        cursor,
        isWoo ? WOO_PAGE_SIZE : PAGE_SIZE,
        modifiedAfter,
        wooDeadline ? boundedFetch : undefined,
      );
      const { sourceItemCount, nextCursor, done, rewriteProductUrlOrigin } =
        result;
      // A Shopify product can legitimately have no variant rows. Completion
      // is about source products, not the number of rows they expand into.
      if (sourceItemCount === 0) break;
      if (rewriteProductUrlOrigin) {
        await CommerceRepository.rewriteExternalProductUrlOrigin(
          organizationId,
          connection.providerKey,
          rewriteProductUrlOrigin.from,
          rewriteProductUrlOrigin.to,
        );
      }

      // Checkpoint before the page's work, not after the whole run. A run that
      // dies part-way used to leave the cursor untouched and start again from
      // page one on every retry, so a catalogue larger than one run could
      // never finish — it re-imported the same first pages forever.
      const checkpoint = {
        syncStatus: "running",
        syncError: null,
        syncCursor: cursor,
        syncedCount: baseCount + synced,
      } satisfies Parameters<typeof saveState>[0];
      if (!(await saveState(checkpoint))) return null;
      const renewLease = async () =>
        !lease ||
        Date.now() - leaseRenewedAt <= 30_000 ||
        Boolean(await saveState(checkpoint));

      if (
        !(await savePage(
          organizationId,
          connection.providerKey,
          result,
          renewLease,
        ))
      )
        return null;

      // Progress is measured in provider products. Shopify can turn one
      // product into several variant rows, so counting drafts made a page of
      // 50 products misleadingly appear as (for example) "82 products".
      synced += sourceItemCount;
      if (done) break;
      cursor = nextCursor;
      if (wooDeadline?.aborted) {
        finished = false;
        break;
      }
      if (pageIndex === PAGES_PER_RUN - 1) finished = false;
    }

    const syncedTotal = baseCount + synced;
    if (!finished) {
      // Partway through. Re-queue at the provider's opaque next cursor. In
      // Shopify this is a large product id, not a sequential page number.
      return stripCredentials(
        await saveState({
          syncStatus: "queued",
          syncError: null,
          syncCursor: cursor,
          syncedCount: syncedTotal,
        }),
      );
    }

    return stripCredentials(
      await saveState({
        syncStatus: "idle",
        syncError: null,
        syncedCount: syncedTotal,
        syncCursor: 0,
        fullResync: false,
        lastSyncedAt: new Date().toISOString(),
      }),
    );
  } catch (error) {
    const cause =
      error instanceof Error && error.cause instanceof Error
        ? error.cause.message
        : null;
    return stripCredentials(
      await saveState({
        syncStatus: "error",
        syncCursor: wooDeadline?.aborted ? cursor : 0,
        fullResync: false,
        // Drizzle's top-level message is usually only the SQL statement;
        // Postgres puts the actionable constraint or column failure in the
        // nested cause. Persist that safe database message so operators can
        // diagnose a real store import without container-log access.
        syncError:
          cause?.slice(0, 300) ??
          (error instanceof Error
            ? error.message.slice(0, 300)
            : "Sync failed"),
      }),
    );
  }
}

async function savePage(
  organizationId: string,
  providerKey: string,
  { drafts, wooVariationGroups }: CataloguePage,
  renewLease: () => Promise<boolean>,
) {
  // Scoped to the page it belongs to. Sharing one array across pages and
  // clearing it after each apply hands the repository a reference that is
  // emptied out from under it.
  const movements: StockMovementDraft[] = [];
  const parentIds = new Map<string, string>();

  for (const draft of drafts) {
    if (!(await renewLease())) return false;
    const parentProductId = draft.parentExternalId
      ? parentIds.get(draft.parentExternalId)
      : undefined;
    if (draft.parentExternalId && !parentProductId)
      throw new Error("WooCommerce variation parent was not saved.");
    const row = await CommerceRepository.upsertExternalProduct(organizationId, {
      externalSource: providerKey,
      externalId: draft.externalId,
      ...(parentProductId ? { parentProductId } : {}),
      ...(draft.status ? { status: draft.status } : {}),
      name: draft.name,
      sku: draft.sku,
      description: draft.description,
      category: draft.category,
      salePriceMinor: draft.salePriceMinor,
      productUrl: draft.productUrl,
    });
    if (row && !draft.parentExternalId && wooVariationGroups)
      parentIds.set(draft.externalId, row.id);
    // Null means the store does not track stock for this item, which is a
    // different answer from zero and must not be reconciled to it.
    if (!row || draft.stockTarget === null) continue;
    const delta = await InventoryRepository.reconcileToQuantity(
      organizationId,
      row.id,
      draft.stockTarget,
    );
    if (delta === null) continue;
    movements.push({
      productId: row.id,
      movementType: "adjustment",
      quantityDelta: delta,
      reason: "Catalogue sync",
    });
  }

  // Stock is applied per page for the same reason as the checkpoint: work
  // that is not durable when the process dies has to be redone.
  if (!(await renewLease())) return false;
  if (movements.length > 0) {
    await InventoryRepository.applyMovements(organizationId, movements);
  }
  for (const group of wooVariationGroups ?? []) {
    const parentId = parentIds.get(group.parentId);
    if (!parentId)
      throw new Error("WooCommerce variation group was not saved.");
    await CommerceRepository.archiveWooVariationGroup(
      organizationId,
      parentId,
      group.activeIds,
    );
  }
  return true;
}

/**
 * Drive queued and due syncs. Called by the scheduler, so a tenant's catalogue
 * keeps itself current without anyone pressing a button.
 */
async function runDueSyncs(limit = 5) {
  const due = await IntegrationSyncRepository.listDueSyncs(limit);
  for (const connection of due) {
    await runSync(connection.organizationId, connection.id);
  }
  return { processed: due.length };
}

async function runScheduledWooCatalogue(connectionId: string) {
  const connection =
    await IntegrationSyncRepository.getScheduledWooCatalogue(connectionId);
  if (!connection) return "missing";
  if (!isSyncDue(connection, Date.now())) return "idle";
  const result = await runSync(connection.organizationId, connection.id);
  return result?.syncStatus ?? "error";
}

async function requireConnection(organizationId: string, connectionId: string) {
  const connection = await IntegrationSyncRepository.getConnection(
    organizationId,
    connectionId,
  );
  if (!connection) throw new AppError("NOT_FOUND");
  if (!catalogueProviderFor(connection.providerKey)) {
    throw new AppError("VALIDATION_ERROR", UNSUPPORTED);
  }
  return connection;
}

export const CatalogueSyncService = {
  checkHealth,
  queueSync,
  setSchedule,
  runSync,
  runDueSyncs,
  runScheduledWooCatalogue,
};
