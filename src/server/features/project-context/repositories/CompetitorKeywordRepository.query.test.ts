import { createClient, type Client } from "@libsql/client";
import { drizzle } from "drizzle-orm/libsql";
import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";
import type * as Repository from "../../project-context/repositories/CompetitorKeywordRepository";

vi.mock("cloudflare:workers", () => ({ env: { DATABASE_PROVIDER: "d1" } }));
let client: Client;
let repository: typeof Repository.CompetitorKeywordRepository;
const projectId = "62189c23-2aaa-46f2-aabf-63b0497836e2";
const input = { projectId, locationCode: 2036, languageCode: "en", limit: 20 };
beforeAll(async () => {
  client = createClient({ url: "file::memory:" });
  vi.doMock("@/db", () => ({ db: drizzle(client) }));
  await client.executeMultiple(`
    CREATE TABLE saved_keywords (project_id TEXT, keyword TEXT, location_code INTEGER, language_code TEXT, created_at TEXT);
    CREATE TABLE keyword_metrics (project_id TEXT, keyword TEXT, location_code INTEGER, language_code TEXT, fetched_at TEXT, search_volume INTEGER DEFAULT 0);
    CREATE TABLE rank_tracking_configs (id TEXT, project_id TEXT, location_code INTEGER, language_code TEXT, is_active INTEGER);
    CREATE TABLE rank_tracking_keywords (config_id TEXT, keyword TEXT, created_at TEXT);
  `);
  ({ CompetitorKeywordRepository: repository } =
    await import("../../project-context/repositories/CompetitorKeywordRepository"));
});
afterAll(() => client.close());
beforeEach(async () => {
  await client.executeMultiple(`DELETE FROM saved_keywords; DELETE FROM keyword_metrics;
    DELETE FROM rank_tracking_configs; DELETE FROM rank_tracking_keywords;`);
});
it("uses Bris2Syd's researched removalist without requiring saved or tracked keywords", async () => {
  await client.execute({
    sql: "INSERT INTO keyword_metrics (project_id, keyword, location_code, language_code, fetched_at) VALUES (?, 'removalist', 2036, 'en', '2026-12-20')",
    args: [projectId],
  });
  expect(await repository.listCompetitorKeywordTerms(input)).toEqual([
    "removalist",
  ]);
});
it("combines sources with priority, deduplication, project/market isolation and active trackers only", async () => {
  await client.executeMultiple(`
    INSERT INTO saved_keywords VALUES ('${projectId}', ' Removalist ', 2036, 'en', '2026-12-20');
    INSERT INTO saved_keywords VALUES ('foreign', 'foreign saved', 2036, 'en', '2026-12-20');
    INSERT INTO saved_keywords VALUES ('${projectId}', 'wrong country', 2840, 'en', '2026-12-20');
    INSERT INTO saved_keywords VALUES ('${projectId}', 'wrong language', 2036, 'fr', '2026-12-20');
    INSERT INTO saved_keywords VALUES ('${projectId}', '  ', 2036, 'en', '2026-12-20');
    INSERT INTO rank_tracking_configs VALUES ('active', '${projectId}', 2036, 'en', 1),
      ('foreign', 'foreign', 2036, 'en', 1), ('inactive', '${projectId}', 2036, 'en', 0),
      ('country', '${projectId}', 2840, 'en', 1), ('language', '${projectId}', 2036, 'fr', 1);
    INSERT INTO rank_tracking_keywords VALUES ('active', 'REMOVALIST', '2026-12-20'),
      ('active', 'interstate removals', '2026-12-19'), ('foreign', 'foreign tracked', '2026-12-20'),
      ('inactive', 'inactive', '2026-12-20'), ('country', 'wrong country', '2026-12-20'),
      ('language', 'wrong language', '2026-12-20');
    INSERT INTO keyword_metrics (project_id, keyword, location_code, language_code, fetched_at) VALUES ('${projectId}', 'removalist', 2036, 'en', '2026-12-20'),
      ('${projectId}', 'moving company', 2036, 'en', '2026-12-20'),
      ('foreign', 'foreign researched', 2036, 'en', '2026-12-20'),
      ('${projectId}', 'wrong country', 2840, 'en', '2026-12-20'),
      ('${projectId}', 'wrong language', 2036, 'fr', '2026-12-20');
  `);
  expect(await repository.listCompetitorKeywordTerms(input)).toEqual([
    "removalist",
    "interstate removals",
    "moving company",
  ]);
  expect(
    await repository.listCompetitorKeywordTerms({ ...input, limit: 2 }),
  ).toEqual(["removalist", "interstate removals"]);
});
it("returns no seeds only when all eligible sources are empty", async () => {
  expect(await repository.listCompetitorKeywordTerms(input)).toEqual([]);
});

it("keeps removalist ahead of low-demand terms from the same 150-result research run", async () => {
  for (let i = 0; i < 25; i++) {
    await client.execute({
      sql: "INSERT INTO keyword_metrics VALUES (?, ?, 2036, 'en', '2026-12-20', 10)",
      args: [projectId, `aaa term ${i}`],
    });
  }
  await client.execute({
    sql: "INSERT INTO keyword_metrics VALUES (?, 'removalist', 2036, 'en', '2026-12-20', 14800)",
    args: [projectId],
  });
  const keywords = await repository.listCompetitorKeywordTerms(input);
  expect(keywords).toHaveLength(20);
  expect(keywords[0]).toBe("removalist");
});
