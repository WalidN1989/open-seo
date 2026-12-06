import { chmod, mkdir, writeFile } from "node:fs/promises";
import { dirname } from "node:path";

const runtimeVariableNames = [
  "AUTH_MODE",
  "SOUTHSIDE_WORKFLOW_ORGANIZATION_ID",
  "ANTHROPIC_API_KEY",
  "AUTUMN_SECRET_KEY",
  "AUTUMN_WEBHOOK_SECRET",
  "BETTER_AUTH_SECRET",
  "BETTER_AUTH_URL",
  "BYPASS_EMAIL_VERIFICATION",
  "CITYPAK_SYNC_CONNECTION_IDS",
  "WOOCOMMERCE_ORDER_CONNECTION_IDS",
  "WOOCOMMERCE_CATALOGUE_CONNECTION_ID",
  "DATABASE_PROVIDER",
  "DATAFORSEO_API_KEY",
  "DEEPGRAM_API_KEY",
  "GDPR_ERASURE_SECRET",
  "GOOGLE_CLIENT_ID",
  "GOOGLE_CLIENT_SECRET",
  "INTERNAL_CRON_SECRET",
  "LOOPS_API_KEY",
  "LOOPS_TRANSACTIONAL_RESET_PASSWORD_ID",
  "LOOPS_TRANSACTIONAL_VERIFY_EMAIL_ID",
  "MAIL_BRIDGE_URL",
  "META_APP_SECRET",
  "META_VERIFY_TOKEN",
  "MICROSOFT_MAIL_CLIENT_ID",
  "MICROSOFT_MAIL_CLIENT_SECRET",
  "MICROSOFT_MAIL_TENANT_ID",
  "OPENROUTER_API_KEY",
  "OPENROUTER_MODEL",
  "OPENSEO_TELEMETRY_DISABLED",
  "OPENSEO_VOICE_ANTHROPIC_API_KEY",
  "OPENSEO_VOICE_DEEPGRAM_API_KEY",
  "POLICY_AUD",
  "TYPESAFE_API_KEY",
  "PERFORMANCE_OPERATOR_EMAILS",
  "PERFORMANCE_GITHUB_REPOSITORY",
  "PERFORMANCE_GITHUB_TOKEN",
  "PERFORMANCE_RAILWAY_TOKEN",
  "PERFORMANCE_RAILWAY_PROJECT_ID",
  "PERFORMANCE_RAILWAY_ENVIRONMENT_ID",
  "PERFORMANCE_RAILWAY_SERVICE_ID",
  "PERFORMANCE_POSTHOG_TOKEN",
  "PERFORMANCE_POSTHOG_PROJECT_ID",
  "PERFORMANCE_POSTHOG_REGION",
  "POSTGRES_DATABASE_URL",
  "POSTHOG_HOST",
  "POSTHOG_PUBLIC_KEY",
  "RESEND_API_KEY",
  "RESEND_FROM_EMAIL",
  "SELFHOSTED_ALLOWED_EMAILS",
  "TEAM_DOMAIN",
  "TURNSTILE_SECRET_KEY",
  "TURNSTILE_SITE_KEY",
  "VOICE_AI_MODEL",
  "WHATSAPP_ORDER_ALERT",
  "WHATSAPP_REPLY_RUNNER_URL",
  "WEB_PUSH_VAPID_PRIVATE_KEY",
  "WEB_PUSH_VAPID_PUBLIC_KEY",
  "WEB_PUSH_VAPID_SUBJECT",
] as const;

const outputPath = process.argv[2];

if (!outputPath) {
  throw new Error("Usage: write-runtime-dev-vars.ts <output-path>");
}

const contents = runtimeVariableNames
  .flatMap((name) => {
    const value = process.env[name];
    if (value === undefined) return [];
    // Wrangler strips the outer dotenv quotes but leaves escaped double quotes.
    // Keep the JSON intact so the worker can parse the alert configuration.
    if (name === "WHATSAPP_ORDER_ALERT") {
      return [`${name}='${value.replaceAll("'", "\\u0027")}'`];
    }
    return [`${name}=${JSON.stringify(value)}`];
  })
  .join("\n");

await mkdir(dirname(outputPath), { recursive: true });
await writeFile(outputPath, `${contents}\n`, { mode: 0o600 });
await chmod(outputPath, 0o600);
