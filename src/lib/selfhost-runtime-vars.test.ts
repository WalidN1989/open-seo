import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseEnv } from "node:util";
import { expect, it } from "vitest";

it("passes the WhatsApp staff alert configuration to the self-hosted worker", () => {
  const directory = mkdtempSync(join(tmpdir(), "openseo-worker-env-"));
  try {
    const output = join(directory, ".dev.vars");
    const alert = {
      organizationId: "example-org",
      project: "example-project",
      recipient: "team's-orders@example.com",
    };
    execFileSync(
      process.execPath,
      ["--import", "tsx", "scripts/write-runtime-dev-vars.ts", output],
      {
        env: {
          ...process.env,
          WHATSAPP_ORDER_ALERT: JSON.stringify(alert),
          UNDECLARED_RUNTIME_TEST_VALUE: "not a worker binding",
        },
      },
    );
    const bindings = parseEnv(readFileSync(output, "utf8"));
    expect(JSON.parse(bindings.WHATSAPP_ORDER_ALERT ?? "{}")).toEqual(alert);
    expect(bindings.UNDECLARED_RUNTIME_TEST_VALUE).toBeUndefined();
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
