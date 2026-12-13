import type { AiTrackerPatch } from "@/types/schemas/ai-visibility";
import {
  getConfiguration,
  saveConfiguration,
} from "../repositories/aiVisibilityConfigurationRepository";
import {
  projectAiConfiguration,
  trackerEngines,
} from "./aiVisibilityConfiguration";
import { AiVisibilityError } from "./aiVisibilityErrors";

export async function readSettings(projectId: string) {
  const config = await getConfiguration(projectId);
  if (!config) return null;
  return {
    engines: trackerEngines(config.tracker),
    enabled: config.tracker.enabled,
    prompts: config.prompts
      .filter((p) => !p.archived)
      .map(({ id, text, topic, paused }) => ({ id, text, topic, paused })),
  };
}
export async function changeSettings(
  projectId: string,
  projectMarket: { locationCode: number; languageCode: string },
  patch: AiTrackerPatch,
) {
  const previous = await getConfiguration(projectId);
  if (previous?.tracker.enabled)
    throw new AiVisibilityError(
      "TRACKING_ACTIVE",
      "Pause scheduled collection before editing these settings.",
    );
  const { rows, skipped } = projectAiConfiguration({
    projectId,
    projectMarket,
    previous,
    patch,
    now: new Date().toISOString(),
  });
  if (skipped)
    throw new AiVisibilityError(
      "DUPLICATE_PROMPT",
      "This prompt already exists.",
    );
  await saveConfiguration(rows);
  return readSettings(projectId);
}
