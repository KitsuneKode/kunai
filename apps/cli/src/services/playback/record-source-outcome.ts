import { getBoundNetworkObserver } from "@/services/network/network-observation";
import type { ProviderHealth, ProviderHealthDelta, ProviderId } from "@kunai/types";

import { computeProviderHealthUpdate } from "./provider-health-observation";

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
