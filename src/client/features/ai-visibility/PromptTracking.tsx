import { TrackingSettings } from "./TrackingSettings";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { getAiTrend } from "@/serverFunctions/ai-visibility";
import { AI_ENGINE_LABELS } from "@/shared/ai-visibility";
import { VisibilityChart, trendPoints } from "./VisibilityChart";
import "./trend.css";

function percent(value: number | null) {
  return value === null ? "–" : value.toFixed(1) + "%";
}
export function PromptTracking({ projectId }: { projectId: string }) {
  const [days, setDays] = useState<7 | 28 | 90>(28);
  const [open, setOpen] = useState(false);
  const query = useQuery({
    queryKey: ["aiTrend", projectId, days],
    queryFn: () => getAiTrend({ data: { projectId, days } }),
    enabled: open,
    retry: false,
  });
  const trend = query.data;
  const points = trend ? trendPoints(trend) : [];
  return (
    <details
      className="o-area-ai-visibility rounded-xl border border-base-300 bg-base-100 p-4"
      onToggle={(event) => setOpen(event.currentTarget.open)}
    >
      <summary className="cursor-pointer font-semibold">
        Prompt Tracking
      </summary>
      <div className="mt-4 flex flex-wrap items-center justify-between gap-2">
        <span className="text-sm">Visibility over time</span>
        <div className="join">
          {([7, 28, 90] as const).map((n) => (
            <button
              type="button"
              key={n}
              aria-pressed={days === n}
              className={`btn btn-xs join-item ${days === n ? "btn-active" : ""}`}
              onClick={() => setDays(n)}
            >
              {n} days
            </button>
          ))}
        </div>
      </div>
      {query.isError ? (
        <button
          type="button"
          className="btn btn-sm"
          onClick={() => void query.refetch()}
        >
          Unable to load tracking history. Retry
        </button>
      ) : !trend ? (
        <p role="status">Loading history…</p>
      ) : points.length === 0 ? (
        <p className="py-4 text-sm">
          No tracking runs in this period. Prompt Explorer searches are recorded
          separately.
        </p>
      ) : (
        <div className="mt-4 grid gap-6 lg:grid-cols-[2fr_1fr]">
          <div className="min-w-0">
            <div className="flex flex-wrap gap-6 text-sm">
              <span className="av-key">
                Brand mentions <b>{percent(trend.mentions.current)}</b>
              </span>
              <span className="av-key citations">
                Owned citations <b>{percent(trend.citations.current)}</b>
              </span>
            </div>
            <VisibilityChart points={points} />
          </div>
          <table className="table table-sm">
            <thead>
              <tr>
                <th>AI model</th>
                <th>Mentions</th>
                <th>Citations</th>
              </tr>
            </thead>
            <tbody>
              {trend.engines.map((e) => (
                <tr key={e.engine}>
                  <th>{AI_ENGINE_LABELS[e.engine]}</th>
                  <td>{percent(e.mentions.current)}</td>
                  <td>{percent(e.citations.current)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {open && <TrackingSettings key={projectId} projectId={projectId} />}
    </details>
  );
}
