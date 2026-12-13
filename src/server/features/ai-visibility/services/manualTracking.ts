import type { BillingCustomerContext } from "@/server/billing/subscription";
import { explorePrompt } from "@/server/features/ai-search/services/promptExplorer";
import {
  promptExplorerInputSchema,
  type PromptExplorerModel,
} from "@/types/schemas/ai-search";
import type { AiEngine } from "@/shared/ai-visibility";
import { getIsoCountryCode } from "@/shared/keyword-locations";
import { safeHostname } from "@/shared/safe-url";
import { AiVisibilityRepository as repo } from "../repositories/AiVisibilityRepository";
import { aiBrands, aiScope } from "./aiVisibilityConfiguration";
import { AiVisibilityError } from "./aiVisibilityErrors";
import { matchAiBrand, aiPromptIsBranded } from "./aiVisibilityMatching";
import { markdownToText } from "../providers/dataforseoEvidence";

const modelFor: Partial<Record<AiEngine, PromptExplorerModel>> = {
  chatgpt: "chat_gpt",
  gemini: "gemini",
  claude: "claude",
  perplexity: "perplexity",
};

export async function runOnePrompt(
  projectId: string,
  promptId: string,
  expectedEngines: AiEngine[],
  billing: BillingCustomerContext,
  trigger: "manual" | "scheduled" = "manual",
) {
  const [config, project] = await Promise.all([
    repo.getConfiguration(projectId),
    repo.getProject(projectId),
  ]);
  if (!config || !project?.domain)
    throw new AiVisibilityError(
      "MISSING_SETUP",
      "Set the project domain and save a prompt first.",
    );
  const { prompts, engines } = aiScope(config, [promptId]);
  if (
    engines.length !== expectedEngines.length ||
    !engines.every((engine) => expectedEngines.includes(engine))
  )
    throw new AiVisibilityError(
      "STALE_SETTINGS",
      "Models changed. Refresh and review the selected models.",
    );
  const prompt = prompts[0];
  const models = engines.map((e) => modelFor[e]);
  const { tracker } = config;
  const input = promptExplorerInputSchema.safeParse({
    projectId,
    prompt: prompt.text,
    models,
    webSearch: true,
    webSearchCountryCode: getIsoCountryCode(tracker.locationCode).toUpperCase(),
  });
  if (!input.success)
    throw new AiVisibilityError(
      "UNSUPPORTED_INPUT",
      "Manual checks require a supported country, a prompt up to 500 characters and Prompt Explorer models.",
    );
  const brands = aiBrands(
    { ...project, brandName: null },
    await repo.listCompetitors(projectId),
  );
  const runId = crypto.randomUUID();
  const observations = engines.map((engine) => ({
    id: crypto.randomUUID(),
    runId,
    promptId,
    engine,
    branded: aiPromptIsBranded(prompt.text, brands[0]),
  }));
  // A terminated worker never reaches finally. Allow a later, independently
  // authorised check to release the lock without replaying the old request.
  const active = await repo.getActiveRun(tracker.id);
  if (active && Date.parse(active.createdAt) < Date.now() - 60 * 60 * 1000) {
    if (
      await repo.updateActiveRun(active.id, {
        status: "failed",
        completedAt: new Date().toISOString(),
      })
    )
      await repo.failPendingObservations(active.id, "UPSTREAM_UNAVAILABLE");
  } else if (active)
    throw new AiVisibilityError(
      "ACTIVE_RUN",
      "A tracking check is already in progress.",
    );
  await repo.createRun(
    {
      id: runId,
      trackerId: tracker.id,
      projectId,
      trigger,
      status: "running",
      locationCode: tracker.locationCode,
      languageCode: tracker.languageCode,
      createdAt: new Date().toISOString(),
    },
    observations,
  );
  let answered = 0;
  try {
    const response = await explorePrompt(input.data, billing, { fresh: true });
    for (const observation of observations) {
      const result = response.results.find(
        (r) => r.model === modelFor[observation.engine],
      );
      if (!result || result.status !== "success") continue;
      const citations = result.citations.flatMap(({ url, title }, index) => {
        const domain = safeHostname(url);
        return domain ? [{ domain, url, title, position: index + 1 }] : [];
      });
      const answer = {
        answerMarkdown: result.text.trim() ? result.text : null,
        answerText: markdownToText(result.text),
        collectedAt: response.fetchedAt,
        citations,
      };
      await repo.persistAnswer({
        observationId: observation.id,
        values: {
          status: "completed",
          collectedAt: answer.collectedAt,
          answerMarkdown: answer.answerMarkdown,
        },
        sources: citations.map((source) => ({
          ...source,
          id: crypto.randomUUID(),
          observationId: observation.id,
        })),
        matches: brands.map((brand) => ({
          ...brand,
          ...matchAiBrand(answer, brand),
          id: crypto.randomUUID(),
          observationId: observation.id,
        })),
      });
      answered++;
    }
  } finally {
    await repo.failPendingObservations(runId, "UPSTREAM_UNAVAILABLE");
    await repo.updateActiveRun(runId, {
      status:
        answered === 0
          ? "failed"
          : answered === engines.length
            ? "completed"
            : "partial",
      completedAt: new Date().toISOString(),
    });
  }
  return { runId, completed: answered, expected: engines.length };
}
