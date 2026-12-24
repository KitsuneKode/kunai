import type { ProviderFailure, ProviderId } from "@kunai/types";

/** What the engine reports while it tries sources, for traces and the wait screen. */
export type ProviderEngineEvent =
  | {
      readonly type: "provider-attempt-started";
      readonly providerId: ProviderId;
      readonly attempt: number;
      readonly at: string;
    }
  | {
      readonly type: "provider-attempt-succeeded";
      readonly providerId: ProviderId;
      readonly attempt: number;
      readonly at: string;
      readonly elapsedMs: number;
    }
  | {
      readonly type: "provider-attempt-failed";
      readonly providerId: ProviderId;
      readonly attempt: number;
      readonly at: string;
      readonly elapsedMs: number;
      readonly failure: ProviderFailure;
    }
  | {
      readonly type: "provider-retry-scheduled";
      readonly providerId: ProviderId;
      readonly nextAttempt: number;
      readonly at: string;
      readonly delayMs: number;
    }
  | {
      readonly type: "provider-fallback-started";
      readonly fromProviderId: ProviderId;
      readonly toProviderId: ProviderId;
      readonly at: string;
      readonly failure: ProviderFailure;
    }
  | {
      /**
       * A candidate was started *alongside* a still-running one rather than
       * after it failed. Distinct from fallback so traces do not imply the
       * previous provider was finished.
       */
      readonly type: "provider-hedge-started";
      readonly fromProviderId: ProviderId;
      readonly toProviderId: ProviderId;
      readonly at: string;
      readonly hedgeDelayMs: number;
    }
  | {
      /**
       * Fallback stopped with candidates still untried. Without this, an
       * offline break looks identical to "no candidates remained" in traces.
       */
      readonly type: "provider-fallback-halted";
      readonly fromProviderId: ProviderId;
      readonly skippedProviderIds: readonly ProviderId[];
      readonly reason: "offline";
      readonly at: string;
      readonly failure: ProviderFailure;
    };

export type ProviderEngineObserver = (event: ProviderEngineEvent) => void;
