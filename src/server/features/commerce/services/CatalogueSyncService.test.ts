import { beforeEach, describe, expect, it, vi } from "vitest";
import type * as woocommerceModule from "../providers/woocommerce";

const mocks = vi.hoisted(() => ({
  requireAccess: vi.fn(),
  getConnection: vi.fn(),
  recordHealth: vi.fn(),
  setSyncState:
    vi.fn<
      (
        organizationId: string,
        connectionId: string,
        values: Record<string, unknown>,
      ) => unknown
    >(),
  setSchedule: vi.fn(),
  listDueSyncs: vi.fn(),
  upsertExternalProduct: vi.fn(),
  reconcileToQuantity: vi.fn(),
  applyMovements: vi.fn(),
  fetchStoreHealth: vi.fn(),
  fetchProductPage: vi.fn(),
  fetchProductVariations: vi.fn(),
  archiveWooVariationGroup: vi.fn(),
  claimWooCatalogue: vi.fn(),
}));

vi.mock(
  "@/server/features/business-modules/services/BusinessModuleService",
  () => ({
    BusinessModuleService: { requireAccess: mocks.requireAccess },
  }),
);
vi.mock("../repositories/IntegrationSyncRepository", () => ({
  IntegrationSyncRepository: {
    getConnection: mocks.getConnection,
    recordHealth: mocks.recordHealth,
    setSyncState: mocks.setSyncState,
    setSchedule: mocks.setSchedule,
    listDueSyncs: mocks.listDueSyncs,
    claimWooCatalogue: mocks.claimWooCatalogue,
    saveWooCatalogueState: (
      org: string,
      id: string,
      values: Record<string, unknown>,
    ) => mocks.setSyncState(org, id, values),
  },
}));
vi.mock("../repositories/CommerceRepository", () => ({
  CommerceRepository: {
    upsertExternalProduct: mocks.upsertExternalProduct,
    archiveWooVariationGroup: mocks.archiveWooVariationGroup,
  },
}));
vi.mock("../repositories/InventoryRepository", () => ({
  InventoryRepository: {
    reconcileToQuantity: mocks.reconcileToQuantity,
    applyMovements: mocks.applyMovements,
  },
}));
// toMinorUnits is the real implementation on purpose: its rounding is one of
// the things under test. Only the network calls are replaced.
vi.mock("../providers/woocommerce", async () => {
  const actual = await vi.importActual<typeof woocommerceModule>(
    "../providers/woocommerce",
  );
  return {
    ...actual,
    fetchStoreHealth: mocks.fetchStoreHealth,
    fetchProductPage: mocks.fetchProductPage,
    fetchProductVariations: mocks.fetchProductVariations,
  };
});

const { CatalogueSyncService } = await import("./CatalogueSyncService");
const { toMinorUnits } = await import("../providers/woocommerce");

const ORG = "org_1";
const USER = "user_1";
const CONNECTION = {
  id: "conn_1",
  organizationId: ORG,
  providerKey: "woocommerce",
  credentialReference: "booxworm",
  lastSyncedAt: null,
};

function wooProduct(overrides: Record<string, unknown> = {}) {
  return {
    id: 101,
    name: "The Blue Book",
    sku: "BLUE-1",
    price: "19.99",
    categories: [{ name: "Fiction" }],
    ...overrides,
  };
}

beforeEach(() => {
  for (const mock of Object.values(mocks)) mock.mockReset();
  mocks.requireAccess.mockResolvedValue(undefined);
  mocks.getConnection.mockResolvedValue(CONNECTION);
  mocks.setSyncState.mockImplementation(
    (_org: string, _id: string, values: Record<string, unknown>) => ({
      ...values,
      updatedAt: "2026-11-01T00:00:00Z",
    }),
  );
  mocks.upsertExternalProduct.mockResolvedValue({ id: "product_1" });
  mocks.reconcileToQuantity.mockResolvedValue(null);
  mocks.applyMovements.mockResolvedValue(undefined);
  mocks.fetchProductPage.mockResolvedValue([]);
  mocks.claimWooCatalogue.mockResolvedValue({
    updatedAt: "2026-11-01T00:00:00Z",
  });
});

