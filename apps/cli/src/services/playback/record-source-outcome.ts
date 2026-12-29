import { getBoundNetworkObserver } from "@/services/network/network-observation";
import { isOfflineNetworkFailure, type ProviderEngineResolveAttempt } from "@kunai/core";
import type { ProviderHealth, ProviderHealthDelta, ProviderId } from "@kunai/types";

import { computeProviderHealthUpdate, nextStreamSurvivalRate } from "./provider-health-observation";

const HEALTH_NEUTRAL_FAILURE_CODES = new Set([
  "cancelled",
  "unsupported-title",
  "not-found",
  "expired",
]);

/**
 * Derive provider health evidence from a settled engine attempt, including
 * thrown HTTP errors (such as 429 rate limits or 5xx responses) that never
 * built a full `ProviderResolveResult`. Aborted, offline and title-shaped
 * outcomes return null so they never blame a healthy source.
 */
export function providerHealthDeltaFromAttempt(
  attempt: ProviderEngineResolveAttempt,
): ProviderHealthDelta | null {
  if (attempt.aborted) return null;
  if (attempt.result?.healthDelta) {
    return attempt.result.failures.some((failure) => isOfflineNetworkFailure(failure))
      ? null
      : attempt.result.healthDelta;
  }
  const failure = attempt.failure ?? attempt.result?.failures[0];
  if (
    !failure ||
    isOfflineNetworkFailure(failure) ||
    HEALTH_NEUTRAL_FAILURE_CODES.has(failure.code)
  ) {
    return null;
  }
  return {
    providerId: attempt.providerId,
    outcome:
      failure.code === "timeout" ? "timeout" : failure.code === "blocked" ? "blocked" : "failure",
    at: failure.at ?? new Date().toISOString(),
  };
}

type HealthStore = {
  readonly get: (providerId: ProviderId) => ProviderHealth | undefined;
  readonly set: (health: ProviderHealth) => void;
};

export function recordSourceOutcome(
  store: HealthStore,
  delta: ProviderHealthDelta,
  onDown?: (providerId: ProviderId) => void,
): void {
  // A provably-shaky uplink makes timeout/failure evidence unreliable — the
  // provider may be fine while the local network drops packets. Counting
  // those attempts would degrade a healthy provider (and eventually fire the
  // default-provider warning) for a problem that is ours, not theirs.
  // Success and stalled still write: playback reaching the wire is real
  // evidence either way, and success is how a provider heals back.
  if (delta.outcome === "failure" || delta.outcome === "timeout") {
    const networkStatus = getBoundNetworkObserver()?.connectivity.getSnapshot().status;
    if (networkStatus === "limited" || networkStatus === "offline") return;
  }
  try {
    const next = computeProviderHealthUpdate(store.get(delta.providerId), delta);
    store.set(next);
    if (next.status === "down" && (delta.outcome === "failure" || delta.outcome === "timeout")) {
      onDown?.(delta.providerId);
    }
  } catch {
    // Health persistence is best-effort
  }
}

/**
 * Fold what the player actually observed into provider health. Resolve-time
 * success is not playback success: a source that answers with dead URLs or
 * placeholder clips keeps resetting `consecutiveFailures` at resolve, so
 * `streamSurvivalRate` carries player-side evidence across resolves until a
 * real play heals it.
 */
export function recordPlaybackStreamOutcome(
  store: HealthStore,
  input: {
    readonly providerId: ProviderId;
    readonly survived: boolean;
    readonly stalled?: boolean;
    readonly at: string;
  },
  onDown?: (providerId: string) => void,
): void {
  if (!input.survived) {
    const networkStatus = getBoundNetworkObserver()?.connectivity.getSnapshot().status;
    if (networkStatus === "limited" || networkStatus === "offline") return;
  }
  try {
    const existing = store.get(input.providerId);
    const next = {
      ...computeProviderHealthUpdate(existing, {
        providerId: input.providerId,
        outcome: input.survived ? "success" : input.stalled ? "stalled" : "failure",
        at: input.at,
      }),
      streamSurvivalRate: nextStreamSurvivalRate(existing?.streamSurvivalRate, input.survived),
      streamObservedAt: input.at,
      lastStreamFailed: !input.survived,
    };
    store.set(next);
    if (next.status === "down" && !input.survived && !input.stalled) {
      onDown?.(input.providerId);
    }
  } catch {
    // Health persistence is best-effort
  }
}
