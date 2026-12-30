import type {
  ProviderFailure,
  ProviderId,
  ProviderResolveInput,
  ProviderResolveResult,
  ProviderRuntimeContext,
} from "@kunai/types";

import { OfflineEvidenceTracker } from "./offline-evidence";
import type { ProviderEngineResolveAttempt, ProviderEngineResolveOutput } from "./provider-engine";
import type { ProviderEngineObserver } from "./provider-engine-events";
import {
  conflictsWithLanguage,
  failureFromResolveError,
  sleepWithAbort,
} from "./provider-engine-helpers";
import { isOfflineNetworkFailure } from "./provider-failure-classifier";
import type { CoreProviderModule } from "./provider-sdk";
import { ProviderResolveAbortError, ProviderResolveFailureError } from "./resolver";

/** Quiet hedge delays before a provider may start beyond the usual limit. */
const STALLED_AFTER_HEDGES = 2;

export type SingleAttemptOutcome =
  | { readonly ok: true; readonly result: ProviderResolveResult }
  | {
      readonly ok: false;
      readonly failure: ProviderFailure;
      readonly failureError: ProviderResolveFailureError | null;
      readonly attemptTimedOut: boolean;
    };

export interface HedgedResolveParams {
  readonly input: ProviderResolveInput;
  readonly candidateIds: readonly ProviderId[];
  readonly signal?: AbortSignal;
  readonly observer?: ProviderEngineObserver;
  readonly acceptResult?: (result: ProviderResolveResult) => boolean;
  readonly getModule: (providerId: ProviderId) => CoreProviderModule | undefined;
  readonly resolveSingleAttempt: (
    module: CoreProviderModule,
    input: ProviderResolveInput,
    providerId: ProviderId,
    attempt: number,
    signal?: AbortSignal,
    observer?: ProviderEngineObserver,
    acceptResult?: (result: ProviderResolveResult) => boolean,
    onStreamPace?: ProviderRuntimeContext["onStreamPace"],
  ) => Promise<SingleAttemptOutcome>;
  readonly now: () => string;
  readonly maxAttempts: number;
  readonly offlineEvidenceMaxAttempts: number;
  readonly retryDelayMs: number;
  readonly consecutiveOfflineThreshold: number;
  readonly hedgeDelayMs: number;
  readonly maxConcurrentCandidates: number;
  readonly extraCandidatesWhenStalled: number;
}

/**
 * Overlapping fallback. Sequential fallback gives a slow provider the whole
 * resolve budget before the next one is even contacted, so a 12s timeout with
 * 2 attempts burns 24s of a 45s budget on one candidate. Hedging starts the
 * next candidate after `hedgeDelayMs`. Untried providers always go before a
 * retry so a slow retryable error (such as a probe timeout) never blocks
 * healthy fallbacks, while retries remain queued at the tail so a lone working
 * retry is never lost.
 */
