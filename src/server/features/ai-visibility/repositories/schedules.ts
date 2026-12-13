import { and, asc, eq, inArray, lte } from "drizzle-orm";
import { db } from "@/db";
import {
  aiSchedules as schedules,
  aiPrompts,
  aiTrackers,
  projects,
  user,
  member,
} from "@/db/schema";
export type Schedule = typeof schedules.$inferSelect;
export async function listSchedules(projectId: string) {
  return db
    .select({
      promptId: schedules.promptId,
      nextAt: schedules.nextAt,
      cadence: schedules.cadence,
      lastStatus: schedules.lastStatus,
    })
    .from(schedules)
    .innerJoin(aiPrompts, eq(aiPrompts.id, schedules.promptId))
    .innerJoin(aiTrackers, eq(aiTrackers.id, aiPrompts.trackerId))
    .where(eq(aiTrackers.projectId, projectId));
}
export async function manager(projectId: string, userId: string) {
  const [row] = await db
    .select({
      organizationId: projects.organizationId,
      userId: user.id,
      userEmail: user.email,
    })
    .from(projects)
    .innerJoin(member, eq(member.organizationId, projects.organizationId))
    .innerJoin(user, eq(user.id, member.userId))
    .where(
      and(
        eq(projects.id, projectId),
        eq(user.id, userId),
        inArray(member.role, ["owner", "admin"]),
      ),
    )
    .limit(1);
  return row;
}
export async function setSchedule(row: Schedule) {
  await db.insert(schedules).values(row).onConflictDoNothing();
}
export async function removeSchedule(promptId: string) {
  await db.delete(schedules).where(eq(schedules.promptId, promptId));
}
export async function oldestDue(now: string) {
  const [row] = await db
    .select({ schedule: schedules, projectId: aiTrackers.projectId })
    .from(schedules)
    .innerJoin(aiPrompts, eq(aiPrompts.id, schedules.promptId))
    .innerJoin(aiTrackers, eq(aiTrackers.id, aiPrompts.trackerId))
    .where(lte(schedules.nextAt, now))
    .orderBy(asc(schedules.nextAt))
    .limit(1);
  return row;
}
export async function advance(
  promptId: string,
  expected: string,
  nextAt: string,
  lastStatus: string,
) {
  const rows = await db
    .update(schedules)
    .set({ nextAt, lastStatus })
    .where(
      and(eq(schedules.promptId, promptId), eq(schedules.nextAt, expected)),
    )
    .returning({ id: schedules.promptId });
  return rows.length === 1;
}
