import {
  createProviderCycleFailureError,
  isAbortError,
  ProviderCycleFailureError,
} from "@kunai/core";
import type { ProviderCycleCandidate, ProviderCycleFailure } from "@kunai/types";

export const RIVESTREAM_CONSECUTIVE_SCRAPER_TIMEOUT_LIMIT = 3;
export function isRivestreamAbortOrTimeoutError(error: unknown): boolean {
  return error instanceof Error && (error.name === "AbortError" || error.name === "TimeoutError");
}

/**
 * Timeouts of `GET /api/provider` — the shared scraper — not of a later CDN probe.
 *
 * The cycle engine stamps `candidate-timeout` on whichever step was still
 * running when its own timer fired. Identity on the failure object is the
 * only way the stop predicate can tell those apart: the class is the same.
 */
const rivestreamScraperTimeouts = new WeakSet<ProviderCycleFailure>();

export function isRivestreamScraperTimeout(failure: ProviderCycleFailure): boolean {
  return rivestreamScraperTimeouts.has(failure);
}

export function isRivestreamScraperFetchTimeout(
  error: Error,
  cancelSignal: AbortSignal | undefined,
): boolean {
  // A user cancel aborts the in-flight scraper fetch too. That is the
  // engine's cancellation, not a hung front door.
  if (cancelSignal?.aborted && isAbortError(error)) return false;
  return isRivestreamAbortOrTimeoutError(error);
}

export function rivestreamScraperTimeoutFailure(
  candidate: ProviderCycleCandidate,
  provider: string,
  at: string,
): ProviderCycleFailureError {
  const error = createProviderCycleFailureError(candidate, {
    failureClass: "candidate-timeout",
    message: `Rivestream scraper timed out fetching ${provider}`,
    retryable: true,
    at,
  });
  rivestreamScraperTimeouts.add(error.failure);
  return error;
}

/**
 * Whether a failure should end the whole Rivestream walk.
 *
 * A single `GET /api/provider` timeout can be one slow upstream backend while
 * other backends still answer HTTP 200, so scraper timeouts only stop the walk
 * once {@link RIVESTREAM_CONSECUTIVE_SCRAPER_TIMEOUT_LIMIT} happen in a row
 * without an intervening response. A `candidate-timeout` from the cycle timer
 * is one service's manifest or stream probe and never stops the walk. An
 * endpoint-scoped refusal names one service's own stream CDN, so it never ends
 * the walk.
 */
export function shouldStopRivestreamWalk(
  failure: ProviderCycleFailure,
  consecutiveScraperTimeouts: number = RIVESTREAM_CONSECUTIVE_SCRAPER_TIMEOUT_LIMIT,
): boolean {
  return (
    (isRivestreamScraperTimeout(failure) &&
      consecutiveScraperTimeouts >= RIVESTREAM_CONSECUTIVE_SCRAPER_TIMEOUT_LIMIT) ||
    (failure.failureClass === "candidate-blocked" && failure.endpointScoped !== true)
  );
}
