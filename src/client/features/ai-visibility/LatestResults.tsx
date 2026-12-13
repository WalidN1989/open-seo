import { useInfiniteQuery } from "@tanstack/react-query";
import { trackingCitations } from "@/serverFunctions/ai-visibility";
import { AI_ENGINE_LABELS, type AiResults } from "@/shared/ai-visibility";
export function LatestResults({
  projectId,
  data,
  tab,
}: {
  projectId: string;
  data: AiResults;
  tab: "Competitors" | "Citations";
}) {
  if (!data.run) return null;
  if (tab === "Citations")
    return <Sources projectId={projectId} runId={data.run.id} />;
  const total = data.summaries.reduce((n, b) => n + b.mentions, 0);
  const engines = [...new Set(data.rows.map((r) => r.engine))];
  return (
    <section className="mt-5 space-y-3">
      <h3 className="font-semibold">
        Latest check · {new Date(data.run.createdAt).toLocaleString()}
      </h3>
      <p className="text-sm">
        {data.coverage.completed} of {data.coverage.expected} answered ·{" "}
        {data.coverage.failed} failed · {data.coverage.noAnswer} empty
      </p>
      {data.rows[0]?.branded && (
        <p className="text-sm">
          This prompt contains your brand. It is excluded from the neutral
          trend.
        </p>
      )}
      <div className="overflow-x-auto">
        <table className="table table-sm">
          <thead>
            <tr>
              <th>Brand</th>
              <th>Share of voice</th>
              <th>Mentioned</th>
              <th>Cited</th>
              <th>Avg. position</th>
              {engines.map((engine) => (
                <th key={engine}>{AI_ENGINE_LABELS[engine]}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {data.summaries.map((b) => (
              <tr key={b.domain} className={b.own ? "av-own" : ""}>
                <th>
                  {b.name}
                  {b.own ? " (you)" : ""}
                </th>
                <td>
                  <progress
                    className="progress progress-primary w-24 mr-3"
                    value={b.mentions}
                    max={total || 1}
                  />
                  {total ? Math.round((b.mentions * 100) / total) + "%" : "–"}
                </td>
                <td>
                  {b.mentions}/{b.answers}
                </td>
                <td>
                  {b.citations}/{b.answers}
                </td>
                <td>
                  {b.positionCount
                    ? (b.positionTotal / b.positionCount).toFixed(1)
                    : "–"}
                </td>
                {engines.map((engine) => {
                  const answers = data.rows.filter(
                    (r) => r.engine === engine && r.answerStatus === "answered",
                  );
                  const mentioned = answers.filter((r) =>
                    r.brands.some(
                      (brand) => brand.domain === b.domain && brand.mentioned,
                    ),
                  ).length;
                  const rate = answers.length
                    ? Math.round((100 * mentioned) / answers.length)
                    : null;
                  return (
                    <td key={engine}>
                      <span
                        className="av-model-rate"
                        title={
                          mentioned +
                          " of " +
                          answers.length +
                          " answers mentioned " +
                          b.name
                        }
                        style={{
                          backgroundColor:
                            "color-mix(in srgb, var(--o-accent-line) " +
                            (rate ?? 0) * 0.24 +
                            "%, transparent)",
                        }}
                      >
                        {rate === null ? "—" : rate + "%"}
                      </span>
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {data.rows.map((r) => (
        <div
          key={r.id}
          className="flex flex-wrap justify-between gap-3 text-sm [overflow-wrap:anywhere]"
        >
          <span>
            {AI_ENGINE_LABELS[r.engine]} · {r.prompt}
          </span>
          <span>
            {r.answerStatus === "answered"
              ? r.citationCount + " citations"
              : r.answerStatus === "no_answer"
                ? "No answer"
                : r.status}
          </span>
        </div>
      ))}
    </section>
  );
}

function Sources({ projectId, runId }: { projectId: string; runId: string }) {
  const query = useInfiniteQuery({
    queryKey: ["trackingCitations", projectId, runId],
    initialPageParam: "",
    queryFn: ({ pageParam }) =>
      trackingCitations({
        data: { projectId, runId, cursor: pageParam || undefined },
      }),
    getNextPageParam: (p) => p.nextCursor,
    retry: false,
  });
  const rows = query.data?.pages.flatMap((p) => p.rows) ?? [];
  return (
    <section className="overflow-x-auto mt-4">
      <h3 className="font-medium">Cited domains · Latest check</h3>
      {query.isPending ? (
        <p role="status">Loading citations…</p>
      ) : rows.length ? (
        <table className="table table-sm">
          <thead>
            <tr>
              <th>Domain</th>
              <th>Ownership</th>
              <th>Answers</th>
              <th>AI models</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.key}>
                <th>{r.domain}</th>
                <td>{r.ownership}</td>
                <td>{r.answerCount}</td>
                <td>
                  {r.engines.map((m) => AI_ENGINE_LABELS[m.engine]).join(", ")}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        !query.isError && (
          <p className="av-empty">No citations in this check.</p>
        )
      )}
      {query.isError && (
        <button className="btn btn-sm" onClick={() => void query.refetch()}>
          Retry citations
        </button>
      )}
      {query.hasNextPage && (
        <button
          disabled={query.isFetchingNextPage}
          className="btn btn-sm"
          onClick={() => void query.fetchNextPage()}
        >
          More domains
        </button>
      )}
    </section>
  );
}
