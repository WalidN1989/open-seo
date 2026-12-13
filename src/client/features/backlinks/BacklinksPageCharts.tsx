import { useState } from "react";
import type { BacklinksOverviewData } from "./backlinksPageTypes";
import { GrowthChart, NewLostChart } from "./optic/Charts";
import "./optic/charts.css";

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
    <div className="o-area-backlinks">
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
      <GrowthChart trends={data} metric={metric} label={labels[metric]} />
    </div>
  );
}

export function BacklinksNewLostChart({
  data,
}: {
  data: BacklinksOverviewData["newLostTrends"];
}) {
  const [domains, setDomains] = useState(false);
  return (
    <div className="o-area-backlinks">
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
      <NewLostChart rows={data} grain={domains ? "domains" : "links"} />
      <div className="flex gap-4 text-xs">
        <span className="text-blue-600">+ Won</span>
        <span className="text-orange-600">− Lost</span>
      </div>
    </div>
  );
}
