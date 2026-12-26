import type { ProviderHealth, ProviderId } from "@kunai/types";

import { DEGRADED_HEAL_MS } from "./provider-health-observation";

export type EffectiveProviderHealthStatus = ProviderHealth["status"] | "unknown";

export type EffectiveProviderHealth = {
  readonly providerId: ProviderId;
  readonly stored: ProviderHealth | undefined;
  readonly effectiveStatus: EffectiveProviderHealthStatus;
  readonly checkedAt: string | undefined;
  readonly consecutiveFailures: number | undefined;
  readonly recentFailureRate: number | undefined;
  readonly healedByTtl: boolean;
  /**
   * The stored row carried a failure streak, but it is older than the horizon
   * the status it implies would survive — so it no longer counts as live
   * evidence. The raw streak remains on `stored` for audit.
   */
  readonly streakAgedOut: boolean;
};

const DOWN_TO_DEGRADED_MS = 4 * 60 * 60 * 1000;
const DOWN_TO_HEALTHY_MS = 8 * 60 * 60 * 1000;

/**
 * Failure rate at or above which a provider is treated as degraded regardless
 * of its consecutive-failure counter. A provider can fail most attempts while
 * never stringing two together, which previously read as fully healthy.
 */
const SUSTAINED_FAILURE_RATE = 0.75;

/**
 * Minimum recorded outcomes before the rate is trusted. Rows written before
 * `observations` existed report `undefined` and are deliberately exempt: they
 * carry a legacy seed of 1 after a single failure and would all demote at once.
 */
const MIN_RATE_OBSERVATIONS = 4;

const LOW_STREAM_SURVIVAL_RATE = 0.35;

function hasSustainedFailures(stored: ProviderHealth, now: Date): boolean {
  const playedAt = Date.parse(stored.streamObservedAt ?? stored.checkedAt);
  if (
    stored.streamSurvivalRate !== undefined &&
    Number.isFinite(stored.streamSurvivalRate) &&
    stored.streamSurvivalRate <= LOW_STREAM_SURVIVAL_RATE &&
    now.getTime() - playedAt < DEGRADED_HEAL_MS
  ) {
    return true;
  }
  const { recentFailureRate: rate, observations } = stored;
  if (rate === undefined || observations === undefined) return false;
  return observations >= MIN_RATE_OBSERVATIONS && rate >= SUSTAINED_FAILURE_RATE;
}

export function resolveEffectiveProviderHealth(
  stored: ProviderHealth | undefined,
  now: Date = new Date(),
): EffectiveProviderHealth | undefined {
  if (!stored) return undefined;

  const checkedAtMs = Date.parse(stored.checkedAt);
  // Corrupt persistence must fail open. Treating it as freshly checked pins a
  // down provider out of fallback forever; an unknown timestamp is no evidence
  // of a recent failure.
  const ageMs = Number.isFinite(checkedAtMs)
    ? Math.max(0, now.getTime() - checkedAtMs)
    : Number.POSITIVE_INFINITY;
  const agedStatus = resolveEffectiveStatus(stored.status, ageMs);
  // A sustained failure rate demotes, but never promotes: a `down` provider
  // with a clean rate stays down until its TTL or a real success heals it.
  const effectiveStatus =
    agedStatus === "healthy" && hasSustainedFailures(stored, now) ? "degraded" : agedStatus;

  const rawStreak = stored.consecutiveFailures ?? 0;
  // A failure streak is evidence with a half-life: two failures read as
  // `degraded`, which heals after an hour — so a lesser single failure must
  // not outlive that horizon either, yet an unbounded streak previously
  // stained the picker and the planner forever. `down` rows are exempt here
  // because the down verdict already carries its own (longer) TTL ladder and
  // the streak is part of its story while that story is live.
  const streakLive = stored.status === "down" || ageMs < DEGRADED_HEAL_MS || rawStreak <= 0;
  const effectiveStreak = streakLive ? stored.consecutiveFailures : 0;

  return {
    providerId: stored.providerId,
    stored,
    effectiveStatus,
    checkedAt: stored.checkedAt,
    consecutiveFailures: effectiveStreak,
    recentFailureRate: stored.recentFailureRate,
    // Keyed off the aged status, not the final one: being demoted by the
    // failure rate is not healing and must not render as "(was healthy)".
    healedByTtl: agedStatus !== stored.status,
    streakAgedOut: rawStreak > 0 && !streakLive,
  };
}

function resolveEffectiveStatus(
  storedStatus: ProviderHealth["status"],
  ageMs: number,
): EffectiveProviderHealthStatus {
  if (storedStatus === "down") {
    if (ageMs >= DOWN_TO_HEALTHY_MS) return "healthy";
    if (ageMs >= DOWN_TO_DEGRADED_MS) return "degraded";
    return "down";
  }
  if (storedStatus === "degraded" && ageMs >= DEGRADED_HEAL_MS) {
    return "healthy";
  }
  return storedStatus;
}

export function isProviderFallbackEligible(
  health: Pick<EffectiveProviderHealth, "effectiveStatus"> | undefined,
): boolean {
  return health?.effectiveStatus !== "down";
}

export function formatProviderHealthAge(
  checkedAt: string | undefined,
  now: Date = new Date(),
): string {
  if (!checkedAt) return "unknown age";
  const checkedAtMs = Date.parse(checkedAt);
  if (!Number.isFinite(checkedAtMs)) return "unknown age";
  const deltaMinutes = Math.round((now.getTime() - checkedAtMs) / 60_000);
  if (deltaMinutes < 1) return "just now";
  if (deltaMinutes < 60) return `${deltaMinutes}m ago`;
  const deltaHours = Math.round(deltaMinutes / 60);
  if (deltaHours < 48) return `${deltaHours}h ago`;
  return checkedAt.slice(0, 10);
}

export function formatProviderHealthBadge(
  health: EffectiveProviderHealth | undefined,
  now: Date = new Date(),
): string | null {
  if (!health) return null;

  const count = health.consecutiveFailures ?? 0;
  const failures = count > 0 ? `failed ${count} time${count === 1 ? "" : "s"}` : null;
  const words = { healthy: "working", degraded: "unreliable", down: "not working" } as const;
  const inWords = (status: string) => words[status as keyof typeof words] ?? "not tried yet";
  const status =
    health.healedByTtl && health.stored
      ? `was ${inWords(health.stored.status)}`
      : inWords(health.effectiveStatus);
  return [status, failures, formatProviderHealthAge(health.checkedAt, now)]
    .filter(Boolean)
    .join(", ");
}
