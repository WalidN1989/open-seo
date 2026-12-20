import { useState, type ReactNode } from "react";
import { Plus } from "lucide-react";
import type { getHub } from "@/serverFunctions/researchHub";
import Papa from "papaparse";
import {
  trackCompetitor,
  untrackCompetitor,
} from "@/serverFunctions/competitors";
type Hub = Awaited<ReturnType<typeof getHub>>;
type Cell = string | number | null | ReactNode;
export const tabs = [
  "Suggestions",
  "Tracked",
  "Excluded",
  "Source rows",
  "Keywords",
  "Research history",
] as const;
export type Tab = (typeof tabs)[number];
function Table({ headers, rows }: { headers: string[]; rows: Cell[][] }) {
  const [page, setPage] = useState(0);
  const current = Math.min(page, Math.max(0, Math.ceil(rows.length / 30) - 1));
  if (!rows.length)
    return (
      <p className="p-6 text-sm text-base-content/60">
        No matching records in this view.
      </p>
    );
  return (
    <>
      <div className="max-h-[60vh] overflow-auto">
        <table className="table table-sm table-pin-rows">
          <thead>
            <tr>
              {headers.map((h, i) => (
                <th key={i}>{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.slice(current * 30, current * 30 + 30).map((row, i) => (
              <tr key={i}>
                {row.map((cell, j) => (
                  <td
                    className="max-w-sm whitespace-pre-wrap break-words"
                    key={j}
                  >
                    {cell ?? "—"}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="flex items-center gap-2 border-t border-base-300 p-3 text-xs">
        <span className="mr-auto">
          {current * 30 + 1}–{Math.min(rows.length, current * 30 + 30)} of{" "}
          {rows.length}
        </span>
        <button
          className="btn btn-xs"
          disabled={!current}
          onClick={() => setPage(current - 1)}
        >
          Previous
        </button>
        <button
          className="btn btn-xs"
          disabled={(current + 1) * 30 >= rows.length}
          onClick={() => setPage(current + 1)}
        >
          Next
        </button>
      </div>
    </>
  );
}
function link(url: string | null) {
  return url && /^https?:\/\//i.test(url) ? (
    <a
      className="link link-primary break-all"
      href={url}
      target="_blank"
      rel="noreferrer"
    >
      {url}
    </a>
  ) : (
    url
  );
}

export function ResearchTable({
  tab,
  q,
  data,
  original,
  projectId,
  busy,
  run,
  rule,
  go,
  suggestions,
  keywordRows,
  restore,
}: {
  tab: Tab;
  q: string;
  data: Hub;
  original?: string | null;
  projectId: string;
  busy: boolean;
  run: (task: () => Promise<unknown>) => void;
  rule: (value: string, exclude: boolean) => void;
  go: (t: Tab, text?: string, id?: string) => void;
  suggestions: [
    string,
    { terms: Set<string>; ranks: number[]; summary: string; shared?: number },
  ][];
  keywordRows: Cell[][];
  restore: (d: string) => ReactNode;
}) {
  const match = (...values: unknown[]) =>
    values.join(" ").toLowerCase().includes(q.trim().toLowerCase());
  const exclude = (d: string) => (
    <button
      className="btn btn-ghost btn-xs"
      disabled={busy}
      onClick={() => rule(d, true)}
    >
      Exclude
    </button>
  );
  const inspect = (d: string) => (
    <button
      className="link link-primary text-left"
      onClick={() => go("Source rows", d)}
    >
      {d}
    </button>
  );
  let headers: string[] = [],
    rows: Cell[][] = [];
  switch (tab) {
    case "Suggestions":
      headers = ["Domain", "Shared terms", "Avg. rank", "Decision"];
      rows = suggestions
        .filter(([d, s]) => match(d, ...s.terms, s.summary))
        .map(([d, s]) => [
          inspect(d),
          s.shared ?? (s.terms.size || null),
          s.ranks.length
            ? (s.ranks.reduce((a, b) => a + b, 0) / s.ranks.length).toFixed(1)
            : null,
          <div className="flex" key={d}>
            <button
              className="btn btn-primary btn-soft btn-xs"
              disabled={busy}
              onClick={() =>
                run(() => trackCompetitor({ data: { projectId, domain: d } }))
              }
            >
              <Plus className="size-3" />
              Add
            </button>
            {exclude(d)}
          </div>,
        ]);
      break;
    case "Tracked":
      headers = ["Domain", "Name", "Notes", "Decision"];
      rows = data.tracked
        .filter((t) => match(t.domain, t.name))
        .map((t) => [
          inspect(t.domain),
          t.name,
          t.notes,
          <div key={t.domain} className="flex">
            <button
              disabled={busy}
              className="btn btn-xs"
              onClick={() =>
                run(() =>
                  untrackCompetitor({ data: { projectId, domain: t.domain } }),
                )
              }
            >
              Untrack
            </button>
            {exclude(t.domain)}
          </div>,
        ]);
      break;
    case "Excluded":
      headers = ["Domain", "Scope", "Action"];
      rows = data.excluded
        .filter((d) => match(d))
        .map((d) => [d, "Domain and subdomains", restore(d)]);
      break;
    case "Keywords":
      headers = [
        "Keyword",
        "Market",
        "Language",
        "Volume",
        "CPC",
        "Intent",
        "Source",
      ];
      rows = keywordRows.filter((r) => match(...r));
      break;
    case "Source rows": {
      if (original) {
        const [head, ...lines] = Papa.parse<string[]>(original, {
          skipEmptyLines: true,
        }).data;
        headers = ["Row", ...head];
        rows = lines
          .map((r, i) => [i + 2, ...r])
          .filter((r) => match(...r))
          .map((r) => r.map((v) => (typeof v === "string" ? link(v) : v)));
      } else if (!original) {
        headers = [
          "Source",
          "Keyword / domain",
          "Evidence",
          "Link",
          "Observed",
        ];
        rows = [
          ...data.records
            .filter((r) =>
              match(
                r.keyword,
                r.domain,
                r.summary,
                r.scope,
                r.source,
                r.raw,
                r.url,
              ),
            )
            .map((r) => [
              r.source + " #" + r.position,
              r.keyword || r.domain,
              <details key={r.id}>
                <summary className="cursor-pointer">{r.summary}</summary>
                {r.scope} · {r.id}
                <p>{r.raw}</p>
              </details>,
              link(r.url),
              r.observed,
            ]),
          ...data.positions
            .filter((r) => match(r.keyword, r.domain, r.url))
            .map((r) => [
              "SERP · " + r.location,
              r.keyword,
              r.domain + " · #" + r.rank,
              link(r.url),
              r.date,
            ]),
        ];
      }
      break;
    }
    case "Research history":
      headers = ["Source", "Scope", "Observed", "Covered through", "Saved"];
      rows = data.history
        .filter((h) => match(h.source, h.scope, h.kind))
        .map((h) => [
          <button
            className="link link-primary"
            key={h.id}
            onClick={() =>
              go(
                "Source rows",
                h.kind === "csv" ? "" : h.source,
                h.kind === "csv" ? h.id : "",
              )
            }
          >
            {h.source}
          </button>,
          h.scope,
          h.observed,
          h.coveredThrough,
          h.saved,
        ]);
      break;
  }
  return <Table key={tab + q} headers={headers} rows={rows} />;
}
