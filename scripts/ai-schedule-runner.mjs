// Dedicated to opt-in AI collection. Never dispatch business cron tiers.
import { setTimeout as sleep } from "node:timers/promises";
const secret = process.env.INTERNAL_CRON_SECRET;
if (!secret) throw new Error("Missing internal secret");
const endpoint =
  "http://127.0.0.1:" +
  (process.env.PORT ?? "3001") +
  "/api/internal/cron?tier=ai-prompts";
await sleep(60000);
for (;;) {
  let delay = 60000;
  try {
    const response = await fetch(endpoint, {
      method: "POST",
      redirect: "error",
      headers: { "x-internal-cron-secret": secret },
      signal: AbortSignal.timeout(240000),
    });
    if (!response.ok) throw new Error("Schedule request failed");
    if ((await response.json()).processed === true) delay = 5000;
  } catch {
    console.warn("AI schedule check unavailable. Retrying in one minute.");
  }
  await sleep(delay);
}
