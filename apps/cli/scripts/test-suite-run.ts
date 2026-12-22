/**
 * Shared `bun test` entry for Turbo suite tasks (`test:unit`, `test:integration`,
 * `test:agent`, `test:future`, `test:file`).
 *
 * Honors `KUNAI_TEST_TIMEOUT_MS`. The integration suite runs in balanced lanes
 * unless the arguments narrow it (see `integration-lanes.ts`).
 */
import { availableParallelism } from "node:os";
import { join } from "node:path";

import {
  integrationLaneCount,
  laneShards,
  runIntegrationLanes,
  shardForLanes,
} from "./integration-lanes";
import { timeoutFlagFor } from "./test-suite-timeout";

const cwd = join(import.meta.dir, "..");
const passthrough = process.argv.slice(2);
const suite = passthrough[0];
const extraArgs = passthrough.slice(1);

function bunTestArgs(testArgs: string[]): string[] {
  return ["bun", "test", ...testArgs];
}

const baselineTimeout = timeoutFlagFor();

let testArgs: string[];
switch (suite) {
  case "unit":
    testArgs = ["test/unit", baselineTimeout, "--parallel", ...extraArgs];
    break;
  case "integration":
    testArgs = ["test/integration", baselineTimeout, ...extraArgs];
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
      `test-suite-run: unknown suite ${JSON.stringify(suite)} (expected unit|integration|agent|future|file)`,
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
        bunTestArgs(["test/integration", baselineTimeout, ...timeouts]),
        laneShards(shard, lanes),
        cwd,
      ),
    );
  }
}

const proc = Bun.spawn(bunTestArgs(testArgs), {
  cwd,
  stdout: "inherit",
  stderr: "inherit",
  stdin: "inherit",
});
process.exit(await proc.exited);
