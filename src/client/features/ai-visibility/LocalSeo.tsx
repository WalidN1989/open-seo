import {
  useMutation,
  useQuery,
  useQueryClient,
  useInfiniteQuery,
} from "@tanstack/react-query";
import {
  localGrid,
  gridHistory,
  gridDetail,
} from "@/serverFunctions/ai-search";
import { getStandardErrorMessage } from "@/client/lib/error-messages";
import { useState } from "react";
export function LocalSeo({ projectId }: { projectId: string }) {
  const [size, setSize] = useState<3 | 5>(3);
  const client = useQueryClient();
  const [selected, setSelected] = useState("");
  const queryKey = ["localHistory", projectId];
  const history = useInfiniteQuery({
    queryKey,
    initialPageParam: "",
    queryFn: ({ pageParam }) =>
      gridHistory({ data: { projectId, before: pageParam || undefined } }),
    getNextPageParam: (rows) =>
      rows.length === 20 ? rows.at(-1)?.createdAt : undefined,
    retry: false,
  });
  const detail = useQuery({
    queryKey: ["localGrid", projectId, selected],
    enabled: Boolean(selected),
    queryFn: () => gridDetail({ data: { projectId, id: selected } }),
    retry: false,
  });
  const scan = useMutation({
    mutationFn: (data: Parameters<typeof localGrid>[0]["data"]) =>
      localGrid({ data }),
    retry: false,
    onSuccess: () => {
      setPointIndex(null);
      setSelected("");
      return client.invalidateQueries({ queryKey });
    },
  });
  const [pointIndex, setPointIndex] = useState<number | null>(null);
  const result = selected ? detail.data : scan.data;
  const point = result?.grid[pointIndex ?? Math.floor(result.grid.length / 2)];
  return (
    <section className="space-y-5 optic-local">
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
      {scan.data && !scan.data.saved && (
        <p role="alert">
          This grid could not be saved. Running the search again costs credits.
        </p>
      )}
      <div className={result ? "optic-local-layout" : ""}>
        <section className="optic-report p-4 space-y-3">
          <h2 className="font-semibold">Scan history</h2>
          <p className="text-sm">
            Open a previous grid without spending credits. Only new scans are
            saved.
          </p>
          <div className="flex gap-2 flex-wrap">
            {history.data?.pages.flat().map((item) => (
              <button
                key={item.id}
                type="button"
                aria-pressed={item.id === selected}
                className="optic-history-row"
                onClick={() => {
                  setPointIndex(null);
                  setSelected(item.id);
                }}
              >
                <strong>{item.keyword}</strong>
                <span>
                  {item.name} · {item.gridSize}×{item.gridSize}
                </span>
                <time dateTime={item.createdAt}>
                  {new Date(item.createdAt).toLocaleString()}
                </time>
              </button>
            ))}
            {history.hasNextPage && (
              <button
                className="btn btn-sm"
                disabled={history.isFetchingNextPage}
                onClick={() => void history.fetchNextPage()}
              >
                Older scans
              </button>
            )}
            {history.isError && (
              <button
                className="btn btn-sm"
                onClick={() => void history.refetch()}
              >
                Retry history
              </button>
            )}
            {history.data?.pages[0]?.length === 0 && (
              <span>No saved grids yet.</span>
            )}
          </div>
          {selected && detail.isPending && (
            <p role="status">Loading saved grid…</p>
          )}
          {selected && (detail.isError || detail.data === null) && (
            <p role="alert">Saved grid unavailable.</p>
          )}
        </section>
        {result && (
          <article className="optic-report p-4 space-y-4">
            <h2 className="font-semibold">
              {result.keyword} · {result.matchedBusiness?.title ?? result.name}{" "}
              · {result.spacingKm} km spacing
            </h2>
            <dl className="optic-grid-stats">
              <div>
                <dt>Ranked points</dt>
                <dd>
                  {result.summary.pointsFound} /{" "}
                  {result.grid.filter((p) => !p.error).length}
                </dd>
              </div>
              <div>
                <dt>Top 3</dt>
                <dd>{result.summary.top3Count}</dd>
              </div>
              <div>
                <dt>Avg. rank</dt>
                <dd>{result.summary.averageRank ?? "—"}</dd>
              </div>
            </dl>
            <p className="text-xs">
              North ↑ · Top 20 results · — No match · ! Search failed
            </p>
            <div
              className="optic-grid-map"
              style={{
                gridTemplateColumns:
                  "repeat(" + result.gridSize + ",minmax(0,1fr))",
              }}
            >
              {result.grid.map((p, i) => (
                <button
                  key={i}
                  type="button"
                  aria-label={
                    "Row " +
                    (p.row + 1) +
                    ", column " +
                    (p.col + 1) +
                    ", " +
                    (p.error
                      ? "failed"
                      : p.rank === null
                        ? "no match"
                        : "rank " + p.rank)
                  }
                  aria-pressed={point === p}
                  data-rank={
                    p.error
                      ? "failed"
                      : p.rank === null
                        ? "none"
                        : p.rank <= 3
                          ? "top"
                          : p.rank <= 10
                            ? "mid"
                            : "low"
                  }
                  onClick={() => setPointIndex(i)}
                >
                  {p.error ? "!" : (p.rank ?? "—")}
                </button>
              ))}
            </div>
            {point && (
              <div
                aria-live="polite"
                className="rounded-lg bg-base-200 p-3 space-y-1"
              >
                <strong>
                  {point.error
                    ? "Search failed"
                    : point.rank === null
                      ? "No match"
                      : "Rank " + point.rank}
                </strong>
                <p>
                  {point.latitude}, {point.longitude}
                </p>
                {!point.error && (
                  <p>
                    {point.resultsCount ?? 0} results · First listing{" "}
                    {point.topResult?.title ?? "—"}
                  </p>
                )}
              </div>
            )}
          </article>
        )}
      </div>
    </section>
  );
}
