import { beforeEach, it, expect, vi } from "vitest";
import { configuration, customer } from "./aiVisibilityTestFixtures";
import { AiVisibilityRepository as repo } from "../repositories/AiVisibilityRepository";
import { runOnePrompt } from "./manualTracking";
import { loadAiResults } from "./aiVisibilityResults";
const testDb = await vi.hoisted(async () =>
  (await import("../aiVisibilityTestDb")).createAiVisibilityTestDb(),
);
const explore = vi.hoisted(() => vi.fn());
vi.mock("cloudflare:workers", () => ({ env: { DATABASE_PROVIDER: "d1" } }));
vi.mock("@/db", () => ({ db: testDb.db }));
vi.mock("@/db/runBatch", () => ({ runBatch: testDb.runBatch }));
vi.mock("@/server/features/ai-search/services/promptExplorer", () => ({
  explorePrompt: explore,
}));
beforeEach(async () => {
  await testDb.seedProject();
  explore.mockReset();
});
it("collects fresh answers and leaves a failed engine out of the denominator", async () => {
  const config = configuration({
    engines: ["chatgpt", "gemini"],
    prompts: [{ text: "Which SEO tools?" }],
  });
  await repo.saveConfiguration(config);
  explore.mockResolvedValue({
    fetchedAt: new Date().toISOString(),
    results: [
      {
        model: "chat_gpt",
        status: "success",
        text: "OpenSEO is one.",
        citations: [
          { url: "https://openseo.so/docs", title: "Docs" },
          { url: "javascript:example", title: null },
        ],
      },
      { model: "gemini", status: "error" },
    ],
  });
  const out = await runOnePrompt(
    "project",
    config.prompts[0].id,
    ["chatgpt", "gemini"],
    customer,
  );
  expect(explore).toHaveBeenCalledWith(
    expect.objectContaining({ models: ["chat_gpt", "gemini"] }),
    customer,
    { fresh: true },
  );
  expect(out).toMatchObject({ completed: 1, expected: 2 });
  const result = await loadAiResults({
    projectId: "project",
    runId: out.runId,
    limit: 20,
    competitorGap: false,
    includeHistory: false,
    branded: "neutral",
  });
  expect(result.run?.status).toBe("partial");
  expect(result.summaries[0]).toMatchObject({
    answers: 1,
    mentions: 1,
    citations: 1,
  });
  expect(result.rows.reduce((sum, r) => sum + r.citationCount, 0)).toBe(1);
  expect(await repo.getActiveRun(config.tracker.id)).toBeNull();
});
it("refuses a foreign prompt and stale model selection before any paid call", async () => {
  const config = configuration();
  await repo.saveConfiguration(config);
  await expect(
    runOnePrompt("project", "other", ["chatgpt"], customer),
  ).rejects.toThrow();
  await expect(
    runOnePrompt("project", config.prompts[0].id, ["gemini"], customer),
  ).rejects.toThrow();
  expect(explore).not.toHaveBeenCalled();
});
it("releases the active run if collection fails", async () => {
  const config = configuration();
  await repo.saveConfiguration(config);
  explore.mockRejectedValue(new Error("offline"));
  await expect(
    runOnePrompt("project", config.prompts[0].id, ["chatgpt"], customer),
  ).rejects.toThrow();
  expect(await repo.getActiveRun(config.tracker.id)).toBeNull();
  expect((await repo.listRuns("project"))[0].status).toBe("failed");
});
it("protects recent work and releases an abandoned lock without replaying it", async () => {
  const config = configuration();
  await repo.saveConfiguration(config);
  const promptId = config.prompts[0].id;
  const runId = crypto.randomUUID();
  await repo.createRun(
    {
      id: runId,
      trackerId: config.tracker.id,
      projectId: "project",
      trigger: "scheduled",
      status: "running",
      locationCode: 2840,
      languageCode: "en",
      createdAt: new Date().toISOString(),
    },
    [
      {
        id: crypto.randomUUID(),
        runId,
        promptId,
        engine: "chatgpt",
        branded: false,
      },
    ],
  );
  const run = () => runOnePrompt("project", promptId, ["chatgpt"], customer);
  await expect(run()).rejects.toThrow("already in progress");
  expect(explore).not.toHaveBeenCalled();
  await repo.updateActiveRun(runId, { createdAt: "2001-01-01T00:00:00.000Z" });
  explore.mockResolvedValue({ results: [] });
  await run();
  expect(explore).toHaveBeenCalledTimes(1);
  expect((await repo.getRun("project", runId))?.status).toBe("failed");
});
