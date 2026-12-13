import { createServerFn } from "@tanstack/react-start";
import { getBrandLookup } from "@/server/features/ai-search/services/brandLookup";
import { explorePrompt as runExplorePrompt } from "@/server/features/ai-search/services/promptExplorer";
import { customerHasPaidPlan } from "@/server/billing/subscription";
import { AppError } from "@/server/lib/errors";
import { isHostedServerAuthMode } from "@/server/lib/runtime-env";
import { requireProjectContext } from "@/serverFunctions/middleware";
import {
  brandLookupInputSchema,
  promptExplorerInputSchema,
} from "@/types/schemas/ai-search";

/**
 * AI Visibility endpoints are gated behind the paid plan in hosted mode
 * because each call fans out to several paid DataForSEO requests. Self-hosted
 * deployments pay DataForSEO directly and aren't gated.
 */
async function assertPaidPlan(organizationId: string) {
  if (!(await isHostedServerAuthMode())) return;
  if (await customerHasPaidPlan(organizationId)) return;
  throw new AppError(
    "PAYMENT_REQUIRED",
    "Upgrade to the paid plan to use AI Visibility",
  );
}

export const lookupBrand = createServerFn({ method: "POST" })
  .middleware(requireProjectContext)
  .validator(brandLookupInputSchema)
  .handler(async ({ data, context }) => {
    await assertPaidPlan(context.organizationId);
    return getBrandLookup({ ...data, projectId: context.projectId }, context);
  });

export const explorePrompt = createServerFn({ method: "POST" })
  .middleware(requireProjectContext)
  .validator(promptExplorerInputSchema)
  .handler(async ({ data, context }) => {
    await assertPaidPlan(context.organizationId);
    return runExplorePrompt({ ...data, projectId: context.projectId }, context);
  });

import { z } from "zod";
import { aiProjectSchema, aiEngineSchema } from "@/types/schemas/ai-visibility";
import { runOnePrompt } from "@/server/features/ai-visibility/services/manualTracking";

export const checkTrackedPrompt = createServerFn({ method: "POST" })
  .middleware(requireProjectContext)
  .validator(
    aiProjectSchema.extend({
      promptId: z.string().uuid(),
      engines: z.array(aiEngineSchema).min(1).max(4),
    }),
  )
  .handler(async ({ data, context }) => {
    await assertPaidPlan(context.organizationId);
    return runOnePrompt(
      context.projectId,
      data.promptId,
      data.engines,
      context,
    );
  });

import { searchRankGrid } from "@/server/features/local-seo/rankGrid";
import {
  createDataforseoClient,
  CHATGPT_LANGUAGE_CODE,
  CHATGPT_LOCATION_CODE,
} from "@/server/lib/dataforseo";
export const localGrid = createServerFn({ method: "POST" })
  .middleware(requireProjectContext)
  .validator(
    aiProjectSchema.extend({
      keyword: z.string().trim().min(1).max(120),
      name: z.string().trim().min(1).max(200),
      center: z.object({
        latitude: z.number().min(-85).max(85),
        longitude: z.number().min(-178).max(178),
      }),
      spacingKm: z.number().min(0.25).max(10),
      gridSize: z.union([z.literal(3), z.literal(5)]),
    }),
  )
  .handler(async ({ data, context }) => {
    await assertPaidPlan(context.organizationId);
    const result = await searchRankGrid(
      { ...data, target: { name: data.name } },
      context,
      context.project.languageCode,
    );
    const saved = await saveGrid(context.projectId, data, result)
      .then(() => true)
      .catch(() => false);
    return { ...result, keyword: data.keyword, name: data.name, saved };
  });
export const researchPrompts = createServerFn({ method: "POST" })
  .middleware(requireProjectContext)
  .validator(
    aiProjectSchema.extend({ topic: z.string().trim().min(1).max(100) }),
  )
  .handler(async ({ data, context }) => {
    await assertPaidPlan(context.organizationId);
    const items = await createDataforseoClient(context).aiSearch.mentionsSearch(
      {
        target: {
          keyword: data.topic,
          search_scope: ["question", "answer"],
          match_type:
            data.topic.split(/\s+/).length <= 3
              ? "partial_match"
              : "word_match",
        },
        platform: "chat_gpt",
        locationCode: CHATGPT_LOCATION_CODE,
        languageCode: CHATGPT_LANGUAGE_CODE,
        limit: 100,
      },
    );
    return items
      .flatMap((item) =>
        item.question?.trim()
          ? [
              {
                question: item.question.trim(),
                answer: typeof item.answer === "string" ? item.answer : "",
                volume: item.ai_search_volume ?? null,
                domains: [
                  ...new Set(
                    (item.sources ?? []).flatMap((s) =>
                      s.domain ? [s.domain] : [],
                    ),
                  ),
                ],
              },
            ]
          : [],
      )
      .toSorted((a, b) => (b.volume ?? -1) - (a.volume ?? -1));
  });

import {
  listGrids,
  readGrid,
  saveGrid,
} from "@/server/features/local-seo/history";
export const gridHistory = createServerFn({ method: "POST" })
  .middleware(requireProjectContext)
  .validator(
    aiProjectSchema.extend({ before: z.string().datetime().optional() }),
  )
  .handler(({ context, data }) => listGrids(context.projectId, data.before));
export const gridDetail = createServerFn({ method: "POST" })
  .middleware(requireProjectContext)
  .validator(aiProjectSchema.extend({ id: z.string().uuid() }))
  .handler(({ context, data }) => readGrid(context.projectId, data.id));
