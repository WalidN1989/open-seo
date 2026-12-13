#!/bin/sh
# Self-host container entrypoint. The expensive Vite build is baked into the
# image by Dockerfile.selfhost so paid runtime memory stays predictable.
set -e

echo 'OpenSEO sends an anonymous usage heartbeat (counts only). Disable: OPENSEO_TELEMETRY_DISABLED=1. Details: docs/SELF_HOSTING_DOCKER.md#telemetry'

# The preflight validates env BEFORE the slow steps, so misconfiguration fails
# in seconds with the exact fix instead of after a multi-minute build.
pnpm exec tsx scripts/selfhost-preflight.ts

if [ "${DATABASE_PROVIDER:-d1}" = "postgres" ]; then
  pnpm run db:migrate:pg
else
  pnpm run db:migrate:local
fi

# POSTHOG_SOURCEMAPS moves Vite's outDir. Refuse to start an incomplete image
# instead of rebuilding inside the paid runtime container.
if [ "${POSTHOG_SOURCEMAPS:-}" = "true" ]; then OUT_DIR=dist-sourcemaps; else OUT_DIR=dist; fi
test -d "$OUT_DIR/server"

# The Cloudflare Vite preview runtime does not automatically expose the host
# process environment as Worker bindings. Materialize only OpenSEO's declared
# runtime variables into the generated server bundle; the file remains inside
# the container and is never included in the image or repository.
# Advertise the local event runner only in container deployments.
export WHATSAPP_REPLY_RUNNER_URL="http://127.0.0.1:3003"
pnpm exec tsx scripts/write-runtime-dev-vars.ts "$OUT_DIR/server/.dev.vars"

# Launch long-running programs directly: pnpm/tsx CLI wrappers otherwise stay
# resident alongside each worker and consume memory for the life of the container.
# Scheduled background work is manual. The reply runner sleeps until an inbound
# WhatsApp message requests a one-time wakeup; it never polls an empty queue.
# Without INTERNAL_CRON_SECRET it exits and the server still serves traffic —
# background work simply stays off, which the log makes explicit.
if [ -n "${INTERNAL_CRON_SECRET:-}" ]; then
  node --import tsx scripts/whatsapp-reply-runner.ts &
  REPLY_RUNNER_PID=$!
  # The mailbox bridge does IMAP and SMTP for customer-owned mailboxes; the
  # Worker runtime cannot open sockets, so it lives beside the server too.
  node --import tsx scripts/mail-bridge.ts &
  BRIDGE_PID=$!
  node scripts/ai-schedule-runner.mjs &
  AI_PID=$!
  # Take the server down with the helpers rather than leaving a half-running
  # container that looks healthy but processes nothing.
  trap 'kill "$REPLY_RUNNER_PID" "$BRIDGE_PID" "$AI_PID" 2>/dev/null' INT TERM EXIT
else
  echo "INTERNAL_CRON_SECRET not set - delayed WhatsApp replies and mailbox bridge will NOT run."
fi

exec node node_modules/vite/bin/vite.js preview --host 0.0.0.0 --port "${PORT:-3001}"