describe("price conversion", () => {
  it("converts a decimal price to integer minor units", () => {
    expect(toMinorUnits("19.99")).toBe(1999);
    expect(toMinorUnits("0.10")).toBe(10);
  });

  it("rounds rather than truncating a third decimal", () => {
    expect(toMinorUnits("19.995")).toBe(2000);
  });

  it("treats a missing or invalid price as zero, not NaN", () => {
    expect(toMinorUnits(null)).toBe(0);
    expect(toMinorUnits("")).toBe(0);
    expect(toMinorUnits("abc")).toBe(0);
    expect(toMinorUnits("-5")).toBe(0);
  });
});

describe("catalogue sync", () => {
  it("keys products on the provider id so a repeat run updates, not duplicates", async () => {
    mocks.fetchProductPage.mockResolvedValueOnce([wooProduct()]);
    await CatalogueSyncService.runSync(ORG, "conn_1");
    expect(mocks.upsertExternalProduct).toHaveBeenCalledWith(
      ORG,
      expect.objectContaining({
        externalSource: "woocommerce",
        externalId: "101",
        sku: "BLUE-1",
        salePriceMinor: 1999,
        category: "Fiction",
      }),
    );
  });

  it("falls back to a provider-derived SKU when the store has none", async () => {
    mocks.fetchProductPage.mockResolvedValueOnce([wooProduct({ sku: "" })]);
    await CatalogueSyncService.runSync(ORG, "conn_1");
    expect(mocks.upsertExternalProduct).toHaveBeenCalledWith(
      ORG,
      expect.objectContaining({ sku: "WOO-101" }),
    );
  });

  it("writes stock as a movement, not an assignment", async () => {
    mocks.fetchProductPage.mockResolvedValueOnce([
      wooProduct({ manage_stock: true, stock_quantity: 7 }),
    ]);
    mocks.reconcileToQuantity.mockResolvedValue(3);
    await CatalogueSyncService.runSync(ORG, "conn_1");
    expect(mocks.applyMovements).toHaveBeenCalledWith(ORG, [
      expect.objectContaining({
        productId: "product_1",
        movementType: "adjustment",
        quantityDelta: 3,
      }),
    ]);
  });

  it("writes nothing when the store already agrees with us", async () => {
    mocks.fetchProductPage.mockResolvedValueOnce([
      wooProduct({ manage_stock: true, stock_quantity: 7 }),
    ]);
    mocks.reconcileToQuantity.mockResolvedValue(null);
    await CatalogueSyncService.runSync(ORG, "conn_1");
    // Not "called with an empty list" — not called at all. A sync that agrees
    // with the store touches the ledger in no way whatsoever.
    expect(mocks.applyMovements).not.toHaveBeenCalled();
  });

  it("ignores stock for a store that does not track it", async () => {
    mocks.fetchProductPage.mockResolvedValueOnce([
      wooProduct({ manage_stock: false, stock_quantity: 7 }),
    ]);
    await CatalogueSyncService.runSync(ORG, "conn_1");
    expect(mocks.reconcileToQuantity).not.toHaveBeenCalled();
  });

  it("records the failure instead of throwing at the scheduler", async () => {
    mocks.fetchProductPage.mockRejectedValue(new Error("store unreachable"));
    const result = await CatalogueSyncService.runSync(ORG, "conn_1");
    expect(result).toMatchObject({
      syncStatus: "error",
      syncError: "store unreachable",
    });
  });

  it("stops paging when a short page comes back", async () => {
    // A full page implies more; a short one is the end.
    mocks.fetchProductPage.mockResolvedValueOnce([wooProduct()]);
    await CatalogueSyncService.runSync(ORG, "conn_1");
    expect(mocks.fetchProductPage).toHaveBeenCalledTimes(1);
  });
});

describe("connection health", () => {
  it("records the store's product count", async () => {
    mocks.fetchStoreHealth.mockResolvedValue({ productCount: 1821 });
    await CatalogueSyncService.checkHealth(ORG, USER, "conn_1");
    expect(mocks.recordHealth).toHaveBeenCalledWith(ORG, "conn_1", {
      status: "connected",
      healthDetail: "1,821 products found in your store",
    });
  });

  it("records a failed check rather than throwing", async () => {
    mocks.fetchStoreHealth.mockRejectedValue(new Error("401 Unauthorized"));
    await CatalogueSyncService.checkHealth(ORG, USER, "conn_1");
    expect(mocks.recordHealth).toHaveBeenCalledWith(
      ORG,
      "conn_1",
      expect.objectContaining({ status: "error" }),
    );
  });
});

