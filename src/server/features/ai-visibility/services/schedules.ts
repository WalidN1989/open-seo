import { getConfiguration } from "../repositories/aiVisibilityConfigurationRepository";
import {
  advance,
  oldestDue,
  manager,
  setSchedule,
  removeSchedule,
  type Schedule,
} from "../repositories/schedules";
import { trackerEngines } from "./aiVisibilityConfiguration";
import { AiVisibilityError } from "./aiVisibilityErrors";
import { runOnePrompt } from "./manualTracking";
import {
  isHostedServerAuthMode,
  getOptionalEnvValue,
} from "@/server/lib/runtime-env";
const supported = ["chatgpt", "gemini", "claude", "perplexity"] as const;
export async function schedulesAvailable() {
  return (
    !(await isHostedServerAuthMode()) &&
    Boolean(await getOptionalEnvValue("INTERNAL_CRON_SECRET"))
  );
}
export function nextCheck(now: Date, cadence: Schedule["cadence"]) {
  const next = new Date(now);
  if (cadence === "monthly") {
    next.setUTCMonth(now.getUTCMonth() + 2, 0);
    next.setUTCDate(Math.min(now.getUTCDate(), next.getUTCDate()));
  } else next.setUTCDate(now.getUTCDate() + (cadence === "daily" ? 1 : 7));
  return next.toISOString();
}
export async function configureSchedule(
  projectId: string,
  userId: string,
  promptId: string,
  cadence: Schedule["cadence"] | null,
  expected: string[],
) {
  const config = await getConfiguration(projectId);
  const prompt = config?.prompts.find((p) => p.id === promptId && !p.archived);
  if (!config || !prompt || !(await manager(projectId, userId)))
    throw new AiVisibilityError(
      "NOT_ALLOWED",
      "Only a workspace owner or admin can schedule this prompt.",
    );
  if (!cadence) return removeSchedule(promptId);
  const engines = trackerEngines(config.tracker);
  if (
    !(await schedulesAvailable()) ||
    prompt.paused ||
    !engines.length ||
    engines.length !== expected.length ||
    !engines.every(
      (e) => expected.includes(e) && supported.some((model) => model === e),
    )
  )
    throw new AiVisibilityError(
      "INVALID_SCHEDULE",
      "Review active prompts, selected models and scheduling availability.",
    );
  const { chatgpt, gemini, claude, perplexity } = config.tracker;
  await setSchedule({
    promptId,
    requestedBy: userId,
    cadence,
    nextAt: nextCheck(new Date(), cadence),
    lastStatus: null,
    chatgpt,
    gemini,
    claude,
    perplexity,
  });
}
// Claim before spending. Overlapping containers and missed ticks cannot replay a slot.
export async function collectDue(now = new Date()) {
  if (!(await schedulesAvailable())) return false;
  const due = await oldestDue(now.toISOString());
  if (!due) return false;
  const { schedule, projectId } = due;
  const { promptId, nextAt, cadence } = schedule;
  const next = nextCheck(now, cadence);
  if (!(await advance(promptId, nextAt, next, "Started"))) return false;
  let status = "Skipped — review schedule";
  try {
    const billing = await manager(projectId, schedule.requestedBy);
    if (billing) {
      const result = await runOnePrompt(
        projectId,
        promptId,
        supported.filter((e) => schedule[e]),
        { ...billing, projectId },
        "scheduled",
      );
      status =
        result.completed === 0
          ? "Failed"
          : result.completed === result.expected
            ? "Completed"
            : "Partial";
    }
  } catch (error) {
    if (!(error instanceof AiVisibilityError)) status = "Failed";
  }
  await advance(promptId, next, next, status);
  return true;
}
