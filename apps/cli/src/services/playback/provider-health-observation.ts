/**
 * Provider failure-rate accounting.
 *
 * `recentFailureRate` is an exponentially weighted moving average. It was
 * previously seeded at 1 on a first-ever failure, which made "failed once"
 * numerically identical to "fails every time" — the reason a provider could
 * sit at a reported 100% failure rate after a single bad attempt.
 *
 * Seeding at one step instead means evidence has to accumulate before the
 * rate looks alarming, and `observations` records how much evidence there is
 * so a consumer can refuse to act on a number backed by two samples.
 */

import type { ProviderHealth, ProviderHealthDelta } from "@kunai/types";

/** After this long, a failure says nothing about now. */
export const DEGRADED_HEAL_MS = 60 * 60 * 1000;

/** Weight retained from prior history on each update. */
export const FAILURE_RATE_DECAY = 0.7;

/** Weight contributed by the newest outcome. */
export const FAILURE_RATE_STEP = 0.3;

function sanitizeRate(value: number | undefined): number | undefined {
  if (value === undefined || !Number.isFinite(value)) return undefined;
  return Math.max(0, Math.min(1, value));
}

/**
 * Fold one outcome into the running failure rate.
 * Sustained failure converges on 1; sustained success converges on 0.
 */
export function nextFailureRate(previous: number | undefined, failed: boolean): number {
  const prior = sanitizeRate(previous);
  if (prior === undefined) {
    return failed ? FAILURE_RATE_STEP : 0;
  }
  const raw = prior * FAILURE_RATE_DECAY + (failed ? FAILURE_RATE_STEP : 0);
  return Math.max(0, Math.min(1, raw));
}

/** Count one more recorded outcome. Corrupt history restarts the count. */
export function nextObservations(previous: number | undefined): number {
  if (previous === undefined || !Number.isFinite(previous) || previous < 0) return 1;
  return Math.floor(previous) + 1;
}

/** Maximum rolling window of resolve latency samples kept for median calculation. */
export const MAX_RESOLVE_MS_SAMPLES = 7;

function sanitizeResolveMs(value: number | undefined): number | undefined {
  if (value === undefined || !Number.isFinite(value) || value < 0) return undefined;
  return Math.round(value);
}

function computeMedian(samples: readonly number[]): number | undefined {
  if (samples.length === 0) return undefined;
  const sorted = [...samples].sort((left, right) => left - right);
  const middle = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) return sorted[middle];
  const left = sorted[middle - 1] ?? 0;
  const right = sorted[middle] ?? 0;
  return Math.round((left + right) / 2);
}

interface ResolveLatencySummary {
  readonly medianResolveMs?: number;
  readonly recentResolveMsSamples?: readonly number[];
}

function nextResolveLatency(
  existing: ProviderHealth | undefined,
  sample: number | undefined,
): ResolveLatencySummary {
  const priorRaw =
    existing?.recentResolveMsSamples ??
    (existing?.medianResolveMs !== undefined ? [existing.medianResolveMs] : []);
  const prior = priorRaw
    .map(sanitizeResolveMs)
    .filter((value): value is number => value !== undefined)
    .slice(-MAX_RESOLVE_MS_SAMPLES);
  const cleanSample = sanitizeResolveMs(sample);
  const samples =
    cleanSample !== undefined ? [...prior, cleanSample].slice(-MAX_RESOLVE_MS_SAMPLES) : prior;
  if (samples.length === 0) return {};
  return {
    medianResolveMs: computeMedian(samples),
    recentResolveMsSamples: samples,
  };
}

/**
 * Fold one player-observed stream outcome into the rolling survival rate.
 * A single failure starts at 0.5 so one glitch does not demote a provider; a
 * second failure drops to 0.35 and demotes it, and a single real play heals it.
 */
export function nextStreamSurvivalRate(previous: number | undefined, survived: boolean): number {
  const prior = sanitizeRate(previous);
  if (prior === undefined) return survived ? 1 : 0.5;
  if (!survived) return prior * FAILURE_RATE_DECAY;
  // However long it had been failing, it plays now: back to one failure short of demotion.
  return Math.min(1, Math.max(0.5, prior * FAILURE_RATE_DECAY + FAILURE_RATE_STEP));
}

/** What the player last saw, for as long as it says anything about now. */
function recentStreamEvidence(
  existing: ProviderHealth | undefined,
  at: string,
): Pick<ProviderHealth, "streamSurvivalRate" | "streamObservedAt" | "lastStreamFailed"> {
  const streamObservedAt = existing?.streamObservedAt ?? existing?.checkedAt;
  if (Date.parse(at) - Date.parse(streamObservedAt ?? "") >= DEGRADED_HEAL_MS) return {};
  const { streamSurvivalRate, lastStreamFailed } = existing ?? {};
  return streamSurvivalRate === undefined
    ? {}
    : { streamSurvivalRate, streamObservedAt, lastStreamFailed };
}

/**
 * Fold one resolve outcome into a provider's stored health record.
 *
 * Status still keys off the consecutive-failure streak, which is what makes a
 * provider recover the instant it succeeds again. The failure rate is the
 * slower-moving signal and is deliberately not allowed to set status on its
 * own here; that judgement lives in `provider-health-policy`.
 */
export function computeProviderHealthUpdate(
  existing: ProviderHealth | undefined,
  delta: ProviderHealthDelta,
): ProviderHealth {
  const succeeded = delta.outcome === "success";
  // A stall clears the streak but still counts against the rate: playback did
  // start, so the provider is not dead, but the attempt did not serve the user.
  const clearsStreak = succeeded || delta.outcome === "stalled";

  const consecutiveFailures = clearsStreak ? 0 : (existing?.consecutiveFailures ?? 0) + 1;
  const latency = nextResolveLatency(existing, delta.resolveMs);

  return {
    providerId: delta.providerId,
    status: consecutiveFailures >= 5 ? "down" : consecutiveFailures >= 2 ? "degraded" : "healthy",
    checkedAt: delta.at,
    ...latency,
    recentFailureRate: nextFailureRate(existing?.recentFailureRate, !succeeded),
    observations: nextObservations(existing?.observations),
    consecutiveFailures,
    subtitleSuccessRate: undefined,
    // This update renews `checkedAt`, which must not make old player failures recent again.
    ...recentStreamEvidence(existing, delta.at),
  };
}