describe("authorization and isolation", () => {
  it("requires integrations manage access to sync", async () => {
    await CatalogueSyncService.queueSync(ORG, USER, "conn_1");
    expect(mocks.requireAccess).toHaveBeenCalledWith(
      ORG,
      USER,
      "integrations",
      "manage",
    );
  });

  it("reports another tenant's connection as not found", async () => {
    mocks.getConnection.mockResolvedValue(null);
    await expect(
      CatalogueSyncService.queueSync(ORG, USER, "conn_from_other_org"),
    ).rejects.toThrow("NOT_FOUND");
  });

  it("refuses catalogue sync for a provider that cannot do it", async () => {
    mocks.getConnection.mockResolvedValue({
      ...CONNECTION,
      providerKey: "hunter",
    });
    await expect(
      CatalogueSyncService.queueSync(ORG, USER, "conn_1"),
    ).rejects.toThrow(/does not support catalogue sync/);
  });

  it("accepts a provider that has a catalogue adapter", async () => {
    // Shopify gained one; the gate must not be a hardcoded provider name.
    mocks.getConnection.mockResolvedValue({
      ...CONNECTION,
      providerKey: "shopify",
    });
    await expect(
      CatalogueSyncService.queueSync(ORG, USER, "conn_1"),
    ).resolves.not.toThrow();
  });
});

describe("a catalogue too large for one request", () => {
  /** The values of the final setSyncState write. */
  function lastSyncState(): Record<string, unknown> {
    const calls = mocks.setSyncState.mock.calls;
    return calls[calls.length - 1][2];
  }

  /** The page numbers actually requested, in order. */
  function requestedPages(): number[] {
    return mocks.fetchProductPage.mock.calls.map((call) => Number(call[1]));
  }

  /** A full page every time, so the sync always believes there is more. */
  function fullPages() {
    mocks.fetchProductPage.mockImplementation((_c: unknown, page: number) =>
      Promise.resolve(
        Array.from({ length: 50 }, (_, index) =>
          wooProduct({ id: page * 1000 + index, sku: `SKU-${page}-${index}` }),
        ),
      ),
    );
  }

  it("stops at a page boundary and re-queues itself", async () => {
    // 1,821 products cannot be fetched, upserted and stock-reconciled inside
    // one request. Running to exhaustion is how a sync dies silently and
    // leaves the catalogue empty.
    fullPages();
    await CatalogueSyncService.runSync(ORG, CONNECTION.id);

    expect(requestedPages()).toEqual([1, 2, 3, 4, 5]);
    expect(mocks.setSyncState).toHaveBeenCalledWith(
      ORG,
      CONNECTION.id,
      expect.objectContaining({ syncStatus: "queued", syncCursor: 6 }),
    );
  });

  it("does not claim it synced when it is only partway", async () => {
    // lastSyncedAt drives the incremental filter. Stamping it halfway would
    // make the next run ask only for recent changes and permanently skip
    // every product it had not reached yet.
    fullPages();
    await CatalogueSyncService.runSync(ORG, CONNECTION.id);
    for (const call of mocks.setSyncState.mock.calls) {
      expect(call[2]).not.toHaveProperty("lastSyncedAt");
    }
  });

  it("resumes from the recorded page rather than starting over", async () => {
    fullPages();
    mocks.getConnection.mockResolvedValue({ ...CONNECTION, syncCursor: 6 });
    await CatalogueSyncService.runSync(ORG, CONNECTION.id);
    expect(requestedPages()).toEqual([6, 7, 8, 9, 10]);
  });

  it("treats provider cursors as opaque values, not sequential page numbers", async () => {
    mocks.fetchProductPage.mockImplementation((_c: unknown, cursor: number) =>
      Promise.resolve(
        cursor === 1
          ? Array.from({ length: 50 }, (_, index) =>
              wooProduct({ id: 900_000 + index, sku: `SKU-${index}` }),
            )
          : [],
      ),
    );
    await CatalogueSyncService.runSync(ORG, CONNECTION.id);
    // Woo's adapter converts its response to cursor 2. Shopify's equivalent
    // is a large product id; the service must simply pass either value back.
    expect(requestedPages()).toEqual([1, 2]);
  });

  it("finishes, clears the cursor and stamps the sync time", async () => {
    mocks.fetchProductPage.mockImplementation((_c: unknown, page: number) =>
      Promise.resolve(page === 1 ? [wooProduct()] : []),
    );
    await CatalogueSyncService.runSync(ORG, CONNECTION.id);
    const state = lastSyncState();
    expect(state.syncStatus).toBe("idle");
    expect(state.syncCursor).toBe(0);
    expect(typeof state.lastSyncedAt).toBe("string");
  });

  it("accumulates the running total across resumed runs", async () => {
    fullPages();
    mocks.getConnection.mockResolvedValue({
      ...CONNECTION,
      syncCursor: 6,
      syncedCount: 250,
    });
    await CatalogueSyncService.runSync(ORG, CONNECTION.id);
    expect(mocks.setSyncState).toHaveBeenLastCalledWith(
      ORG,
      CONNECTION.id,
      expect.objectContaining({ syncedCount: 500 }),
    );
  });

  it("restarts the total when a fresh pass begins at page one", async () => {
    mocks.fetchProductPage.mockImplementation((_c: unknown, page: number) =>
      Promise.resolve(page === 1 ? [wooProduct()] : []),
    );
    mocks.getConnection.mockResolvedValue({
      ...CONNECTION,
      syncCursor: 0,
      syncedCount: 9999,
    });
    await CatalogueSyncService.runSync(ORG, CONNECTION.id);
    expect(mocks.setSyncState).toHaveBeenLastCalledWith(
      ORG,
      CONNECTION.id,
      expect.objectContaining({ syncedCount: 1 }),
    );
  });

  it("clears the cursor on failure so a retry is not stuck mid-catalogue", async () => {
    mocks.fetchProductPage.mockRejectedValue(new Error("store unreachable"));
    await CatalogueSyncService.runSync(ORG, CONNECTION.id);
    expect(mocks.setSyncState).toHaveBeenLastCalledWith(
      ORG,
      CONNECTION.id,
      expect.objectContaining({ syncStatus: "error", syncCursor: 0 }),
    );
  });

  it("starts a manual sync over rather than resuming", async () => {
    await CatalogueSyncService.queueSync(ORG, USER, CONNECTION.id);
    expect(mocks.setSyncState).toHaveBeenCalledWith(
      ORG,
      CONNECTION.id,
      expect.objectContaining({ syncStatus: "queued", syncCursor: 0 }),
      CONNECTION,
    );
  });
});

