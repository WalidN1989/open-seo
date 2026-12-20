import { and, asc, desc, eq, sql } from "drizzle-orm";
import { db } from "@/db";
import {
  savedKeywords,
  keywordMetrics,
  rankTrackingConfigs,
  rankTrackingKeywords,
} from "@/db/schema";

/** Project-owned seeds, prioritising explicit saved/tracked intent over research. */
async function listCompetitorKeywordTerms(input: {
  projectId: string;
  locationCode: number;
  languageCode: string;
  limit: number;
}) {
  const savedTerm = sql<string>`lower(trim(${savedKeywords.keyword}))`;
  const trackedTerm = sql<string>`lower(trim(${rankTrackingKeywords.keyword}))`;
  const researchedTerm = sql<string>`lower(trim(${keywordMetrics.keyword}))`;
  const [saved, tracked, researched] = await Promise.all([
    db
      .select({ keyword: savedTerm })
      .from(savedKeywords)
      .where(
        and(
          eq(savedKeywords.projectId, input.projectId),
          eq(savedKeywords.locationCode, input.locationCode),
          eq(savedKeywords.languageCode, input.languageCode),
          sql`${savedTerm} <> ''`,
        ),
      )
      .groupBy(savedTerm)
      .orderBy(desc(sql`max(${savedKeywords.createdAt})`), asc(savedTerm))
      .limit(input.limit),
    db
      .select({ keyword: trackedTerm })
      .from(rankTrackingKeywords)
      .innerJoin(
        rankTrackingConfigs,
        eq(rankTrackingKeywords.configId, rankTrackingConfigs.id),
      )
      .where(
        and(
          eq(rankTrackingConfigs.projectId, input.projectId),
          eq(rankTrackingConfigs.isActive, true),
          eq(rankTrackingConfigs.locationCode, input.locationCode),
          eq(rankTrackingConfigs.languageCode, input.languageCode),
          sql`${trackedTerm} <> ''`,
        ),
      )
      .groupBy(trackedTerm)
      .orderBy(
        desc(sql`max(${rankTrackingKeywords.createdAt})`),
        asc(trackedTerm),
      )
      .limit(input.limit),
    db
      .select({ keyword: researchedTerm })
      .from(keywordMetrics)
      .where(
        and(
          eq(keywordMetrics.projectId, input.projectId),
          eq(keywordMetrics.locationCode, input.locationCode),
          eq(keywordMetrics.languageCode, input.languageCode),
          sql`${researchedTerm} <> ''`,
        ),
      )
      .groupBy(researchedTerm)
      .orderBy(
        desc(sql`max(${keywordMetrics.fetchedAt})`),
        desc(sql`coalesce(max(${keywordMetrics.searchVolume}), 0)`),
        asc(researchedTerm),
      )
      .limit(input.limit),
  ]);
  return [
    ...new Set([...saved, ...tracked, ...researched].map((row) => row.keyword)),
  ].slice(0, input.limit);
}

export const CompetitorKeywordRepository = { listCompetitorKeywordTerms };
