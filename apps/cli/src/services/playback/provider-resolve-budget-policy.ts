import { providerAttemptTimeoutMs } from "@kunai/core";
import type { StartupPriority } from "@kunai/types";

// These caps bound sequential provider fan-out. They are intentionally centralized so
// startup profiles cannot drift across engine retries and the outer resolve deadline.
const TOTAL_RESOLVE_DEADLINE_MS: Record<StartupPriority, number> = {
  fast: 15_000,
  balanced: 45_000,
  "quality-first": 120_000,
};

export function resolveProviderAttemptTimeoutMs(startupPriority: StartupPriority): number {
  return providerAttemptTimeoutMs(startupPriority);
}

export function resolveProviderMaxAttempts(startupPriority: StartupPriority): number {
  switch (startupPriority) {
    case "fast":
      return 1;
    case "balanced":
      return 2;
    case "quality-first":
      return 3;
  }
}

export function resolveProviderTotalDeadlineMs(startupPriority: StartupPriority): number {
  return TOTAL_RESOLVE_DEADLINE_MS[startupPriority];
}

/**
 * Leave room for two backups even on a short automatic retry. The engine
 * still caps simultaneous requests, and an early success cancels the timer.
 *
 * `quality-first` opts out. Hedging means the fastest responder wins rather
 * than the highest-ranked one, and a user on that profile has asked for their
 * provider order to be honoured over speed.
 */
export function resolveProviderHedgeDelayMs(startupPriority: StartupPriority): number {
  switch (startupPriority) {
    case "fast":
      return 500;
    case "balanced":
      return 850;
    case "quality-first":
      return 0;
  }
}
