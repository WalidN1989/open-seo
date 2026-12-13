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
