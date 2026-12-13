import { useMutation } from "@tanstack/react-query";
import { localGrid } from "@/serverFunctions/ai-search";
import { getStandardErrorMessage } from "@/client/lib/error-messages";
import { useState } from "react";
export function LocalSeo({ projectId }: { projectId: string }) {
  const [size, setSize] = useState<3 | 5>(3);
  const scan = useMutation({
    mutationFn: (data: Parameters<typeof localGrid>[0]["data"]) =>
      localGrid({ data }),
    retry: false,
  });
  const result = scan.data;
  return (
    <section className="space-y-5">
      <h1 className="text-2xl font-semibold">Local SEO</h1>
      <p>
        Check Google Maps mobile rankings around a storefront. Matches the first
        listing containing the business name. Use the full name to avoid similar
        listings.
      </p>
      <form
        className="grid gap-4 rounded-xl border border-base-300 bg-base-100 p-5 sm:grid-cols-2 lg:grid-cols-3"
        onSubmit={(e) => {
          e.preventDefault();
          const f = new FormData(e.currentTarget);
          const name = f.get("name");
          const keyword = f.get("keyword");
          if (
            typeof name !== "string" ||
            typeof keyword !== "string" ||
            !name.trim() ||
            !keyword.trim()
          )
            return;
          if (
            scan.isPending ||
            !window.confirm(
              "Run " +
                size * size +
                " paid Google Maps searches? Failed points may still incur charges.",
            )
          )
            return;
          scan.mutate({
            projectId,
            name: name.trim(),
            keyword: keyword.trim(),
            center: {
              latitude: Number(f.get("latitude")),
              longitude: Number(f.get("longitude")),
            },
            spacingKm: Number(f.get("spacing")),
            gridSize: size,
          });
        }}
      >
        <label>
          Business name
          <input
            className="input mt-1 w-full"
            required
            maxLength={200}
            name="name"
          />
        </label>
        <label>
          Search keyword
          <input
            className="input mt-1 w-full"
            required
            maxLength={120}
            name="keyword"
          />
        </label>
        <label>
          Grid size
          <select
            className="select mt-1 w-full"
            value={size}
            onChange={(e) => setSize(e.target.value === "5" ? 5 : 3)}
          >
            <option value="3">3 × 3</option>
            <option value="5">5 × 5</option>
          </select>
        </label>
        <label>
          Latitude
          <input
            className="input mt-1 w-full"
            required
            type="number"
            step="any"
            min="-85"
            max="85"
            name="latitude"
          />
        </label>
        <label>
          Longitude
          <input
            className="input mt-1 w-full"
            required
            type="number"
            step="any"
            min="-178"
            max="178"
            name="longitude"
          />
        </label>
        <label>
          Spacing (km)
          <input
            className="input mt-1 w-full"
            required
            type="number"
            step="any"
            min="0.25"
            max="10"
            name="spacing"
            defaultValue="2"
          />
        </label>
        <button className="btn btn-primary" disabled={scan.isPending}>
          {scan.isPending
            ? "Checking…"
            : "Run " + size * size + " paid searches"}
        </button>
      </form>
      {scan.error && <p role="alert">{getStandardErrorMessage(scan.error)}</p>}
      {result && (
        <article className="rounded-xl border border-base-300 bg-base-100 p-5 space-y-4">
          <h2 className="font-semibold">
            {scan.variables.keyword} ·{" "}
            {result.matchedBusiness?.title ?? scan.variables.name} ·{" "}
            {result.spacingKm} km spacing
          </h2>
          <p>
            Ranked at {result.summary.pointsFound} of{" "}
            {result.grid.filter((p) => !p.error).length} successful points · Top
            3 at {result.summary.top3Count} · Average where ranked{" "}
            {result.summary.averageRank ?? "—"}
          </p>
          <p className="text-sm">
            North ↑ · Top 20 checked · — means no match. Select a point for
            details.
          </p>
          <div
            className="grid gap-2 max-w-2xl"
            style={{
              gridTemplateColumns:
                "repeat(" + result.gridSize + ",minmax(0,1fr))",
            }}
          >
            {result.grid.map((p) => (
              <details
                key={p.row + "-" + p.col}
                className="rounded-lg bg-base-200 text-xs overflow-auto"
              >
                <summary
                  className={
                    "cursor-pointer rounded-lg py-4 text-center font-semibold " +
                    (p.error
                      ? "bg-error/20"
                      : p.rank === null
                        ? ""
                        : p.rank <= 3
                          ? "bg-success/25"
                          : p.rank <= 10
                            ? "bg-info/20"
                            : "bg-warning/20")
                  }
                >
                  {p.error ? "Error" : (p.rank ?? "—")}
                </summary>
                <p className="p-2">
                  {p.latitude}, {p.longitude} ·{" "}
                  {p.error
                    ? "Search failed"
                    : (p.resultsCount ?? 0) +
                      " results · First listing " +
                      (p.topResult?.title ?? "—")}
                </p>
              </details>
            ))}
          </div>
        </article>
      )}
    </section>
  );
}
