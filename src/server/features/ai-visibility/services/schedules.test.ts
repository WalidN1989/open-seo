import { beforeEach, it, expect, vi } from "vitest";
import { configuration } from "./aiVisibilityTestFixtures";
import { AiVisibilityRepository as repo } from "../repositories/AiVisibilityRepository";
import { collectDue, configureSchedule, nextCheck } from "./schedules";
import { listSchedules } from "../repositories/schedules";
const testDb = await vi.hoisted(async () =>
  (await import("../aiVisibilityTestDb")).createAiVisibilityTestDb(),
);
const explore = vi.hoisted(() => vi.fn());
vi.mock("cloudflare:workers", () => ({ env: { DATABASE_PROVIDER: "d1" } }));
vi.mock("@/db", () => ({ db: testDb.db }));
vi.mock("@/db/runBatch", () => ({ runBatch: testDb.runBatch }));
vi.mock("@/server/lib/runtime-env", () => ({
  getOptionalEnvValue: () => "test",
  isHostedServerAuthMode: () => false,
}));
vi.mock("@/server/features/ai-search/services/promptExplorer", () => ({
  explorePrompt: explore,
}));
let id = "";
const later = new Date("2090-01-31T13:00:00Z");
beforeEach(async () => {
  await testDb.seedProject();
  await testDb.client
    .executeMultiple(`INSERT OR IGNORE INTO user(id,name,email,created_at,updated_at) VALUES ('u','User','u@example.com',0,0);
INSERT INTO member(id,user_id,organization_id,role,created_at) VALUES('m','u','organization','owner',0)`);
  const c = configuration();
  await repo.saveConfiguration(c);
  id = c.prompts[0].id;
  explore
    .mockReset()
    .mockResolvedValue({
      results: [
        {
          model: "chat_gpt",
          status: "success",
          text: "Example",
          citations: [],
        },
      ],
      fetchedAt: later.toISOString(),
    });
});
const enable = () =>
  configureSchedule("project", "u", id, "weekly", ["chatgpt"]);
it("does not replay a due slot or backfill missed weeks", async () => {
  expect(await collectDue(later)).toBe(false);
  await enable();
  await Promise.all([collectDue(later), collectDue(later)]);
  expect(explore).toHaveBeenCalledTimes(1);
  expect((await repo.listRuns("project"))[0].trigger).toBe("scheduled");
  expect((await listSchedules("project"))[0]).toMatchObject({
    lastStatus: "Completed",
    nextAt: "2090-02-07T13:00:00.000Z",
  });
});
it("rejects stale engines, another project and unauthorised users", async () => {
  await expect(
    configureSchedule("project", "u", id, "daily", ["gemini"]),
  ).rejects.toThrow();
  await expect(
    configureSchedule("other", "u", id, "daily", ["chatgpt"]),
  ).rejects.toThrow();
  await expect(
    configureSchedule("project", "other", id, "daily", ["chatgpt"]),
  ).rejects.toThrow();
  await enable();
  await testDb.client.execute("DELETE FROM member");
  await collectDue(later);
  expect(explore).not.toHaveBeenCalled();
});
it("honours cancellation and clamps month end", async () => {
  await enable();
  await configureSchedule("project", "u", id, null, []);
  expect(await collectDue(later)).toBe(false);
  expect(nextCheck(later, "monthly")).toBe("2090-02-28T13:00:00.000Z");
});
