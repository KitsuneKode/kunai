import type { ProviderId } from "./index";

export interface ProviderHealth {
  readonly providerId: ProviderId;
  readonly status: "healthy" | "degraded" | "down" | "unknown";
  readonly checkedAt: string;
  readonly medianResolveMs?: number;
  readonly recentResolveMsSamples?: readonly number[];
  readonly recentFailureRate?: number;
  /** Outcomes backing `recentFailureRate`; consumers gate on sample depth before acting. */
  readonly observations?: number;
  readonly consecutiveFailures?: number;
  readonly subtitleSuccessRate?: number;
  readonly streamSurvivalRate?: number;
  /** When a player last said how a stream went. Checks renew `checkedAt`, never this. */
  readonly streamObservedAt?: string;
  readonly lastStreamFailed?: boolean;
}

export interface ProviderHealthDelta {
  readonly providerId: ProviderId;
  readonly outcome: "success" | "failure" | "timeout" | "blocked" | "stalled";
  readonly resolveMs?: number;
  readonly at: string;
}
