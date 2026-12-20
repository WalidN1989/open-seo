import { and, desc, eq, sql } from "drizzle-orm";
import { db } from "@/db";
import {
  researchRows as rows,
  researchSources as sources,
  keywordMetrics,
  savedKeywords,
  serpObservations,
} from "@/db/schema";
import { runBatch } from "@/db/runBatch";
type Source = typeof sources.$inferInsert;
type Row = typeof rows.$inferInsert;
async function save(source: Source, items: Row[]) {
  const lookup = async () =>
    (
      await db
        .select({ id: sources.id })
        .from(sources)
        .where(
          and(
            eq(sources.projectId, source.projectId),
            eq(sources.fingerprint, source.fingerprint),
          ),
        )
        .limit(1)
    )[0];
  const old = await lookup();
  if (old) return { id: old.id, duplicate: true };
  try {
    await runBatch((tx) => {
      const writes: Promise<unknown>[] = [tx.insert(sources).values(source)];
      for (let i = 0; i < items.length; i += 10)
        writes.push(tx.insert(rows).values(items.slice(i, i + 10)));
      return writes;
    });
  } catch (error) {
    const winner = await lookup();
    if (winner) return { id: winner.id, duplicate: true };
    throw error;
  }
  return { id: source.id, duplicate: false };
}
async function history(projectId: string) {
  return db
    .select({
      id: sources.id,
      source: sources.source,
      scope: sources.scope,
      kind: sources.kind,
      observed: sources.observed,
      saved: sources.saved,
      coveredThrough: sources.coveredThrough,
    })
    .from(sources)
    .where(eq(sources.projectId, projectId))
    .orderBy(desc(sources.saved));
}
async function original(projectId: string, id: string) {
  return (
    (
      await db
        .select({ name: sources.source, original: sources.original })
        .from(sources)
        .where(and(eq(sources.projectId, projectId), eq(sources.id, id)))
        .limit(1)
    )[0] ?? null
  );
}
async function evidence(projectId: string, query: string, sourceId?: string) {
  return db
    .select({
      id: rows.id,
      sourceId: rows.sourceId,
      position: rows.position,
      domain: rows.domain,
      keyword: rows.keyword,
      url: rows.url,
      summary: rows.summary,
      raw: rows.raw,
      source: sources.source,
      observed: sources.observed,
      kind: sources.kind,
      scope: sources.scope,
    })
    .from(rows)
    .innerJoin(sources, eq(rows.sourceId, sources.id))
    .where(
      and(
        eq(sources.projectId, projectId),
        sourceId ? eq(sources.id, sourceId) : undefined,
        query
          ? sql`lower(coalesce(${rows.domain},'')||' '||coalesce(${rows.keyword},'')||' '||${rows.summary}||' '||${rows.raw}||' '||${sources.source}||' '||${sources.scope}) like ${"%" + query.toLowerCase() + "%"}`
          : undefined,
      ),
    )
    .orderBy(desc(sources.saved), rows.position);
}
async function existing(projectId: string) {
  const [saved, metrics, positions] = await Promise.all([
    db
      .select({
        keyword: savedKeywords.keyword,
        location: savedKeywords.locationCode,
        language: savedKeywords.languageCode,
      })
      .from(savedKeywords)
      .where(eq(savedKeywords.projectId, projectId)),
    db
      .select({
        keyword: keywordMetrics.keyword,
        location: keywordMetrics.locationCode,
        language: keywordMetrics.languageCode,
        volume: keywordMetrics.searchVolume,
        cpc: keywordMetrics.cpc,
        intent: keywordMetrics.intent,
        date: keywordMetrics.fetchedAt,
      })
      .from(keywordMetrics)
      .where(eq(keywordMetrics.projectId, projectId))
      .orderBy(desc(keywordMetrics.fetchedAt)),
    db
      .select({
        keyword: serpObservations.keyword,
        domain: serpObservations.domain,
        rank: serpObservations.rank,
        url: serpObservations.url,
        date: serpObservations.seenAt,
        location: serpObservations.locationCode,
      })
      .from(serpObservations)
      .where(eq(serpObservations.projectId, projectId))
      .orderBy(desc(serpObservations.seenAt)),
  ]);
  return { saved, metrics, positions };
}
export const ResearchRepository = {
  save,
  history,
  original,
  evidence,
  existing,
};
