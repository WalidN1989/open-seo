import { useQuery } from "@tanstack/react-query";
import { latestTrackingResults } from "@/serverFunctions/ai-visibility";
import { AI_ENGINE_LABELS } from "@/shared/ai-visibility";

export function LatestResults({ projectId }: { projectId: string }) {
  const { data, isError, refetch } = useQuery({
    queryKey: ["latestTrackingResults", projectId],
    queryFn: () => latestTrackingResults({ data: { projectId } }),
    retry: false,
  });
  if (isError)
    return (
      <button
        type="button"
        className="btn btn-sm"
        onClick={() => void refetch()}
      >
        Retry latest results
      </button>
    );
  if (!data?.run) return null;
  const total = data.summaries.reduce((n, b) => n + b.mentions, 0);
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
              <th>Share of mentions</th>
              <th>Mentioned</th>
              <th>Cited</th>
              <th>Avg. position</th>
            </tr>
          </thead>
          <tbody>
            {data.summaries.map((b) => (
              <tr key={b.domain}>
                <th>
                  {b.name}
                  {b.own ? " (you)" : ""}
                </th>
                <td>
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
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {data.rows.map((r) => (
        <div key={r.id} className="flex justify-between gap-3 text-sm">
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
