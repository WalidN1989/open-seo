import { createServerFn } from "@tanstack/react-start";
import { requireProjectContext } from "./middleware";
import { aiTrendSchema } from "@/types/schemas/ai-visibility";
import { loadAiTrend } from "@/server/features/ai-visibility/services/aiVisibilityTrend";

export const getAiTrend = createServerFn({ method: "POST" })
  .middleware(requireProjectContext)
  .validator(aiTrendSchema)
  .handler(({ data, context }) =>
    loadAiTrend({ days: data.days, projectId: context.projectId }),
  );

import {
  aiProjectSchema,
  saveAiTrackerSchema,
} from "@/types/schemas/ai-visibility";
import {
  readSettings,
  changeSettings,
} from "@/server/features/ai-visibility/services/trackingSettings";
export const getTrackingSettings = createServerFn({ method: "POST" })
  .middleware(requireProjectContext)
  .validator(aiProjectSchema)
  .handler(({ context }) => readSettings(context.projectId));
export const updateTrackingSettings = createServerFn({ method: "POST" })
  .middleware(requireProjectContext)
  .validator(saveAiTrackerSchema)
  .handler(({ context, data }) =>
    changeSettings(
      context.projectId,
      {
        locationCode: context.project.locationCode,
        languageCode: context.project.languageCode,
      },
      data,
    ),
  );

import { aiResultsSchema } from "@/types/schemas/ai-visibility";
import { loadAiResults } from "@/server/features/ai-visibility/services/aiVisibilityResults";
import { AiVisibilityRepository } from "@/server/features/ai-visibility/repositories/AiVisibilityRepository";

export const latestTrackingResults = createServerFn({ method: "POST" })
  .middleware(requireProjectContext)
  .validator(aiProjectSchema)
  .handler(async ({ context }) => {
    const projectId = context.projectId;
    const [latest] = await AiVisibilityRepository.listRuns(projectId, 1);
    if (!latest) return null;
    return loadAiResults(
      aiResultsSchema.parse({ projectId, runId: latest.id, branded: "all" }),
    );
  });

import { z } from "zod";
import {
  configureSchedule,
  schedulesAvailable,
} from "@/server/features/ai-visibility/services/schedules";
import {
  listSchedules,
  manager,
} from "@/server/features/ai-visibility/repositories/schedules";
export const getSchedules = createServerFn({ method: "POST" })
  .middleware(requireProjectContext)
  .validator(aiProjectSchema)
  .handler(async ({ context }) => ({
    rows: await listSchedules(context.projectId),
    available: await schedulesAvailable(),
    canEdit: Boolean(await manager(context.projectId, context.userId)),
  }));
export const editSchedule = createServerFn({ method: "POST" })
  .middleware(requireProjectContext)
  .validator(
    aiProjectSchema.extend({
      promptId: z.string().uuid(),
      cadence: z.enum(["daily", "weekly", "monthly"]).nullable(),
      engines: z.array(z.string()).max(4),
    }),
  )
  .handler(async ({ context, data }) => {
    await configureSchedule(
      context.projectId,
      context.userId,
      data.promptId,
      data.cadence,
      data.engines,
    );
  });

import { aiSourcesSchema } from "@/types/schemas/ai-visibility";
import { loadAiSources } from "@/server/features/ai-visibility/services/aiVisibilityResults";
export const trackingCitations = createServerFn({ method: "POST" })
  .middleware(requireProjectContext)
  .validator(
    aiProjectSchema.extend({
      runId: z.string().uuid(),
      cursor: z.string().regex(/^\d+$/).optional(),
    }),
  )
  .handler(({ data, context }) =>
    loadAiSources(
      aiSourcesSchema.parse({
        ...data,
        projectId: context.projectId,
        branded: "all",
        groupBy: "domain",
      }),
    ),
  );
