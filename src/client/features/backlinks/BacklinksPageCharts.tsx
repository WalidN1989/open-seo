import { useEffect, useRef, useState } from "react";
import {
  CartesianGrid,
  Legend,
  Bar,
  BarChart,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import type { BacklinksOverviewData } from "./backlinksPageTypes";
import {
  formatCompactDate,
  formatMonthLabel,
  formatTooltipValue,
} from "./backlinksPageUtils";

export function BacklinksTrendChart({
  data,
}: {
  data: BacklinksOverviewData["trends"];
}) {
  const [metric, setMetric] = useState<
    "referringDomains" | "backlinks" | "rank"
  >("referringDomains");
  const labels = {
    referringDomains: "Referring domains",
    backlinks: "Backlinks",
    rank: "Authority",
  };
  return (
    <>
      <div
        className="join flex flex-wrap"
        role="group"
        aria-label="Growth metric"
      >
        {(["referringDomains", "backlinks", "rank"] as const).map((key) => (
          <button
            type="button"
            key={key}
            aria-pressed={metric === key}
            className={`btn btn-xs join-item ${metric === key ? "btn-active" : ""}`}
            onClick={() => setMetric(key)}
          >
            {labels[key]}
          </button>
        ))}
      </div>
      <HistoryChart
        label={labels[metric]}
        points={data.map((row) => ({ date: row.date, value: row[metric] }))}
      />
    </>
  );
}

export function BacklinksNewLostChart({
  data,
}: {
  data: BacklinksOverviewData["newLostTrends"];
}) {
  const [domains, setDomains] = useState(false);
  return (
    <>
      <div className="join" role="group" aria-label="Won and lost metric">
        {[false, true].map((d) => (
          <button
            type="button"
            key={String(d)}
            aria-pressed={domains === d}
            className={`btn btn-xs join-item ${domains === d ? "btn-active" : ""}`}
            onClick={() => setDomains(d)}
          >
            {d ? "Domains" : "Links"}
          </button>
        ))}
      </div>
      <HistoryChart
        changes
        label={domains ? "Domains" : "Links"}
        points={data.map((row) => {
          const lost = domains ? row.lostReferringDomains : row.lostBacklinks;
          return {
            date: row.date,
            value: domains ? row.newReferringDomains : row.newBacklinks,
            lost: lost == null ? null : -Math.abs(lost),
          };
        })}
      />
    </>
  );
}

function HistoryChart({
  label,
  points,
  changes = false,
}: {
  label: string;
  changes?: boolean;
  points: { date: string; value: number | null; lost?: number | null }[];
}) {
  const { containerRef, chartWidth } = useChartWidth();
  return (
    <div
      ref={containerRef}
      className="h-56 min-w-0"
      role="group"
      aria-label={changes ? label + " won and lost" : label + " growth"}
    >
      {!points.some((p) => p.value != null || p.lost != null) ? (
        <EmptyChartState />
      ) : chartWidth > 0 ? (
        <BarChart
          width={chartWidth}
          height={224}
          data={points}
          stackOffset="sign"
          margin={{ left: 0, right: 8, top: 12, bottom: 0 }}
        >
          <CartesianGrid
            vertical={false}
            stroke="currentColor"
            opacity={0.09}
          />
          <XAxis
            dataKey="date"
            tickFormatter={formatChartTick}
            minTickGap={12}
            tickLine={false}
            axisLine={false}
            fontSize={11}
          />
          <YAxis
            width={54}
            tickFormatter={formatAxisValue}
            fontSize={11}
            tickLine={false}
            axisLine={false}
          />
          <Tooltip
            formatter={formatTooltipValue}
            labelFormatter={formatChartLabel}
          />
          {changes && <Legend />}
          <Bar
            stackId="history"
            dataKey="value"
            name={changes ? "Won" : label}
            fill={changes ? "#4787ed" : "#efb329"}
            radius={[4, 4, 0, 0]}
            maxBarSize={42}
          />
          {changes && (
            <Bar
              stackId="history"
              dataKey="lost"
              name="Lost"
              fill="#e98222"
              radius={[4, 4, 0, 0]}
              maxBarSize={42}
            />
          )}
        </BarChart>
      ) : null}
    </div>
  );
}

function useChartWidth() {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [chartWidth, setChartWidth] = useState(0);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) {
      return;
    }

    const updateWidth = () => {
      setChartWidth(container.clientWidth);
    };

    updateWidth();

    const observer = new ResizeObserver(updateWidth);
    observer.observe(container);

    return () => {
      observer.disconnect();
    };
  }, []);

  return { containerRef, chartWidth };
}

function EmptyChartState() {
  return (
    <div className="flex h-56 items-center justify-center rounded-xl border border-dashed border-base-300 text-sm text-base-content/55">
      Not enough historical data yet.
    </div>
  );
}

function formatAxisValue(value: unknown): string {
  if (typeof value !== "number") return "";
  if (value < 0) return "−" + formatAxisValue(-value);
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(1)}M`;
  if (value >= 1_000) return `${(value / 1_000).toFixed(0)}K`;
  return String(value);
}

function formatChartTick(value: unknown) {
  return typeof value === "string" ? formatMonthLabel(value) : "";
}

function formatChartLabel(value: unknown) {
  return typeof value === "string" ? formatCompactDate(value) : "";
}
