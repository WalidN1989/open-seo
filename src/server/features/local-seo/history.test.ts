import { beforeEach, it, expect, vi } from "vitest";
import { listGrids, saveGrid, readGrid } from "./history";
const testDb = await vi.hoisted(async () =>
  (
    await import("../ai-visibility/aiVisibilityTestDb")
  ).createAiVisibilityTestDb(),
);
vi.mock("cloudflare:workers", () => ({ env: { DATABASE_PROVIDER: "d1" } }));
vi.mock("@/db", () => ({ db: testDb.db }));
vi.mock("@/db/runBatch", () => ({ runBatch: testDb.runBatch }));
vi.mock("@/server/lib/dataforseo", () => ({
  createDataforseoClient: () => {
    throw new Error("History cannot make paid requests");
  },
}));
beforeEach(async () => {
  await testDb.seedProject();
});
it.each([3, 5])(
  "restores a %i-wide grid including failed and unranked points only in its own project",
  async (gridSize) => {
    const grid = Array.from({ length: gridSize ** 2 }, (_, i) => ({
      row: Math.floor(i / gridSize),
      col: i % gridSize,
      latitude: -33.1234567,
      longitude: 151.1234567,
      rank: i === 0 ? 2 : null,
      error: i === 2,
      resultsCount: 10,
      topResult: { title: "Example", cid: null },
    }));
    const id = await saveGrid(
      "project",
      { keyword: "dentist", name: "Example" },
      { grid, gridSize, spacingKm: 1.25, matchedBusiness: null },
    );
    expect(await listGrids("other")).toEqual([]);
    expect(await readGrid("other", id)).toBeNull();
    expect(await listGrids("project")).toHaveLength(1);
    expect(await readGrid("project", id)).toMatchObject({
      grid,
      gridSize,
      spacingKm: 1.25,
      summary: { pointsFound: 1, averageRank: 2, top3Count: 1 },
    });
  },
);
