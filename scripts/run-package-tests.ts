/**
 * Shared package test runner: one timeout regime for every workspace.
 *
 * Usage in a package.json script:
 *   bun run ../../scripts/run-package-tests.ts <floorMs> <bun test args...>
 *
 * The floor matches the package's intended per-test budget on a quiet machine.
 * KUNAI_TEST_TIMEOUT_MS overrides it when set — the pre-push hook and CI legs
 * export 60000 because the full parallel turbo graph starves subprocess-heavy
 * tests of CPU time, and a test that cannot spawn node inside 5s on a loaded
 * machine is not a hung test. Raising the bound rather than special-casing
 * keeps a genuine hang failing; the job's own step timeout is the real ceiling.
 *
 * Extra args appended after `--` by callers (`bun run test:unit -- --timeout=X`)
 * land in argv and are forwarded verbatim — a later --timeout still wins, which
 * is what run-default-tests.ts relies on.
 */

async function main(): Promise<void> {
  const [floorArg, ...testArgs] = process.argv.slice(2);
  const floor = Number(floorArg);
  if (!Number.isFinite(floor) || floor <= 0) {
    console.error(
      `run-package-tests: first argument must be the floor timeout in ms, got ${floorArg ?? "nothing"}`,
    );
    process.exit(2);
  }

  const override = Number(process.env.KUNAI_TEST_TIMEOUT_MS);
  const timeoutMs = Number.isFinite(override) && override > 0 ? override : floor;

  // A caller that passed its own --timeout (run-default-tests.ts forwards the
  // CI override this way) wins over the floor/env composition entirely — its
  // flag is already in testArgs and appending ours after it would defeat it.
  const callerSetsTimeout = testArgs.some((arg) => arg.startsWith("--timeout"));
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
