import { afterAll, beforeAll, expect, it, vi } from "vitest";
import {
  createTenancyFixture,
  PROJECT_A1,
  PROJECT_A2,
  PROJECT_B1,
} from "./fixture";
import type { ResearchService as Service } from "@/server/features/research-hub/ResearchService";
import type { ProjectContextRepository as Repository } from "@/server/features/project-context/repositories/ProjectContextRepository";
vi.mock("cloudflare:workers", () => ({ env: { DATABASE_PROVIDER: "d1" } }));
let fixture: Awaited<ReturnType<typeof createTenancyFixture>>;
let hub: typeof Service;
let rules: typeof Repository;
beforeAll(async () => {
  fixture = await createTenancyFixture();
  vi.doMock("@/db", () => ({ db: fixture.db }));
  vi.doMock("@/db/d1/client", () => ({ d1Db: fixture.db }));
  ({ ResearchService: hub } =
    await import("@/server/features/research-hub/ResearchService"));
  ({ ProjectContextRepository: rules } =
    await import("@/server/features/project-context/repositories/ProjectContextRepository"));
});
afterAll(() => fixture?.client.close());
it("isolates CSV originals and reversible exclusions across projects and workspaces", async () => {
  const original =
    'Keyword,URL,Notes\r\n"term, one",https://m.facebook.com/x,"multi\nline"\r\nterm,https://shop.example.com/a,ok';
  const file = { name: "sample.csv", original };
  const result = await hub.save(PROJECT_A1, "user", file);
  expect(
    (await hub.save(PROJECT_A1, "user", { ...file, name: "copy.csv" }))
      .duplicate,
  ).toBe(true);
  expect((await hub.original(PROJECT_A1, result.id))?.original).toBe(original);
  for (const id of [PROJECT_A2, PROJECT_B1]) {
    expect(await hub.original(id, result.id)).toBeNull();
    expect((await hub.search(id, "", 0)).total).toBe(0);
  }
  expect((await hub.search(PROJECT_A1, "term", 0)).total).toBe(1);
  await rules.setExclusion(PROJECT_A1, "facebook.com", false);
  expect((await hub.search(PROJECT_A1, "term", 0)).total).toBe(2);
  await rules.setExclusion(PROJECT_A1, "shop.example.com", true);
  expect((await hub.search(PROJECT_A1, "shop.example.com", 0)).total).toBe(0);
  expect((await hub.dashboard(PROJECT_A1, null)).records).toHaveLength(2);
  expect(await rules.excludedDomains(PROJECT_A2)).toContain("facebook.com");
  expect(await rules.excludedDomains(PROJECT_A2)).not.toContain(
    "shop.example.com",
  );
  await expect(
    hub.save(PROJECT_A1, "user", { name: "bad.csv", original: "a,b\n1,2,3" }),
  ).rejects.toThrow();
});
it("keeps a successful checkpoint through older scans and partial captures", async () => {
  for (const observed of [
    "2025-03-02T00:00:00Z",
    "2025-03-01T00:00:00Z",
    "2025-03-03T00:00:00Z",
  ]) {
    await hub.save(PROJECT_B1, "mcp", {
      source: "provider",
      scope: "Sydney desktop",
      kind: "capture",
      observed,
      coveredThrough: observed.startsWith("2025-03-03") ? undefined : observed,
      rows: [{ summary: "evidence" }],
    });
  }
  expect(
    (await hub.search(PROJECT_B1, "", 0)).checkpoints.map((r) => r.through),
  ).toEqual(["2025-03-02T00:00:00Z"]);
  expect((await hub.search(PROJECT_A2, "", 0)).checkpoints).toHaveLength(0);
});
