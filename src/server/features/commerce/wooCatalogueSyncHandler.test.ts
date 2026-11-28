import { expect, it, vi } from "vitest";

const settings = vi.hoisted(() => ({
  authorized: false,
  connectionId: "",
  sync: vi.fn(),
}));
vi.mock("@/server/lib/internal-secret", () => ({
  authorizedByInternalSecret: async () => settings.authorized,
}));
vi.mock("@/server/lib/runtime-env", () => ({
  getOptionalEnvValue: async () => settings.connectionId,
}));
vi.mock("./services/CatalogueSyncService", () => ({
  CatalogueSyncService: { runScheduledWooCatalogue: settings.sync },
}));
import { handleWooCatalogueSync } from "./wooCatalogueSyncHandler";

it("runs only the configured catalogue and requires the internal secret", async () => {
  const request = new Request(
    "https://test.example/api/internal/woocommerce-catalogue",
    {
      method: "POST",
      body: JSON.stringify({ connectionId: "untrusted connection" }),
    },
  );
  expect((await handleWooCatalogueSync(request)).status).toBe(401);
  settings.authorized = true;
  expect((await handleWooCatalogueSync(request)).status).toBe(404);
  expect(settings.sync).not.toHaveBeenCalled();
  settings.connectionId = "11111111-1111-4111-8111-111111111111";
  settings.sync.mockResolvedValue("queued");
  expect(await (await handleWooCatalogueSync(request)).json()).toEqual({
    status: "queued",
  });
  expect(settings.sync).toHaveBeenCalledExactlyOnceWith(settings.connectionId);
});
