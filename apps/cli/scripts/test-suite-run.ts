/**
 * Shared `bun test` entry for Turbo suite tasks (`test:unit`, `test:integration`,
 * `test:agent`, `test:future`, `test:file`).
 *
 * Honors `KUNAI_TEST_TIMEOUT_MS` and optional timing files for CI shard balance.
 */
import { join } from "node:path";

import { timeoutFlagFor } from "./test-suite-timeout";

const cwd = join(import.meta.dir, "..");
const passthrough = process.argv.slice(2);
const suite = passthrough[0];
const extraArgs = passthrough.slice(1);

const TIMINGS_ENV = "KUNAI_TEST_TIMINGS_FILE";
const TIMINGS_UPDATE_ENV = "KUNAI_TEST_TIMINGS_UPDATE";

function timingsArgs(): string[] {
  const args: string[] = [];
  const file = process.env[TIMINGS_ENV];
  if (file) {
    args.push(`--timings=${file}`);
    if (process.env[TIMINGS_UPDATE_ENV] === "1") {
      args.push("--update-timings");
    }
  }
  return args;
}

function bunTestArgs(testArgs: string[]): string[] {
  return ["bun", "test", ...testArgs];
}

const baselineTimeout = timeoutFlagFor();
const timingFlags = timingsArgs();

let testArgs: string[];
switch (suite) {
  case "unit":
    testArgs = ["test/unit", baselineTimeout, "--parallel", ...timingFlags, ...extraArgs];
    break;
  case "integration":
    testArgs = ["test/integration", baselineTimeout, ...timingFlags, ...extraArgs];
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

const proc = Bun.spawn(bunTestArgs(testArgs), {
  cwd,
  stdout: "inherit",
  stderr: "inherit",
  stdin: "inherit",
});
process.exit(await proc.exited);