describe("full resync", () => {
  it("does no provider work when a different WooCommerce run owns the claim", async () => {
    mocks.claimWooCatalogue.mockResolvedValue(false);
    await CatalogueSyncService.runSync(ORG, CONNECTION.id);
    expect(mocks.fetchProductPage).not.toHaveBeenCalled();
    expect(mocks.upsertExternalProduct).not.toHaveBeenCalled();
  });

  it("reactivates a product converted to simple and archives its old variations", async () => {
    mocks.fetchProductPage.mockResolvedValueOnce([
      wooProduct({ type: "simple", status: "publish" }),
    ]);
    await CatalogueSyncService.runSync(ORG, CONNECTION.id);
    expect(mocks.upsertExternalProduct).toHaveBeenCalledWith(
      ORG,
      expect.objectContaining({ externalId: "101", status: "active" }),
    );
    expect(mocks.archiveWooVariationGroup).toHaveBeenCalledWith(
      ORG,
      "product_1",
      [],
    );
    expect(mocks.fetchProductVariations).not.toHaveBeenCalled();
  });

  it("revisits WooCommerce products even if only a variation changed", async () => {
    mocks.getConnection.mockResolvedValue({
      ...CONNECTION,
      lastSyncedAt: "2026-08-01T00:00:00.000Z",
      fullResync: false,
    });
    await CatalogueSyncService.runSync(ORG, CONNECTION.id);
    expect(mocks.fetchProductPage.mock.calls[0][3]).toBeNull();
  });

  it("links the single and five-pack as separate offers with their own prices and stock", async () => {
    mocks.fetchProductPage.mockResolvedValueOnce([
      wooProduct({ type: "variable", price: "1080" }),
    ]);
    const variation = {
      status: "publish",
      manage_stock: true,
      stock_status: "instock",
    };
    mocks.fetchProductVariations.mockResolvedValueOnce([
      {
        ...variation,
        id: 301,
        sku: "SINGLE",
        price: "1080",
        stock_quantity: 3,
        attributes: [
          { name: "Size", option: "L-XL" },
          { name: "Pack", option: "Single" },
        ],
      },
      {
        ...variation,
        id: 302,
        sku: "FIVE-XL",
        price: "1830",
        stock_quantity: 2,
        attributes: [
          { name: "Size", option: "XL-XXL" },
          { name: "Pack", option: "Pack of 5" },
        ],
      },
      {
        ...variation,
        id: 303,
        status: "private",
        price: "1080",
        stock_quantity: 5,
        attributes: [],
      },
    ]);
    mocks.upsertExternalProduct
      .mockResolvedValueOnce({ id: "parent" })
      .mockResolvedValueOnce({ id: "single" })
      .mockResolvedValueOnce({ id: "five" });
    await CatalogueSyncService.runSync(ORG, CONNECTION.id);
    expect(mocks.upsertExternalProduct).toHaveBeenCalledTimes(3);
    expect(mocks.upsertExternalProduct).toHaveBeenNthCalledWith(
      1,
      ORG,
      expect.objectContaining({
        externalId: "101",
        status: "archived",
      }),
    );
    expect(mocks.upsertExternalProduct).toHaveBeenNthCalledWith(
      3,
      ORG,
      expect.objectContaining({
        externalId: "302",
        parentProductId: "parent",
        salePriceMinor: 183000,
        name: expect.stringContaining("Size: XL-XXL / Pack: Pack of 5"),
        status: "active",
      }),
    );
    expect(mocks.reconcileToQuantity).toHaveBeenCalledWith(ORG, "five", 2);
    expect(mocks.archiveWooVariationGroup).toHaveBeenCalledWith(ORG, "parent", [
      "301",
      "302",
    ]);
  });

  it("ignores the incremental filter when a full resync was asked for", async () => {
    // A product the store has not touched since import is never returned by
    // the incremental filter, so a newly added field would never backfill.
    mocks.getConnection.mockResolvedValue({
      ...CONNECTION,
      lastSyncedAt: "2026-08-01T00:00:00.000Z",
      fullResync: true,
    });
    await CatalogueSyncService.runSync(ORG, CONNECTION.id);
    expect(mocks.fetchProductPage.mock.calls[0][3]).toBeNull();
  });

  it("clears the flag once the pass completes", async () => {
    mocks.getConnection.mockResolvedValue({ ...CONNECTION, fullResync: true });
    mocks.fetchProductPage.mockImplementation((_c: unknown, page: number) =>
      Promise.resolve(page === 1 ? [wooProduct()] : []),
    );
    await CatalogueSyncService.runSync(ORG, CONNECTION.id);
    const calls = mocks.setSyncState.mock.calls;
    expect(calls[calls.length - 1][2]).toMatchObject({ fullResync: false });
  });

  it("keeps the flag set while the pass is still running", async () => {
    // Cleared halfway, the remaining pages would silently switch back to the
    // incremental filter and skip most of the catalogue.
    mocks.getConnection.mockResolvedValue({ ...CONNECTION, fullResync: true });
    mocks.fetchProductPage.mockImplementation(() =>
      Promise.resolve(
        Array.from({ length: 50 }, (_, index) =>
          wooProduct({ id: index, sku: `SKU-${index}` }),
        ),
      ),
    );
    await CatalogueSyncService.runSync(ORG, CONNECTION.id);
    for (const call of mocks.setSyncState.mock.calls) {
      expect(call[2].fullResync).not.toBe(false);
    }
  });

  it("requests a full pass when someone presses sync", async () => {
    await CatalogueSyncService.queueSync(ORG, USER, CONNECTION.id);
    expect(mocks.setSyncState).toHaveBeenCalledWith(
      ORG,
      CONNECTION.id,
      expect.objectContaining({ fullResync: true, syncCursor: 0 }),
      CONNECTION,
    );
  });
});