export async function resolveHedgedCandidates(
  params: HedgedResolveParams,
): Promise<ProviderEngineResolveOutput> {
  const {
    input,
    candidateIds,
    signal,
    observer,
    acceptResult,
    getModule,
    resolveSingleAttempt,
    now,
    maxAttempts,
    offlineEvidenceMaxAttempts,
    retryDelayMs,
    consecutiveOfflineThreshold,
    hedgeDelayMs,
    maxConcurrentCandidates,
    extraCandidatesWhenStalled,
  } = params;

  type SettlementBase = { readonly index: number; readonly providerId: ProviderId };
  type Settlement =
    | (SettlementBase & {
        readonly kind: "success";
        readonly result: ProviderResolveResult;
        readonly mismatch: boolean;
        readonly slow: boolean;
      })
    | (SettlementBase & {
        readonly kind: "failure";
        readonly attempt: number;
        readonly failure: ProviderFailure;
        readonly attemptTimedOut: boolean;
        readonly result?: ProviderResolveResult;
      })
    | (SettlementBase & { readonly kind: "aborted" });

  type InFlight = {
    readonly index: number;
    readonly providerId: ProviderId;
    readonly controller: AbortController;
    readonly settled: Promise<Settlement>;
  };

  type QueuedRetry = {
    readonly index: number;
    readonly providerId: ProviderId;
    readonly attempt: number;
  };

  const attempts: ProviderEngineResolveAttempt[] = [];
  const record = (outcome: Settlement) => {
    const { providerId, index } = outcome;
    if (outcome.kind === "aborted") attempts[index] = { providerId, aborted: true };
    else
      attempts[index] = {
        providerId,
        result: outcome.result,
        failure: outcome.kind === "failure" ? outcome.failure : undefined,
      };
  };
  const offlineEvidence = new OfflineEvidenceTracker(consecutiveOfflineThreshold);
  const inFlight = new Map<number, InFlight>();
  const retries: QueuedRetry[] = [];
  let nextIndex = 0;
  let spare: Extract<Settlement, { kind: "success" }> | undefined;
  let patience: ReturnType<typeof setTimeout> | undefined;
  let takeSpare: Promise<"spare"> | undefined;
  let stalledTimer: ReturnType<typeof setTimeout> | null = null;
  let stalledHedge: Promise<"stalled-hedge"> | null = null;

  const clearStalledHedge = () => {
    if (stalledTimer) clearTimeout(stalledTimer);
    stalledTimer = null;
    stalledHedge = null;
  };

  const abortAll = (reason?: Error): Promise<Settlement>[] => {
    const pending = [...inFlight.values()].map((entry) => entry.settled);
    for (const entry of inFlight.values()) entry.controller.abort(reason);
    inFlight.clear();
    return pending;
  };

  const recordSettledAttempts = async (pending: readonly Promise<Settlement>[]): Promise<void> => {
    for (const settled of await Promise.allSettled(pending)) {
      if (settled.status === "fulfilled") record(settled.value);
    }
  };

  const launchSlot = (
    index: number,
    providerId: ProviderId,
    attempt: number,
    delayMs = 0,
  ): ProviderId => {
    const controller = new AbortController();
    if (signal?.aborted) controller.abort(signal.reason);

    const slowUrls = new Set<string>();
    const runAttempt = async (): Promise<Settlement> => {
      try {
        if (delayMs > 0) await sleepWithAbort(delayMs, controller.signal);
        const module = getModule(providerId);
        if (!module) throw new Error(`Provider module not found: ${providerId}`);
        if (!module.manifest.mediaKinds.includes(input.mediaKind)) {
          return {
            kind: "failure",
            index,
            providerId,
            attempt,
            attemptTimedOut: false,
            failure: {
              providerId,
              code: "unsupported-title",
              message: `Provider ${providerId} does not support ${input.mediaKind} media`,
              retryable: false,
              at: now(),
            },
          };
        }
        const outcome = await resolveSingleAttempt(
          module,
          input,
          providerId,
          attempt,
          controller.signal,
          observer,
          acceptResult,
          (url, quick) => (quick ? slowUrls.delete(url) : slowUrls.add(url)),
        );
        if (outcome.ok) {
          const chosen =
            outcome.result.streams.find((s) => s.id === outcome.result.selectedStreamId) ??
            outcome.result.streams[0];
          return {
            kind: "success",
            index,
            providerId,
            result: outcome.result,
            mismatch: !!chosen && conflictsWithLanguage(input, chosen),
            slow: !!chosen?.url && slowUrls.has(chosen.url),
          };
        }
        return {
          kind: "failure",
          index,
          providerId,
          attempt,
          attemptTimedOut: outcome.attemptTimedOut,
          failure: outcome.failure,
          ...(outcome.failureError?.result ? { result: outcome.failureError.result } : {}),
        };
      } catch (error) {
        if (controller.signal.aborted || signal?.aborted) {
          return { kind: "aborted", index, providerId };
        }
        const failure = failureFromResolveError(error, providerId, now());
        return {
          kind: "failure",
          index,
          providerId,
          attempt,
          attemptTimedOut: false,
          failure,
          ...(error instanceof ProviderResolveFailureError && error.result
            ? { result: error.result }
            : {}),
        };
      }
    };

    const settled = runAttempt();
    inFlight.set(index, { index, providerId, controller, settled });
    return providerId;
  };

  /** Starts the next untried candidate, or a queued retry once every candidate has had a turn. */
  const launchNext = (allowRetry = true): ProviderId | null => {
    const providerId = candidateIds[nextIndex];
    if (providerId) {
      const index = nextIndex++;
      return launchSlot(index, providerId, 1);
    }
    if (!allowRetry) return null;
    const retry = retries.shift();
    if (!retry) return null;
    observer?.({
      type: "provider-retry-scheduled",
      providerId: retry.providerId,
      nextAttempt: retry.attempt,
      at: now(),
      delayMs: retryDelayMs,
    });
    return launchSlot(retry.index, retry.providerId, retry.attempt, retryDelayMs);
  };

  let pendingFromAbort: Promise<Settlement>[] = [];
  const onParentAbort = () => {
    pendingFromAbort = abortAll(signal?.reason);
  };
  signal?.addEventListener("abort", onParentAbort, { once: true });

  try {
    if (signal?.aborted) return { result: null, providerId: null, attempts: [] };
    launchNext();

    while (inFlight.size > 0) {
      if (signal?.aborted) break;

      const full = inFlight.size >= maxConcurrentCandidates;
      const canHedge =
        offlineEvidence.verdict !== "offline" &&
        nextIndex < candidateIds.length &&
        inFlight.size < maxConcurrentCandidates + extraCandidatesWhenStalled;
      if (!full || !canHedge) clearStalledHedge();

      let hedgeTimer: ReturnType<typeof setTimeout> | null = null;
      const racers: Array<Promise<Settlement | "hedge" | "stalled-hedge" | "spare">> = [
        ...inFlight.values(),
      ].map((entry) => entry.settled);
      if (takeSpare) racers.push(takeSpare);
      if (canHedge) {
        if (full) {
          // Keep the stalled countdown ticking across fast non-matches so a
          // quick `not-found` replacing a slot does not delay the backup.
          if (!stalledHedge) {
            const delayMs = hedgeDelayMs * STALLED_AFTER_HEDGES;
            stalledHedge = new Promise<"stalled-hedge">((resolve) => {
              stalledTimer = setTimeout(() => resolve("stalled-hedge"), delayMs);
            });
          }
          racers.push(stalledHedge);
        } else {
          racers.push(
            new Promise<"hedge">((resolve) => {
              hedgeTimer = setTimeout(() => resolve("hedge"), hedgeDelayMs);
            }),
          );
        }
      }

      const outcome = await Promise.race(racers);
      if (hedgeTimer) clearTimeout(hedgeTimer);

      if (outcome === "spare" || signal?.aborted) break;
      if (outcome === "hedge" || outcome === "stalled-hedge") {
        const delayMs =
          outcome === "stalled-hedge" ? hedgeDelayMs * STALLED_AFTER_HEDGES : hedgeDelayMs;
        if (outcome === "stalled-hedge") clearStalledHedge();
        const slowest = [...inFlight.values()][0];
        const hedgedProviderId = launchNext(false);
        if (slowest && hedgedProviderId) {
          observer?.({
            type: "provider-hedge-started",
            fromProviderId: slowest.providerId,
            toProviderId: hedgedProviderId,
            at: now(),
            hedgeDelayMs: delayMs,
          });
        }
        continue;
      }

      inFlight.delete(outcome.index);
      const providerId = outcome.providerId;

      record(outcome);
      if (outcome.kind === "aborted") continue;
      if (outcome.kind === "success") {
        // An answer proves the network works, whatever earlier name lookups said.
        offlineEvidence.recordReachable();
        if (outcome.slow || outcome.mismatch) {
          // Prefer the requested version, without restarting the wait.
          if (!spare || (spare.mismatch && !outcome.mismatch)) spare = outcome;
          takeSpare ??= new Promise<"spare">((resolve) => {
            patience = setTimeout(() => resolve("spare"), 1_200);
          });
          if (inFlight.size < maxConcurrentCandidates && offlineEvidence.verdict !== "offline") {
            launchNext(false);
          }
          continue;
        }
        await recordSettledAttempts(abortAll(new ProviderResolveAbortError()));
        return { result: outcome.result, providerId, attempts };
      }

      if (offlineEvidence.record(providerId, outcome.failure) === "offline") {
        // An outstanding response may still prove connectivity. Only report
        // skipped providers once no pending attempt can change the verdict.
        if (inFlight.size) continue;
        const skipped = candidateIds.slice(nextIndex);
        if (skipped.length > 0) {
          observer?.({
            type: "provider-fallback-halted",
            fromProviderId: providerId,
            skippedProviderIds: skipped,
            reason: "offline",
            at: now(),
            failure: outcome.failure,
          });
        }
        continue;
      }

      const canRetryLater =
        outcome.attempt < maxAttempts &&
        outcome.failure.retryable &&
        outcome.failure.code !== "rate-limited" &&
        outcome.failure.code !== "blocked" &&
        (!outcome.attemptTimedOut ||
          (nextIndex >= candidateIds.length && retries.length === 0 && inFlight.size === 0)) &&
        (!isOfflineNetworkFailure(outcome.failure) ||
          outcome.attempt < Math.min(maxAttempts, offlineEvidenceMaxAttempts));
      if (canRetryLater) {
        retries.push({ index: outcome.index, providerId, attempt: outcome.attempt + 1 });
      }

      if (inFlight.size < maxConcurrentCandidates) {
        const nextProviderId = candidateIds[nextIndex];
        if (nextProviderId) {
          observer?.({
            type: "provider-fallback-started",
            fromProviderId: providerId,
            toProviderId: nextProviderId,
            at: now(),
            failure: outcome.failure,
          });
          launchNext(false);
        } else if (retries.length > 0) {
          launchNext(true);
        }
      }
    }

    await recordSettledAttempts([
      ...pendingFromAbort,
      ...abortAll(new ProviderResolveAbortError()),
    ]);
    if (spare && !signal?.aborted) {
      return { result: spare.result, providerId: spare.providerId, attempts };
    }
    return { result: null, providerId: null, attempts };
  } finally {
    clearStalledHedge();
    clearTimeout(patience);
    signal?.removeEventListener("abort", onParentAbort);
    abortAll(new ProviderResolveAbortError());
  }
}
