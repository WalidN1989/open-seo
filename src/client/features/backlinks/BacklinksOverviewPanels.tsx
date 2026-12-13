import { Link } from "@tanstack/react-router";
import { ArrowLeft } from "lucide-react";
import { RESEARCH_SCOPE_LABELS } from "@/shared/researchScope";
import { HeaderHelpLabel } from "@/client/features/keywords/components";
import {
  BacklinksNewLostChart,
  BacklinksTrendChart,
} from "./BacklinksPageCharts";
import type { BacklinksOverviewData } from "./backlinksPageTypes";
import { formatRelativeTimestamp } from "./backlinksPageUtils";

type SummaryStat = { label: string; value: string; description: string };

export function BacklinksOverviewPanels({
  projectId,
  data,
  summaryStats,
}: {
  projectId: string;
  data: BacklinksOverviewData;
  summaryStats: SummaryStat[];
}) {
  return (
    <>
      <div>
        <Link
          to="/p/$projectId/backlinks"
          params={{ projectId }}
          search={{
            target: undefined,
            scope: undefined,
            tab: undefined,
            page: undefined,
            size: undefined,
            sort: undefined,
            order: undefined,
          }}
          replace
          className="btn btn-ghost btn-sm gap-2 px-0 text-base-content/70 hover:bg-transparent"
        >
          <ArrowLeft className="size-4" />
          Recent searches
        </Link>
      </div>
      <div className="flex flex-wrap items-center gap-2 text-sm text-base-content/65">
        <span className="badge badge-outline">
          {RESEARCH_SCOPE_LABELS[data.scope]}
        </span>
        <span>Target: {data.displayTarget}</span>
        <span>-</span>
        <span>Updated {formatRelativeTimestamp(data.fetchedAt)}</span>
        {/* history/live can't exclude subdomains, so say so rather than imply
            the charts match the domain-scoped totals. */}
        {data.scope === "domain" ? (
          <span>- Trends include subdomains</span>
        ) : null}
      </div>
      <OverviewGrid data={data} summaryStats={summaryStats} />
      {data.scope === "exact_url" ? (
        <div className="alert alert-info">
          <span>
            Showing backlinks for this exact page. Switch the scope to Domain or
            Subdomains for site-wide results — trend charts need one of those.
          </span>
        </div>
      ) : null}
      {data.scope === "subfolder" ? (
        <div className="alert alert-info">
          <span>
            Showing backlinks pointing into this subfolder. Counts come from
            filtered backlink totals; rank, trends, and the referring-domains
            breakdown need Domain or Subdomains scope.
          </span>
        </div>
      ) : null}
    </>
  );
}

function OverviewGrid({
  data,
  summaryStats,
}: {
  data: BacklinksOverviewData;
  summaryStats: SummaryStat[];
}) {
  // Trend charts need history/live, which only takes a whole hostname.
  const domainScope = data.scope === "domain" || data.scope === "subdomains";

  return (
    <section
      className={
        domainScope ? "optic-backlink-report optic-report" : "optic-report"
      }
    >
      <div className="min-w-0">
        <div className="grid grid-cols-2 gap-4 p-5 xl:grid-cols-4">
          {summaryStats.map((item) => (
            <div key={item.label}>
              <div className="text-xs text-base-content/70">
                <HeaderHelpLabel
                  label={item.label}
                  helpText={item.description}
                />
              </div>
              <p className="text-2xl font-semibold">{item.value}</p>
            </div>
          ))}
        </div>
        {domainScope && (
          <TrendCard title="Growth" description="Last 12 months">
            <BacklinksTrendChart data={data.trends} />
          </TrendCard>
        )}
      </div>
      {domainScope && (
        <TrendCard title="Won and lost" description="Monthly changes">
          <BacklinksNewLostChart data={data.newLostTrends} />
        </TrendCard>
      )}
    </section>
  );
}

function TrendCard({
  children,
  description,
  title,
}: {
  children: React.ReactNode;
  description: string;
  title: string;
}) {
  return (
    <div className="min-w-0">
      <div className="space-y-3 p-5">
        <div>
          <h2 className="text-sm font-medium">{title}</h2>
          <p className="text-xs text-base-content/55">{description}</p>
        </div>
        {children}
      </div>
    </div>
  );
}
