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
