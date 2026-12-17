/**
 * Shared package test runner: one timeout regime for every workspace.
 *
 * Usage in a package.json script:
 *   bun run ../../scripts/run-package-tests.ts <floorMs> <bun test args...>
 *
 * Each workspace supplies its default. An explicit --timeout takes precedence
 * over KUNAI_TEST_TIMEOUT_MS from CI or the pre-push hook.
 */

async function main(): Promise<void> {
  const [floorArg, ...testArgs] = process.argv.slice(2);
  const floor = Number(floorArg);
  if (!Number.isSafeInteger(floor) || floor <= 0) {
    console.error(
      `run-package-tests: first argument must be the floor timeout in ms, got ${floorArg ?? "nothing"}`,
    );
    process.exit(2);
  }

  const override = Number(process.env.KUNAI_TEST_TIMEOUT_MS);
  const timeoutMs = Number.isSafeInteger(override) && override > 0 ? override : floor;

  const callerSetsTimeout = testArgs.some(
    (arg) => arg === "--timeout" || arg.startsWith("--timeout="),
  );
  const args = callerSetsTimeout
    ? ["bun", "test", ...testArgs]
    : ["bun", "test", ...testArgs, `--timeout=${timeoutMs}`];

  const proc = Bun.spawn(args, {
    stdout: "inherit",
    stderr: "inherit",
    stdin: "inherit",
  });
  process.exitCode = await proc.exited;
}

await main();
