import { ResearchTable, tabs, type Tab } from "./ResearchTable";
import { z } from "zod";
import { ResearchSidebar } from "./ResearchSidebar";
import { useState, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Upload, Search } from "lucide-react";
import { toast } from "sonner";
import { getStandardErrorMessage } from "@/client/lib/error-messages";
import {
  getHub,
  uploadResearch,
  originalResearch,
} from "@/serverFunctions/researchHub";
import { setCompetitorExclusion } from "@/serverFunctions/projectContext";
import { isExcluded, matchesCompetitorDomain } from "@/shared/competitorRules";
type Hub = Awaited<ReturnType<typeof getHub>>;
type Cell = string | number | null | ReactNode;
const box = "rounded-xl border border-base-300 bg-base-100 p-5";
const labsRow = z.object({
  row: z.object({ keywords_count: z.number(), avg_position: z.number() }),
});
function candidates(data: Hub) {
  const domains = new Map<
    string,
    { terms: Set<string>; ranks: number[]; summary: string; shared?: number }
  >();
  function add(
    domain: string,
    keyword: string | null,
    rank: number | null,
    summary: string,
    shared?: number,
  ) {
    const d = domain.toLowerCase().replace(/^www\./, "");
    if (
      isExcluded(d, data.excluded) ||
      data.tracked.some((t) => matchesCompetitorDomain(d, t.domain)) ||
      (data.ownDomain && matchesCompetitorDomain(d, data.ownDomain))
    )
      return;
    const item = domains.get(d) ?? {
      terms: new Set<string>(),
      ranks: [],
      summary,
      shared,
    };
    if (keyword) item.terms.add(keyword);
    if (rank !== null) item.ranks.push(rank);
    domains.set(d, item);
  }
  for (const r of data.positions) add(r.domain, r.keyword, r.rank, "SERP");
  for (const r of data.records)
    if (r.domain && ["csv", "search", "capture"].includes(r.kind)) {
      if (r.source === "DataForSEO Labs" && r.kind === "search" && r.raw) {
        try {
          const parsed = labsRow.safeParse(JSON.parse(r.raw));
          if (parsed.success) {
            if (!domains.has(r.domain))
              add(
                r.domain,
                r.keyword,
                parsed.data.row.avg_position,
                r.summary,
                parsed.data.row.keywords_count,
              );
            continue;
          }
        } catch {
          /* Third-party evidence may be plain text. */
        }
      }
      add(r.domain, r.keyword, null, r.summary);
    }
  return Array.from(domains.entries()).toSorted(
    (a, b) =>
      (b[1].shared ?? b[1].terms.size) - (a[1].shared ?? a[1].terms.size),
  );
}
function keywordTable(data: Hub) {
  const keywords = new Map(
    data.metrics.map((r) => [
      JSON.stringify([r.keyword, r.location, r.language]),
      r,
    ]),
  );
  const keywordRows: Cell[][] = data.saved.map((s) => {
    const key = JSON.stringify([s.keyword, s.location, s.language]),
      metric = keywords.get(key);
    keywords.delete(key);
    return [
      s.keyword,
      s.location,
      s.language,
      metric?.volume,
      metric?.cpc,
      metric?.intent,
      "Saved",
    ];
  });
  for (const r of keywords.values())
    keywordRows.push([
      r.keyword,
      r.location,
      r.language,
      r.volume,
      r.cpc,
      r.intent,
      "Research",
    ]);
  return keywordRows;
}
export function ResearchHub({ projectId }: { projectId: string }) {
  const cache = useQueryClient();
  const [tab, setTab] = useState<Tab>("Suggestions");
  const [q, setQ] = useState("");
  const [fileId, setFileId] = useState("");
  const [upload, setUpload] = useState(false);
  const [column, setColumn] = useState("");
  const [observed, setObserved] = useState("");
  const [file, setFile] = useState<File>();
  const [domain, setDomain] = useState("");
  const query = useQuery({
    queryKey: ["researchHub", projectId],
    queryFn: () => getHub({ data: { projectId } }),
  });
  const source = useQuery({
    queryKey: ["researchOriginal", projectId, fileId],
    enabled: !!fileId,
    queryFn: () => originalResearch({ data: { projectId, id: fileId } }),
  });
  function go(t: Tab, text = "", id = "") {
    setTab(t);
    setQ(text);
    setFileId(id);
  }
  const mutate = useMutation({
    mutationFn: async (action: () => Promise<unknown>) => {
      await action();
    },
    onSuccess: async () => {
      await Promise.all(
        ["researchHub", "projectContext", "competitors"].map((key) =>
          cache.invalidateQueries({ queryKey: [key, projectId] }),
        ),
      );
    },
    onError: (e) => toast.error(getStandardErrorMessage(e)),
  });
  const busy = mutate.isPending;
  function rule(value: string, exclude: boolean) {
    mutate.mutate(async () => {
      await setCompetitorExclusion({
        data: { projectId, domain: value, exclude },
      });
      setDomain("");
      toast.success(exclude ? "Domain excluded" : "Exclusion removed");
    });
  }
  function importFile() {
    if (!file) return;
    mutate.mutate(async () => {
      if (file.size > 1500000) throw Error("Choose a UTF-8 CSV under 1.5 MB.");
      const original = new TextDecoder("utf-8", {
        fatal: true,
        ignoreBOM: true,
      }).decode(await file.arrayBuffer());
      const result = await uploadResearch({
        data: {
          projectId,
          file: {
            original,
            name: file.name,
            observed: observed || undefined,
            column: column ? Number(column) : undefined,
          },
        },
      });
      toast.success(
        result.duplicate ? "Already saved. Opening original." : "CSV imported",
      );
      setUpload(false);
      setFile(undefined);
      setObserved("");
      setColumn("");
      go("Source rows", "", result.id);
    });
  }
  if (query.error)
    return (
      <div className="alert alert-error">
        {getStandardErrorMessage(query.error)}
      </div>
    );
  const data = query.data;
  if (!data)
    return (
      <div className="p-8">
        <span className="loading loading-spinner" />
      </div>
    );
  const suggestions = candidates(data);
  const files = data.history.filter((h) => h.kind === "csv");
  const keywordRows = keywordTable(data);
  const last = [
    data.metrics[0]?.date,
    data.positions[0]?.date,
    ...data.history.map((h) => h.observed),
  ]
    .filter((v): v is string => !!v)
    .toSorted()
    .at(-1);
  const restore = (d: string) => (
    <button
      className="btn btn-ghost btn-xs"
      disabled={busy}
      onClick={() => rule(d, false)}
    >
      Restore
    </button>
  );
  return (
    <div className="h-full overflow-auto bg-base-100 p-4 md:p-8">
      <div className="mx-auto max-w-7xl space-y-5 pb-16">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-3xl font-semibold tracking-tight">
              Research Hub
            </h1>
            <p className="mt-1 text-sm text-base-content/65">
              {data.ownDomain} · Latest observation {last ?? "—"}
            </p>
          </div>
          <button
            className="btn btn-primary btn-sm"
            onClick={() => setUpload(!upload)}
          >
            <Upload className="size-4" />
            Import CSV
          </button>
        </div>
        {upload && (
          <div className={box}>
            <p className="mb-3 text-sm">
              UTF-8 with headers, up to 1.5 MB and 5,000 records. Leave the
              domain column blank for auto-detection or use 0 to skip domain
              matching.
            </p>
            <div className="flex flex-wrap items-end gap-3">
              <input
                className="file-input file-input-sm"
                type="file"
                accept=".csv"
                onChange={(e) => setFile(e.target.files?.[0])}
              />
              <label className="text-xs">
                Observation date
                <input
                  className="input input-sm block"
                  type="date"
                  value={observed}
                  onChange={(e) => setObserved(e.target.value)}
                />
              </label>
              <label className="text-xs">
                Domain column (1-based)
                <input
                  className="input input-sm block"
                  type="number"
                  min="0"
                  value={column}
                  onChange={(e) => setColumn(e.target.value)}
                />
              </label>
              <button
                className="btn btn-sm btn-primary"
                disabled={busy || !file}
                onClick={importFile}
              >
                Save to this project
              </button>
            </div>
          </div>
        )}
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          {[
            ["Keywords", keywordRows.length],
            ["Ranking observations", data.positions.length],
            ["Candidate domains", suggestions.length],
            ["Tracked competitors", data.tracked.length],
          ].map(([name, n]) => (
            <div className={box} key={name}>
              <div className="text-sm text-base-content/65">{name}</div>
              <div className="mt-2 text-3xl font-semibold tabular-nums">
                {n}
              </div>
            </div>
          ))}
        </div>
        <div className="tabs tabs-border flex-nowrap overflow-x-auto">
          {tabs.map((t) => (
            <button
              className={"tab shrink-0 " + (tab === t ? "tab-active" : "")}
              key={t}
              onClick={() => go(t)}
            >
              {t}
            </button>
          ))}
        </div>
        <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,1fr)_18rem]">
          <div className="min-w-0 overflow-hidden rounded-xl border border-base-300">
            <div className="flex flex-wrap items-center justify-between gap-3 p-4">
              <h2 className="font-semibold">
                {tab === "Suggestions"
                  ? "Suggested from keywords and captures"
                  : tab}
              </h2>
              <label className="input input-sm w-52">
                <Search className="size-4" />
                <input
                  value={q}
                  placeholder="Search records"
                  onChange={(e) => setQ(e.target.value)}
                />
              </label>
              {tab === "Source rows" && (
                <select
                  className="select select-sm"
                  value={fileId}
                  onChange={(e) => setFileId(e.target.value)}
                >
                  <option value="">All evidence, including exclusions</option>
                  {files.map((f) => (
                    <option value={f.id} key={f.id}>
                      {f.source} · {f.saved}
                    </option>
                  ))}
                </select>
              )}
              {tab === "Excluded" && (
                <div className="flex gap-2">
                  <input
                    className="input input-sm"
                    placeholder="example.com"
                    value={domain}
                    onChange={(e) => setDomain(e.target.value)}
                  />
                  <button
                    className="btn btn-sm"
                    disabled={busy || !domain.trim()}
                    onClick={() => rule(domain, true)}
                  >
                    Exclude
                  </button>
                </div>
              )}
            </div>
            {fileId && source.error ? (
              <p className="alert alert-error">
                {getStandardErrorMessage(source.error)}
              </p>
            ) : fileId && source.isLoading ? (
              <span className="loading loading-spinner" />
            ) : (
              <ResearchTable
                key={fileId}
                tab={tab}
                q={q}
                data={data}
                original={source.data?.original}
                projectId={projectId}
                busy={busy}
                run={mutate.mutate}
                rule={rule}
                go={go}
                suggestions={suggestions}
                keywordRows={keywordRows}
                restore={restore}
              />
            )}
          </div>
          <ResearchSidebar
            projectId={projectId}
            data={data}
            go={go}
            busy={busy}
            run={mutate.mutate}
            restore={restore}
          />{" "}
        </div>
      </div>
    </div>
  );
}
