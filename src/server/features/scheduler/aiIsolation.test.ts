import { it, expect, vi } from "vitest";
import { handleInternalCronRequest } from "./handler";
const mocks = vi.hoisted(() => ({
  collect: vi.fn().mockResolvedValue(false),
  business: vi.fn(),
  auth: vi.fn(),
}));
vi.mock("@/server/lib/internal-secret", () => ({
  authorizedByInternalSecret: mocks.auth,
}));
vi.mock("./jobs", () => ({ registerBusinessCronJobs: mocks.business }));
vi.mock("./registry", () => ({ runCronTier: mocks.business }));
vi.mock("../ai-visibility/services/schedules", () => ({
  collectDue: mocks.collect,
}));
it("never dispatches business jobs or unauthorised AI collection", async () => {
  const tick = () =>
    handleInternalCronRequest(
      new Request("https://example.com/api/internal/cron?tier=ai-prompts", {
        method: "POST",
      }),
      vi.fn<() => Env>()(),
    );
  mocks.auth.mockResolvedValueOnce(false).mockResolvedValueOnce(true);
  expect((await tick()).status).toBe(401);
  expect(mocks.collect).not.toHaveBeenCalled();
  expect((await tick()).status).toBe(200);
  expect(mocks.collect).toHaveBeenCalledTimes(1);
  expect(mocks.business).not.toHaveBeenCalled();
});
