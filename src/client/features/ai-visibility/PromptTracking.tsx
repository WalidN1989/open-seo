import { TrackingSettings } from "./TrackingSettings";
import { LatestResults } from "./LatestResults";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  getAiTrend,
  latestTrackingResults,
} from "@/serverFunctions/ai-visibility";
import { AI_ENGINE_LABELS, type AiTrendMetric } from "@/shared/ai-visibility";
import { VisibilityChart, trendPoints } from "./VisibilityChart";
import "./trend.css";
function percent(value: number | null) {
  return value === null ? "—" : Number(value.toFixed(1)) + "%";
}
function Change({ value }: { value: number | null }) {
  if (value === null) return null;
  return (
    <small
      className={value > 0 ? "text-success" : value < 0 ? "text-error" : ""}
    >
      {value > 0 ? "+" : ""}
      {Number(value.toFixed(1))} pts
    </small>
  );
}
function Rate({ metric, label }: { metric: AiTrendMetric; label: string }) {
  return (
    <div>
      <dt>{label}</dt>
      <dd>
        {percent(metric.current)} <Change value={metric.change} />
      </dd>
    </div>
  );
}
function Bar({
  metric,
  citation = false,
}: {
  metric: AiTrendMetric;
  citation?: boolean;
}) {
  return (
    <div
      className="av-meter"
      aria-label={citation ? "Owned citations" : "Brand mentions"}
    >
      <span>
        <i
          style={{
            width: percent(metric.current ?? 0),
            background: citation ? "var(--av-citation)" : "var(--av-mention)",
          }}
        />
      </span>
      <b>{percent(metric.current)}</b>
      <Change value={metric.change} />
    </div>
  );
}
export function PromptTracking({ projectId }: { projectId: string }) {
  const [days, setDays] = useState<7 | 28 | 90>(28);
  const [tab, setTab] = useState<"Prompts" | "Competitors" | "Citations">(
    "Prompts",
  );
  const query = useQuery({
    queryKey: ["aiTrend", projectId, days],
    queryFn: () => getAiTrend({ data: { projectId, days } }),
    retry: false,
  });
  const latest = useQuery({
    queryKey: ["latestTrackingResults", projectId],
    queryFn: () => latestTrackingResults({ data: { projectId } }),
    retry: false,
  });
  const trend = query.data;
  const points = trend ? trendPoints(trend) : [];
  const brands = latest.data?.summaries ?? [];
  const total = brands.reduce((n, b) => n + b.mentions, 0);
  const own = brands.find((b) => b.own);
  return (
    <section className="o-area-ai-visibility space-y-4">
      <header className="flex flex-wrap justify-between items-center gap-3">
        <div>
          <h1 className="font-semibold">Prompt Tracking</h1>
          <p className="mt-1 text-xs text-base-content/70">
            {latest.data?.run
              ? "Last check · " +
                new Date(latest.data.run.createdAt).toLocaleString()
              : "Track brand mentions and citations across AI models."}
          </p>
        </div>
        <button
          className="btn btn-sm"
          type="button"
          onClick={() => {
            setTab("Prompts");
            requestAnimationFrame(() =>
              document
                .getElementById("av-settings")
                ?.scrollIntoView({ block: "nearest" }),
            );
          }}
        >
          Tracking settings
        </button>
      </header>
      <section className="optic-report av-overview">
        <div className="min-w-0 p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-semibold text-sm">Visibility over time</h2>
            <div
              className="optic-segment"
              role="group"
              aria-label="Tracking period"
            >
              {([7, 28, 90] as const).map((n) => (
                <button
                  type="button"
                  key={n}
                  aria-pressed={days === n}
                  onClick={() => setDays(n)}
                >
                  {n} days
                </button>
              ))}
            </div>
          </div>
          {query.isError ? (
            <button className="btn btn-sm" onClick={() => void query.refetch()}>
              Retry tracking history
            </button>
          ) : !trend ? (
            <p role="status">Loading history…</p>
          ) : (
            <>
              <dl className="av-metrics">
                <Rate label="Brand mentions" metric={trend.mentions} />
                <Rate label="Owned citations" metric={trend.citations} />
                <div>
                  <dt>Share of voice</dt>
                  <dd>
                    {percent(
                      own && total ? (100 * own.mentions) / total : null,
                    )}{" "}
                    <small>Latest check</small>
                  </dd>
                </div>
                <div>
                  <dt>Answers collected</dt>
                  <dd>
                    {trend.current.coverage.answered}{" "}
                    <small>of {trend.current.coverage.expected}</small>
                  </dd>
                </div>
              </dl>
              {points.length ? (
                <>
                  <div className="flex flex-wrap gap-4 text-xs">
                    <span className="av-key">Brand mentions</span>
                    <span className="av-key citations">Owned citations</span>
                  </div>
                  <VisibilityChart points={points} />
                </>
              ) : (
                <p className="av-empty">
                  No tracking runs in this period. Add a prompt below and choose
                  Run now or a schedule.
                </p>
              )}
            </>
          )}
        </div>
        <aside className="min-w-0 p-5">
          <h2 className="font-semibold text-sm">By AI model</h2>
          <div className="flex flex-wrap gap-3 text-xs mt-2">
            <span className="av-key">Mentions</span>
            <span className="av-key citations">Citations</span>
          </div>
          {trend?.engines.map((e) => (
            <div key={e.engine} className="av-engine">
              <h3>{AI_ENGINE_LABELS[e.engine]}</h3>
              <Bar metric={e.mentions} />
              <Bar metric={e.citations} citation />
            </div>
          ))}
          {trend && !trend.engines.length && (
            <p className="text-sm mt-4">
              Model comparisons appear after your first neutral prompt check.
            </p>
          )}
        </aside>
      </section>
      <section className="optic-report p-4" id="av-settings">
        <div
          className="optic-segment"
          role="group"
          aria-label="Tracking results"
        >
          {(["Prompts", "Competitors", "Citations"] as const).map((t) => (
            <button
              type="button"
              key={t}
              aria-pressed={tab === t}
              onClick={() => setTab(t)}
            >
              {t}
            </button>
          ))}
        </div>
        <div hidden={tab !== "Prompts"}>
          <TrackingSettings key={projectId} projectId={projectId} />
        </div>
        {latest.isError && (
          <button className="btn btn-sm" onClick={() => void latest.refetch()}>
            Retry latest results
          </button>
        )}
        {tab !== "Prompts" &&
          !latest.isError &&
          (latest.data?.run ? (
            <LatestResults projectId={projectId} data={latest.data} tab={tab} />
          ) : (
            <p className="av-empty">
              {latest.isPending
                ? "Loading results…"
                : "No tracking results yet."}
            </p>
          ))}
      </section>
    </section>
  );
}
