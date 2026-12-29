import type { RecoveryMode } from "@/domain/recovery/RecoveryPolicy";
import type { StartupPriority } from "@kunai/types";

/** One monotonic deadline for resolution, preparation and automatic retries of an episode. */
export type StartupWindow = { readonly until: number; readonly fast: boolean };

export function startupWindow(
  priority: StartupPriority,
  recovery: RecoveryMode,
  now = performance.now(),
): StartupWindow | undefined {
  if (priority === "quality-first" || recovery === "manual") return;
  const fast = priority === "fast";
  return { until: now + (fast ? 22_000 : 36_000), fast };
}
export function remainingStartupMs(window: StartupWindow, now = performance.now()) {
  return Math.max(0, Math.ceil(window.until - now));
}
export function playerBudget(window: StartupWindow, now = performance.now()) {
  const left = Math.max(1, remainingStartupMs(window, now));
  return {
    noBytesMs: Math.min(left, window.fast ? 5_000 : 8_000),
    noProgressMs: Math.min(left, window.fast ? 10_000 : 16_000),
  };
}

/** The total clock also covers previous attempts. Record the actual time this lookup had. */
export function expiredLookup(budgetMs: number | undefined, retries: number) {
  return {
    category: "playback",
    operation: "playback.startup.expired",
    level: "warn",
    message: "Startup timed out before source lookup finished",
    context: { budgetMs, cause: "provider-timeout", retries },
  } as const;
}
