import Papa from "papaparse";
import type { z } from "zod";
import { AppError } from "@/server/lib/errors";
import { ProjectContextRepository } from "@/server/features/project-context/repositories/ProjectContextRepository";
import { isExcluded } from "@/shared/competitorRules";
import { domainField } from "@/types/schemas/domain";
import type { csvInput, ResearchInput } from "@/types/schemas/researchHub";
import { ResearchRepository as repo } from "./ResearchRepository";
function invalid(message: string): never {
  throw new AppError("VALIDATION_ERROR", message);
}
function domainOf(value?: string) {
  return domainField.safeParse(value).data ?? null;
}
function parseSource(input: z.infer<typeof csvInput>) {
  const parsed = Papa.parse<string[]>(input.original, { skipEmptyLines: true });
  if (parsed.errors.some((e) => e.code !== "UndetectableDelimiter"))
    invalid("Check CSV quoting.");
  const [headers, ...lines] = parsed.data;
  if (!headers || headers.length > 200 || !lines.length || lines.length > 5000)
    invalid("Include a header and 1–5,000 rows with up to 200 columns.");
  const names = headers.map((h) => h.trim().toLowerCase());
  const index = (...keys: string[]) =>
    keys.map((k) => names.indexOf(k)).find((i) => i >= 0) ?? -1;
  const url = index("url", "link", "website", "competitor url", "landing page");
  const domain =
    input.column === undefined
      ? index(
          "domain",
          "competitor domain",
          "website",
          "url",
          "link",
          "competitor url",
          "competitor",
        )
      : input.column - 1;
  if (domain >= headers.length)
    invalid("The domain column is outside this file.");
  const keyword = index("keyword", "query", "term");
  return lines.map((cells, i) => {
    if (
      cells.length !== headers.length ||
      cells.some((v) => v.includes("\0")) ||
      JSON.stringify(cells).length > 64000
    )
      invalid("Invalid or oversized CSV record " + (i + 2));
    const link = cells[url];
    return {
      position: i + 2,
      domain: domainOf(cells[domain]),
      keyword: cells[keyword] || null,
      url: link && /^https?:\/\//i.test(link) ? link : null,
      summary: cells.filter(Boolean).join(" · ").slice(0, 500),
      raw: JSON.stringify(cells),
    };
  });
}
async function save(
  projectId: string,
  actor: string,
  input: ResearchInput | z.infer<typeof csvInput>,
) {
  const id = crypto.randomUUID();
  const csv = "original" in input;
  const coveredThrough = csv ? null : (input.coveredThrough ?? null);
  if (
    coveredThrough &&
    (Date.parse(coveredThrough) > Date.now() ||
      csv ||
      !["search", "capture"].includes(input.kind))
  )
    invalid(
      "Only a completed search or capture can advance research coverage.",
    );
  if (input.observed && Date.parse(input.observed) > Date.now() + 86400000)
    invalid("Observation is in the future.");
  const items = csv
    ? parseSource(input)
    : input.rows.map((r, i) => ({
        position: i + 1,
        domain: r.domain ?? domainOf(r.url),
        keyword: r.keyword ?? null,
        url: r.url ?? null,
        summary: r.summary,
        raw: r.raw ?? "",
      }));
  const bytes = new TextEncoder().encode(
    csv ? input.original : JSON.stringify(input),
  );
  if (bytes.length > 1500000 || bytes.includes(0))
    invalid("Upload UTF-8 text up to 1.5 MB without null characters.");
  const fingerprint = Array.from(
    new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)),
    (b) => b.toString(16).padStart(2, "0"),
  ).join("");
  return repo.save(
    {
      id,
      projectId,
      actor,
      fingerprint,
      kind: csv ? "csv" : input.kind,
      source: csv ? input.name : input.source,
      scope: csv ? "CSV" : input.scope,
      original: csv ? input.original : null,
      observed: input.observed ?? null,
      coveredThrough,
      saved: new Date().toISOString(),
    },
    items.map((r) => ({ ...r, sourceId: id, id: crypto.randomUUID() })),
  );
}
async function dashboard(projectId: string, ownDomain: string | null) {
  const [existing, history, excluded, tracked, records] = await Promise.all([
    repo.existing(projectId),
    repo.history(projectId),
    ProjectContextRepository.excludedDomains(projectId),
    ProjectContextRepository.listCompetitors(projectId),
    repo.evidence(projectId, ""),
  ]);
  return {
    ownDomain,
    ...existing,
    history,
    excluded,
    tracked: tracked.filter((r) => !isExcluded(r.domain, excluded)),
    records: records.map(({ raw, ...r }) => ({
      ...r,
      raw: r.kind === "csv" ? "" : raw,
    })),
  };
}
async function search(
  projectId: string,
  text: string,
  offset: number,
  sourceId?: string,
) {
  const [records, history, excluded, tracked, existing] = await Promise.all([
    repo.evidence(projectId, text, sourceId),
    repo.history(projectId),
    ProjectContextRepository.excludedDomains(projectId),
    ProjectContextRepository.listCompetitors(projectId),
    repo.existing(projectId),
  ]);
  const active = records.filter(
    (r) => !r.domain || !isExcluded(r.domain, excluded),
  );
  const matches = (s: string) => s.toLowerCase().includes(text.toLowerCase());
  const checkpoints = new Map<
    string,
    { source: string; scope: string; through: string }
  >();
  for (const row of history)
    if (row.coveredThrough) {
      const key = JSON.stringify([row.source, row.scope]);
      if (
        Date.parse(row.coveredThrough) >
        Date.parse(checkpoints.get(key)?.through ?? "1970-01-01")
      )
        checkpoints.set(key, {
          source: row.source,
          scope: row.scope,
          through: row.coveredThrough,
        });
    }
  return {
    projectId,
    excluded,
    tracked: tracked
      .filter((r) => !isExcluded(r.domain, excluded))
      .map((r) => r.domain),
    checkpoints: Array.from(checkpoints.values()),
    savedKeywords: existing.saved
      .filter((r) => matches(r.keyword))
      .slice(offset, offset + 20),
    recent: history.slice(0, 10),
    total: active.length,
    records: active.slice(offset, offset + 20),
    keywords: existing.metrics
      .filter((r) => matches(r.keyword))
      .slice(offset, offset + 20),
    positions: existing.positions
      .filter(
        (r) =>
          !isExcluded(r.domain, excluded) &&
          matches(r.keyword + " " + r.domain),
      )
      .slice(offset, offset + 20),
  };
}
async function captureCompetitors(
  projectId: string,
  keywords: string[],
  location: number,
  language: string,
  rows: Record<string, unknown>[],
) {
  const observed = new Date().toISOString();
  const items = rows.flatMap((row) => {
    const domain = typeof row.domain === "string" ? domainOf(row.domain) : null;
    if (!domain) return [];
    const terms =
      typeof row.keywords_count === "number" ? row.keywords_count : "—";
    const rank =
      typeof row.avg_position === "number" ? row.avg_position.toFixed(1) : "—";
    return [
      {
        domain,
        summary: terms + " shared terms · avg. rank " + rank,
        raw: JSON.stringify({ keywords, row }),
      },
    ];
  });
  if (!items.length) return;
  const scope = "SERP competitors · " + location + " · " + language;
  await save(projectId, "provider", {
    source: "DataForSEO Labs",
    scope,
    observed,
    kind: "search",
    rows: items,
  });
}
export const ResearchService = {
  save,
  dashboard,
  search,
  captureCompetitors,
  original: repo.original,
};
