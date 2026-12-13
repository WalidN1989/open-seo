import { expect, it, vi } from "vitest";
import { crawlPage } from "./site-audit-workflow-helpers";

it("reads headings and links after more than 1 MiB of inline styles", async () => {
  const css = ".item{color:red}".repeat(80000);
  const html = `<html><head><style>${css}</style></head><body><h1>Home</h1><a href="/news">News</a></body></html>`;
  vi.stubGlobal(
    "fetch",
    vi
      .fn()
      .mockResolvedValue(
        new Response(html, { headers: { "content-type": "text/html" } }),
      ),
  );
  try {
    const page = await crawlPage("https://example.com/", 0, false);
    expect(page.h1Count).toBe(1);
    expect(page.links).toHaveLength(1);
  } finally {
    vi.unstubAllGlobals();
  }
});
