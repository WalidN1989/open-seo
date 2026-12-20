import { expect, it } from "vitest";
import { getProjectNavGroups, getConnectNavGroup } from "./items";
it("keeps AI Visibility and Local SEO in each project without replacing Connect", () => {
  for (const projectId of ["period-lk", "digital-urgency-aus"]) {
    const groups = getProjectNavGroups(projectId);
    const labels = (label: string) =>
      groups.find((g) => g.label === label)?.items.map((i) => i.label);
    expect(labels("AI Visibility")).toEqual([
      "Prompt Research",
      "Prompt Explorer",
      "Prompt Tracking",
    ]);
    expect(labels("My Site")).toEqual([
      "GSC Insights",
      "Rank Tracking",
      "Local SEO",
      "Saved Keywords",
      "Research Hub",
      "Site Audit",
    ]);
    expect(getConnectNavGroup(projectId).items.map((i) => i.label)).toEqual([
      "Business",
      "AI & MCP",
      "Performance",
    ]);
    const items = groups.flatMap((g) => g.items);
    expect(items.every((i) => i.params.projectId === projectId)).toBe(true);
    expect(new Set(items.map((i) => i.to)).size).toBe(items.length);
  }
});
import { usesSeoDesign } from "./items";
it("isolates the SEO shell from business and integration screens", () => {
  for (const path of [
    "modules",
    "modules/whatsapp",
    "modules/invoices",
    "settings/integrations",
    "performance",
    "ai",
    "sam",
    "local-seo-fake",
  ])
    expect(usesSeoDesign("/p/example/" + path)).toBe(false);
  for (const path of [
    "",
    "ai-visibility",
    "local-seo",
    "search-performance",
    "backlinks",
    "audit/123",
  ])
    expect(usesSeoDesign("/p/example/" + path)).toBe(true);
});
it("offers agency setup and context only to non-client users", () => {
  const tools = (agency: boolean) =>
    getProjectNavGroups("project", agency)
      .find((g) => g.label === "AI Tools")
      ?.items.map((i) => i.label);
  expect(tools(true)).toEqual(["Reports", "Context", "Agent setup"]);
  expect(tools(false)).toEqual(["Reports"]);
});
