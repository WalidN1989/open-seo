import { and, asc, desc, eq, lt } from "drizzle-orm";
import { chunk } from "remeda";
import { db } from "@/db";
import { runBatch } from "@/db/runBatch";
import { localScans, localPoints } from "@/db/schema";
import { summarizeGrid, type GridPointResult } from "./rankGrid";
export async function saveGrid(
  projectId: string,
  input: { keyword: string; name: string },
  result: {
    grid: GridPointResult[];
    gridSize: number;
    spacingKm: number;
    matchedBusiness: { title: string | null } | null;
  },
) {
  const id = crypto.randomUUID();
  const scan = {
    id,
    projectId,
    keyword: input.keyword,
    name: input.name,
    matchedTitle: result.matchedBusiness?.title ?? null,
    gridSize: result.gridSize,
    spacingMetres: Math.round(result.spacingKm * 1000),
    createdAt: new Date().toISOString(),
  };
  const points = result.grid.map((p, position) => ({
    scanId: id,
    position,
    latitudeE7: Math.round(p.latitude * 1e7),
    longitudeE7: Math.round(p.longitude * 1e7),
    rank: p.rank,
    resultsCount: p.resultsCount ?? null,
    topTitle: p.topResult?.title ?? null,
    failed: p.error ?? false,
  }));
  await runBatch((tx) => [
    tx.insert(localScans).values(scan),
    ...chunk(points, 10).map((rows) => tx.insert(localPoints).values(rows)),
  ]);
  return id;
}
export async function listGrids(projectId: string, before?: string) {
  return db
    .select()
    .from(localScans)
    .where(
      and(
        eq(localScans.projectId, projectId),
        before ? lt(localScans.createdAt, before) : undefined,
      ),
    )
    .orderBy(desc(localScans.createdAt))
    .limit(20);
}
export async function readGrid(projectId: string, id: string) {
  const [scan] = await db
    .select()
    .from(localScans)
    .where(and(eq(localScans.projectId, projectId), eq(localScans.id, id)))
    .limit(1);
  if (!scan) return null;
  const points = await db
    .select()
    .from(localPoints)
    .where(eq(localPoints.scanId, id))
    .orderBy(asc(localPoints.position));
  const grid = points.map((p) => ({
    row: Math.floor(p.position / scan.gridSize),
    col: p.position % scan.gridSize,
    latitude: p.latitudeE7 / 1e7,
    longitude: p.longitudeE7 / 1e7,
    rank: p.rank,
    resultsCount: p.resultsCount ?? undefined,
    topResult: { title: p.topTitle, cid: null },
    error: p.failed,
  }));
  return {
    grid,
    summary: summarizeGrid(grid),
    gridSize: scan.gridSize,
    spacingKm: scan.spacingMetres / 1000,
    matchedBusiness: { title: scan.matchedTitle },
    keyword: scan.keyword,
    name: scan.name,
    createdAt: scan.createdAt,
  };
}
