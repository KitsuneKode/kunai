import { classifyProviderFailure } from "@/domain/provider/ProviderFailureClassifier";
import { getBoundNetworkObserver } from "@/services/network/network-observation";
import {
  isOfflineNetworkFailure,
  resolveProviderId,
  type ProviderEngineResolveAttempt,
} from "@kunai/core";

import type {
  CountableTitleProviderFailure,
  TitleProviderHealthService,
} from "./TitleProviderHealthService";

function classifyTitleProviderFailure(
  failure: NonNullable<ProviderEngineResolveAttempt["failure"]>,
): CountableTitleProviderFailure | null {
  if (isOfflineNetworkFailure(failure)) return null;
  switch (classifyProviderFailure(failure).failureClass) {
    case "timeout":
      return "timeout";
    case "provider-parse":
      return "parse";
    case "provider-empty":
      return "no-streams";
    case "expired-stream":
      return "dead-stream";
    default:
      return null;
  }
}

/**
 * Record per-title provider outcomes across all settled engine attempts.
 *
 * Recording only the requested primary provider left fallback failures (and
 * failing previously-suggested providers) invisible on subsequent resolves, and
 * prevented a succeeding fallback from healing an earlier failure on this title.
 * Offline and limited uplinks never record failures, while clean successes still
 * heal stale per-title records.
 */
export function recordTitleProviderResolveOutcomes(input: {
  readonly titleProviderHealth:
    | Pick<TitleProviderHealthService, "recordFailure" | "recordCleanSuccess">
    | undefined;
  readonly titleId: string;
  readonly attempts: readonly ProviderEngineResolveAttempt[];
  readonly resolvedProviderId: string | null;
  readonly signalAborted: boolean;
}): void {
  const { titleProviderHealth, titleId, attempts, resolvedProviderId, signalAborted } = input;
  if (!titleProviderHealth || signalAborted) return;

  const seen = new Set<string>();
  const winnerCanonical = resolvedProviderId ? resolveProviderId(resolvedProviderId) : null;
  if (resolvedProviderId && winnerCanonical) {
    seen.add(winnerCanonical);
    titleProviderHealth.recordCleanSuccess(titleId, resolvedProviderId);
  }

  const networkStatus = getBoundNetworkObserver()?.connectivity.getSnapshot().status;
  if (networkStatus === "offline" || networkStatus === "limited") return;

  for (const attempt of attempts) {
    if (attempt.aborted) continue;
    const canonical = resolveProviderId(attempt.providerId);
    if (seen.has(canonical)) continue;
    const failure = attempt.failure ?? attempt.result?.failures[0];
    if (!failure) continue;
    const kind = classifyTitleProviderFailure(failure);
    if (!kind) continue;
    seen.add(canonical);
    const fallbackId =
      resolvedProviderId && winnerCanonical !== canonical ? resolvedProviderId : undefined;
    titleProviderHealth.recordFailure(titleId, attempt.providerId, fallbackId, kind);
  }
}
