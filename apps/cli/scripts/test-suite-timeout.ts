/** Default per-test timeout when `KUNAI_TEST_TIMEOUT_MS` is unset (local dev). */
export const DEFAULT_TEST_TIMEOUT_MS = 20_000;

/**
 * Resolves the Bun `--timeout` budget for CLI suite scripts.
 *
 * Turborepo runs `test:unit` / `test:integration` directly; pre-push and Linux
 * CI set `KUNAI_TEST_TIMEOUT_MS` (typically 60000) so starvation under parallel
 * load matches the Windows and macOS shard legs.
 */
export function resolveTestTimeoutMs(env: NodeJS.ProcessEnv = process.env): number {
  const raw = env.KUNAI_TEST_TIMEOUT_MS;
  if (!raw) return DEFAULT_TEST_TIMEOUT_MS;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed) || parsed <= 0) return DEFAULT_TEST_TIMEOUT_MS;
  return Math.floor(parsed);
}

export function timeoutFlagFor(env: NodeJS.ProcessEnv = process.env): string {
  return `--timeout=${resolveTestTimeoutMs(env)}`;
}
