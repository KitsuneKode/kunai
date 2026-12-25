import { getBoundNetworkObserver } from "@/services/network/network-observation";
import type { ProviderHealth, ProviderHealthDelta, ProviderId } from "@kunai/types";

import { computeProviderHealthUpdate, nextStreamSurvivalRate } from "./provider-health-observation";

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
    if (
      input.survived &&
      (existing?.streamSurvivalRate === undefined || existing.streamSurvivalRate >= 1)
    ) {
      return;
    }
    const streamSurvivalRate = nextStreamSurvivalRate(existing?.streamSurvivalRate, input.survived);
    const next = input.survived
      ? {
          ...existing,
          providerId: input.providerId,
          // It played, so an older verdict must not be renewed with the time.
          status: "healthy" as const,
          consecutiveFailures: 0,
          checkedAt: input.at,
          streamSurvivalRate,
        }
      : {
          ...computeProviderHealthUpdate(existing, {
            providerId: input.providerId,
            outcome: input.stalled ? "stalled" : "failure",
            at: input.at,
          }),
          streamSurvivalRate,
        };
    store.set(next);
    if (next.status === "down" && !input.survived && !input.stalled) {
      onDown?.(input.providerId);
    }
  } catch {
    // Health persistence is best-effort
  }
}
