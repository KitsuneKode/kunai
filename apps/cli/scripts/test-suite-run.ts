/**
 * Shared `bun test` entry for Turbo suite tasks (`test:unit`, `test:integration`,
 * `test:agent`, `test:future`, `test:file`), and `set <name...>` for the
 * integration sets CI gives a job of their own.
 *
 * Honors `KUNAI_TEST_TIMEOUT_MS`. The integration suite runs in balanced lanes
 * unless the arguments narrow it (see `integration-lanes.ts`).
 */
import { availableParallelism } from "node:os";
import { join } from "node:path";

import {
  integrationLaneCount,
  integrationSetFiles,
  laneCommands,
  runIntegrationLanes,
  shardForLanes,
  skippedIntegrationFiles,
} from "./integration-lanes";
import { timeoutFlagFor } from "./test-suite-timeout";

// Bun's test runner puts JavaScript in UTC and leaves SQLite on the computer's
// own clock, so "today" differs between the two for hours each day. One zone for
// both; set TZ to try another.
process.env.TZ ??= "Etc/UTC";

const cwd = join(import.meta.dir, "..");
const passthrough = process.argv.slice(2);
const suite = passthrough[0];
const extraArgs = passthrough.slice(1);

function bunTestArgs(testArgs: string[]): string[] {
  return ["bun", "test", ...testArgs];
}

const baselineTimeout = timeoutFlagFor();

async function runIntegrationSet(names: readonly string[]): Promise<number> {
  if (names.includes("mpv") && !Bun.which("mpv")) {
    console.error("test-suite-run: the mpv set needs mpv on PATH; without it every test skips");
    return 1;
  }
  // One process per file: each mostly waits on the shells or players it starts.
  const files = integrationSetFiles(names).map((file) => [file]);
  return runIntegrationLanes(bunTestArgs([baselineTimeout]), files, cwd);
}

if (suite === "set") process.exit(await runIntegrationSet(extraArgs));

const skipped = suite === "integration" ? skippedIntegrationFiles() : [];
if (skipped === "all") {
  console.log("test-suite-run: KUNAI_INTEGRATION_SKIP=all, another CI job runs these tests");
  process.exit(0);
}

let testArgs: string[];
switch (suite) {
  case "unit":
    testArgs = ["test/unit", baselineTimeout, "--parallel", ...extraArgs];
    break;
  case "integration":
    testArgs = [
      "test/integration",
      baselineTimeout,
      ...skipped.map((file) => `--path-ignore-patterns=${file}`),
      ...extraArgs,
    ];
    break;
  case "agent":
    testArgs = ["test/agent", baselineTimeout, ...extraArgs];
    break;
  case "future":
    testArgs = [
      "--preload",
      "./test/support/future-clock.preload.ts",
      "--path-ignore-patterns=**/native-installer/{activation,version}-lock.test.ts",
      "test/unit",
      baselineTimeout,
      ...extraArgs,
    ];
    break;
  case "file":
    testArgs = [baselineTimeout, ...extraArgs];
    break;
  default:
    console.error(
      `test-suite-run: unknown suite ${JSON.stringify(suite)} (expected unit|integration|set|agent|future|file)`,
    );
    process.exit(2);
}

if (suite === "integration") {
  const shard = shardForLanes(extraArgs);
  const lanes = integrationLaneCount(availableParallelism());
  if (shard && lanes > 1) {
    const timeouts = extraArgs.filter((arg) => arg.startsWith("--timeout="));
    process.exit(
      await runIntegrationLanes(
        bunTestArgs([baselineTimeout, ...timeouts]),
        laneCommands(shard, lanes, skipped),
        cwd,
      ),
    );
  }
}

const proc = Bun.spawn(bunTestArgs(testArgs), {
  cwd,
  env: process.env,
  stdout: "inherit",
  stderr: "inherit",
  stdin: "inherit",
});
process.exit(await proc.exited);
