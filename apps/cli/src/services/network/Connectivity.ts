import {
  classifyNetworkFailure,
  failureHost,
  isSystemOffline,
  OFFLINE_DISTINCT_HOST_THRESHOLD,
  type NetworkEvidence,
  type NetworkSnapshot,
} from "./NetworkStatus";

/**
 * Reactive connectivity seam: user intent (offline mode) AND runtime network reality.
 * Single source of truth for "can Kunai do online work right now?"
 */
export class Connectivity {
  private readonly subscribers = new Set<() => void>();
  private readonly failedHosts = new Set<string>();
  private snapshot: NetworkSnapshot = {
    status: "online",
    checkedAt: Date.now(),
    evidence: "startup-probe",
  };

  constructor(private readonly getOfflineMode: () => boolean) {}

  /** Whether online provider/search work is allowed right now. */
  isOnline(): boolean {
    if (this.getOfflineMode()) return false;
    return this.snapshot.status === "online" || this.snapshot.status === "limited";
  }

  getSnapshot(): NetworkSnapshot {
    return this.snapshot;
  }

  subscribe(listener: () => void): () => void {
    this.subscribers.add(listener);
    return () => {
      this.subscribers.delete(listener);
    };
  }

  /** Call when persisted config affecting connectivity changes (e.g. offlineMode toggle). */
  notifyIntentChanged(): void {
    this.notify();
  }

  recordSuccess(evidence: NetworkEvidence = "startup-probe", message?: string): void {
    if (this.getOfflineMode()) return;
    this.failedHosts.clear();
    this.snapshot = {
      status: "online",
      checkedAt: Date.now(),
      evidence,
      message,
    };
    this.notify();
  }

  recordFailure(message: string, evidence: NetworkEvidence): void {
    if (this.getOfflineMode()) return;
    if (isSystemOffline(message)) {
      this.publish("offline", evidence, message);
      return;
    }
    const classified = classifyNetworkFailure(message);
    // Provider, poster, and subtitle hosts are often DNS-sinkholed while the
    // rest of the network works. They must not count toward a machine-wide outage.
    if (classified !== "offline" || isEndpointScoped(evidence)) {
      const status = this.snapshot.status === "offline" ? "offline" : "limited";
      this.publish(status, evidence, message);
      return;
    }
    this.failedHosts.add(failureHost(message) ?? "unspecified");
    const widespread = this.failedHosts.size >= OFFLINE_DISTINCT_HOST_THRESHOLD;
    const status = this.snapshot.status === "offline" || widespread ? "offline" : "limited";
    this.publish(status, evidence, message);
  }

  private publish(
    status: NetworkSnapshot["status"],
    evidence: NetworkEvidence,
    message?: string,
  ): void {
    this.snapshot = {
      status,
      checkedAt: Date.now(),
      evidence,
      message,
    };
    this.notify();
  }

  private notify(): void {
    for (const listener of this.subscribers) {
      listener();
    }
  }
}

function isEndpointScoped(evidence: NetworkEvidence): boolean {
  return (
    evidence === "provider-error" || evidence === "poster-error" || evidence === "subtitle-error"
  );
}
