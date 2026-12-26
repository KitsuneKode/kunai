import type {
  ProviderCachePort,
  EndpointHealthPort,
  ProviderFailure,
  ProviderId,
  ProviderAuthPort,
  ProviderFetchPort,
  ProviderResolveInput,
  ProviderResolveResult,
  ProviderRuntimeContext,
  ProviderTitleBridgePort,
  ProviderTraceEvent,
} from "@kunai/types";
import { isProviderResolveResultResolved } from "@kunai/types";

import { DEFAULT_CONSECUTIVE_OFFLINE_THRESHOLD, OfflineEvidenceTracker } from "./offline-evidence";
import {
  guardEndpointHealthAgainstCancellation,
  ProviderAttemptTimeoutError,
} from "./provider-attempt-cancellation";
import type { ProviderEngineObserver } from "./provider-engine-events";
import {
  createAttemptTimeoutError,
  elapsedMs,
  failureFromResolveError,
  isAttemptTimeoutError,
  withAttemptResolveMs,
} from "./provider-engine-helpers";
import { isOfflineNetworkFailure } from "./provider-failure-classifier";
import { resolveProviderIdAlias } from "./provider-id-aliases";
import type { CoreProviderModule } from "./provider-sdk";
import { createProviderRuntimeContext } from "./provider-sdk";
import {
  createProviderResolveFailureError,
  ProviderResolveAbortError,
  ProviderResolveFailureError,
} from "./resolver";

export function resolveProviderId(providerId: ProviderId): ProviderId {
  return resolveProviderIdAlias(providerId);
}

export interface ProviderEngineOptions {
  readonly modules: readonly CoreProviderModule[];
  readonly maxAttempts?: number;
  readonly attemptTimeoutMs?: number;
  readonly retryDelayMs?: number;
  readonly now?: () => string;
  readonly auth?: ProviderAuthPort;
  readonly fetch?: ProviderFetchPort | ProviderFetchPortFactory;
  readonly endpointHealth?: EndpointHealthPort;
  readonly cache?: ProviderCachePort;
  readonly titleBridge?: ProviderTitleBridgePort;
  /**
   * How many consecutive providers must fail with reliable offline-evidence
   * before the engine abandons all remaining candidates.  On a glitchy network
   * a single DNS flake from one provider should not kill every fallback; a
   * cluster of them across different providers is a genuine offline signal.
   * Default 2.
   */
  readonly consecutiveOfflineThreshold?: number;
  /**
   * Start the next candidate this long after the current one begins, rather
   * than waiting for it to fully exhaust. Sequential fallback spends the whole
   * resolve budget on one slow provider; hedging overlaps them and takes the
   * first success.
   *
   * 0 (the default) keeps fallback strictly sequential — which also keeps the
   * user's provider priority authoritative, since with hedging the fastest
   * responder wins rather than the highest-ranked one.
   */
  readonly hedgeDelayMs?: number;
  /** Providers allowed to resolve concurrently while hedging. Default 2. */
  readonly maxConcurrentCandidates?: number;
  /**
   * When every running provider is still silent after `STALLED_AFTER_HEDGES`
   * hedge delays, start this many more, one per such wait. Without it three
   * slow providers hold back a fourth that would have answered at once.
   * Default 0.
   */
  readonly extraCandidatesWhenStalled?: number;
}

export type ProviderFetchPortFactory = (providerId: ProviderId) => ProviderFetchPort | undefined;

export interface ProviderEngineResolveAttempt {
  readonly providerId: ProviderId;
  readonly result?: ProviderResolveResult;
  readonly failure?: ProviderFailure;
  /**
   * The candidate was in flight when the resolve was cancelled — by the
   * caller, by the deadline, or because a hedged sibling won first. It carries
   * no failure because the provider never produced one; omitting the attempt
   * entirely would hide the last thing that actually happened.
   */
  readonly aborted?: boolean;
}

export interface ProviderEngineResolveOutput {
  readonly result: ProviderResolveResult | null;
  readonly providerId: ProviderId | null;
  readonly attempts: readonly ProviderEngineResolveAttempt[];
}

/** Writable draft of {@link ProviderEngineResolveAttempt} for staged construction. */
type MutableFailureAttempt = {
  providerId: ProviderId;
  failure: ProviderFailure;
  result?: ProviderResolveResult;
};

const DEFAULT_MAX_ATTEMPTS = 3;
const DEFAULT_TIMEOUT_MS = 30_000;
const DEFAULT_RETRY_DELAY_MS = 250;
/**
 * Offline evidence from a single provider is weak, but retrying a genuinely
 * unreachable host is wasted time when fallback candidates remain. One extra
 * attempt covers a transient resolver blip (EAI_AGAIN) without burning the
 * full attempt budget on a dead domain.
 */
const OFFLINE_EVIDENCE_MAX_ATTEMPTS = 2;
const DEFAULT_HEDGE_DELAY_MS = 0;
const DEFAULT_MAX_CONCURRENT_CANDIDATES = 3;
/** Quiet hedge delays before a provider may start beyond the usual limit. */
const STALLED_AFTER_HEDGES = 3;

export class ProviderEngine {
  private readonly modulesById = new Map<ProviderId, CoreProviderModule>();
  private _modules: CoreProviderModule[];
  get modules(): readonly CoreProviderModule[] {
    return this._modules;
  }
  private readonly maxAttempts: number;
  private readonly attemptTimeoutMs: number;
  private readonly retryDelayMs: number;
  private readonly now: () => string;
  private readonly auth?: ProviderAuthPort;
  private readonly fetch?: ProviderFetchPort | ProviderFetchPortFactory;
  private readonly endpointHealth?: EndpointHealthPort;
  private readonly cache?: ProviderCachePort;
  private readonly titleBridge?: ProviderTitleBridgePort;
  private readonly consecutiveOfflineThreshold: number;
  private readonly hedgeDelayMs: number;
  private readonly maxConcurrentCandidates: number;
  private readonly extraCandidatesWhenStalled: number;

  constructor(opts: ProviderEngineOptions) {
    this._modules = [...opts.modules];
    this.maxAttempts = opts.maxAttempts ?? DEFAULT_MAX_ATTEMPTS;
    this.attemptTimeoutMs = opts.attemptTimeoutMs ?? DEFAULT_TIMEOUT_MS;
    this.retryDelayMs = opts.retryDelayMs ?? DEFAULT_RETRY_DELAY_MS;
    this.consecutiveOfflineThreshold =
      opts.consecutiveOfflineThreshold ?? DEFAULT_CONSECUTIVE_OFFLINE_THRESHOLD;
    this.extraCandidatesWhenStalled = Math.max(0, opts.extraCandidatesWhenStalled ?? 0);
    this.hedgeDelayMs = Math.max(0, opts.hedgeDelayMs ?? DEFAULT_HEDGE_DELAY_MS);
    this.maxConcurrentCandidates = Math.max(
      1,
      opts.maxConcurrentCandidates ?? DEFAULT_MAX_CONCURRENT_CANDIDATES,
    );
    this.now = opts.now ?? (() => new Date().toISOString());
    this.auth = opts.auth;
    this.fetch = opts.fetch;
    this.endpointHealth = opts.endpointHealth;
    this.cache = opts.cache;
    this.titleBridge = opts.titleBridge;

    for (const module of opts.modules) {
      if (this.modulesById.has(module.providerId)) {
        throw new Error(`Duplicate provider module id: ${module.providerId}`);
      }
      this.modulesById.set(module.providerId, module);
    }
  }

  /** Add a provider module live without restarting the engine. */
  registerModule(module: CoreProviderModule): void {
    if (this.modulesById.has(module.providerId)) return;
    this.modulesById.set(module.providerId, module);
    this._modules = [...this._modules, module];
  }

  /** Remove a provider module live so future lookups and resolves stop using it. */
  unregisterModule(providerId: ProviderId): void {
    if (!this.modulesById.delete(providerId)) return;
    this._modules = this._modules.filter((module) => module.providerId !== providerId);
  }

  get(providerId: ProviderId): CoreProviderModule | undefined {
    return this.modulesById.get(resolveProviderId(providerId));
  }

  getManifest(providerId: ProviderId) {
    return this.modulesById.get(resolveProviderId(providerId))?.manifest;
  }

  getProviderIds(): ProviderId[] {
    return [...this.modulesById.keys()];
  }

  createRuntimeContext(providerId: ProviderId, signal?: AbortSignal): ProviderRuntimeContext {
    return createProviderRuntimeContext({
      now: this.now,
      providerId,
      signal,
      retryPolicy: { maxAttempts: this.maxAttempts },
      fetch: resolveFetchPort(this.fetch, providerId),
      auth: this.auth,
      // Same rule as the attempt path: a cancelled caller must not leave
      // failure evidence against an endpoint that was merely interrupted.
      endpointHealth: this.endpointHealth
        ? guardEndpointHealthAgainstCancellation(this.endpointHealth, signal)
        : undefined,
      titleBridge: this.titleBridge,
      cache: this.cache,
    });
  }

  async resolve(
    input: ProviderResolveInput,
    providerId: ProviderId,
    signal?: AbortSignal,
    observer?: ProviderEngineObserver,
    hasFallback?: () => boolean,
    acceptResult?: (result: ProviderResolveResult) => boolean,
  ): Promise<ProviderResolveResult> {
    const resolvedProviderId = resolveProviderId(providerId);
    const module = this.modulesById.get(resolvedProviderId);
    if (!module) {
      throw new Error(`Provider module not found: ${providerId}`);
    }
    if (!module.manifest.mediaKinds.includes(input.mediaKind)) {
      throw new ProviderResolveFailureError({
        providerId,
        code: "unsupported-title",
        message: `Provider ${providerId} does not support ${input.mediaKind} media`,
        retryable: false,
        at: this.now(),
      });
    }

    for (let attempt = 1; attempt <= this.maxAttempts; attempt++) {
      if (signal?.aborted) throw this.abortError();

      const startedAt = this.now();
      observer?.({ type: "provider-attempt-started", providerId, attempt, at: startedAt });

      let failure: ProviderFailure | null = null;
      let failureError: ProviderResolveFailureError | null = null;
      try {
        const result = await this.resolveWithTimeout(module, input, startedAt, signal);
        const finishedAt = this.now();

        if (result && isProviderResolveResultResolved(result)) {
          if (acceptResult && !acceptResult(result)) {
            failure = {
              providerId,
              code: "expired",
              message: `Provider ${providerId} returned only blocked streams`,
              retryable: false,
              at: finishedAt,
            };
            failureError = new ProviderResolveFailureError(failure);
            observer?.({
              type: "provider-attempt-failed",
              providerId,
              attempt,
              at: finishedAt,
              elapsedMs: elapsedMs(startedAt, finishedAt),
              failure,
            });
          } else {
            const durationMs = elapsedMs(startedAt, finishedAt);
            observer?.({
              type: "provider-attempt-succeeded",
              providerId,
              attempt,
              at: finishedAt,
              elapsedMs: durationMs,
            });
            return withAttemptResolveMs(result, durationMs);
          }
        } else {
          failureError = result ? createProviderResolveFailureError(result) : null;
          failure = failureError
            ? failureError.failure
            : {
                providerId,
                code: "not-found",
                message: `Provider ${providerId} did not return a stream`,
                retryable: true,
                at: finishedAt,
              };
          observer?.({
            type: "provider-attempt-failed",
            providerId,
            attempt,
            at: finishedAt,
            elapsedMs: elapsedMs(startedAt, finishedAt),
            failure,
          });
        }
      } catch (error) {
        if (error instanceof ProviderResolveAbortError) throw error;
        const finishedAt = this.now();
        failure = failureFromResolveError(error, providerId, finishedAt);
        failureError = error instanceof ProviderResolveFailureError ? error : null;
        observer?.({
          type: "provider-attempt-failed",
          providerId,
          attempt,
          at: finishedAt,
          elapsedMs: elapsedMs(startedAt, finishedAt),
          failure,
        });
      }

      if (signal?.aborted) throw this.abortError();

      // Offline evidence caps this provider's budget early (a lone resolver blip
      // still earns one more attempt). Our own attempt timeout already spent a
      // whole window, so a waiting fallback candidate gets the next one instead.
      const budgetSpent =
        (isOfflineNetworkFailure(failure) &&
          attempt >= Math.min(this.maxAttempts, OFFLINE_EVIDENCE_MAX_ATTEMPTS)) ||
        (isAttemptTimeoutError(failureError) && hasFallback?.() === true);
      if (attempt >= this.maxAttempts || !failure.retryable || budgetSpent) {
        if (failureError) throw failureError;
        throw new ProviderResolveFailureError({
          providerId,
          code: failure.code,
          message:
            attempt >= this.maxAttempts && failure.code === "not-found"
              ? `Provider ${providerId} did not return a stream after ${this.maxAttempts} attempts`
              : failure.message,
          retryable: false,
          at: this.now(),
        });
      }

      observer?.({
        type: "provider-retry-scheduled",
        providerId,
        nextAttempt: attempt + 1,
        at: this.now(),
        delayMs: this.retryDelayMs,
      });
      if (this.retryDelayMs > 0) {
        await this.sleepWithAbort(this.retryDelayMs, signal);
      }
    }

    throw new Error(`Provider ${providerId} exhausted after ${this.maxAttempts} attempts`);
  }

  async resolveWithFallback(
    input: ProviderResolveInput,
    candidateIds: readonly ProviderId[],
    signal?: AbortSignal,
    observer?: ProviderEngineObserver,
    acceptResult?: (result: ProviderResolveResult) => boolean,
  ): Promise<ProviderEngineResolveOutput> {
    const usable = candidateIds.filter((id): id is ProviderId => Boolean(id));
    if (this.hedgeDelayMs <= 0 || usable.length <= 1) {
      return this.resolveSequentially(input, usable, signal, observer, acceptResult);
    }
    return this.resolveHedged(input, usable, signal, observer, acceptResult);
  }

  private async resolveSequentially(
    input: ProviderResolveInput,
    candidateIds: readonly ProviderId[],
    signal?: AbortSignal,
    observer?: ProviderEngineObserver,
    acceptResult?: (result: ProviderResolveResult) => boolean,
  ): Promise<ProviderEngineResolveOutput> {
    const attempts: ProviderEngineResolveAttempt[] = [];
    const offlineEvidence = new OfflineEvidenceTracker(this.consecutiveOfflineThreshold);

    for (let index = 0; index < candidateIds.length; index++) {
      const providerId = candidateIds[index];
      if (!providerId || signal?.aborted) break;

      try {
        const queued = () => index + 1 < candidateIds.length;
        const result = await this.resolve(
          input,
          providerId,
          signal,
          observer,
          queued,
          acceptResult,
        );
        attempts.push({ providerId, result });
        return { result, providerId, attempts };
      } catch (error) {
        if (signal?.aborted) {
          attempts.push({ providerId, aborted: true });
          break;
        }

        const failure: ProviderFailure =
          error instanceof ProviderResolveFailureError
            ? error.failure
            : {
                providerId,
                code: "unknown",
                message: error instanceof Error ? error.message : String(error),
                retryable: true,
                at: this.now(),
              };

        attempts.push({
          providerId,
          failure,
          ...(error instanceof ProviderResolveFailureError && error.result
            ? { result: error.result }
            : {}),
        });

        const verdict = offlineEvidence.record(providerId, failure);
        const nextProviderId = candidateIds[index + 1];

        // Offline evidence only ends the chain once enough *distinct* providers
        // agree. One domain failing to resolve is not proof the uplink is down,
        // and abandoning the remaining candidates on that basis strands the
        // user on a network that is merely glitchy.
        if (verdict === "offline") {
          if (nextProviderId) {
            observer?.({
              type: "provider-fallback-halted",
              fromProviderId: providerId,
              skippedProviderIds: candidateIds.slice(index + 1).filter(Boolean),
              reason: "offline",
              at: this.now(),
              failure,
            });
          }
          break;
        }

        if (!nextProviderId) break;

        observer?.({
          type: "provider-fallback-started",
          fromProviderId: providerId,
          toProviderId: nextProviderId,
          at: this.now(),
          failure,
        });
      }
    }

    return {
      result: null,
      providerId: null,
      attempts,
    };
  }

  /**
   * Overlapping fallback. Sequential fallback gives a slow provider the whole
   * resolve budget before the next one is even contacted, so a 12s timeout with
   * 2 attempts burns 24s of a 45s budget on one candidate. Hedging starts the
   * next candidate after `hedgeDelayMs` and takes whichever finishes first.
   *
   * Losing candidates are aborted as soon as a winner appears, so at most
   * `maxConcurrentCandidates` providers are ever in flight.
   */
  private async resolveHedged(
    input: ProviderResolveInput,
    candidateIds: readonly ProviderId[],
    signal?: AbortSignal,
    observer?: ProviderEngineObserver,
    acceptResult?: (result: ProviderResolveResult) => boolean,
  ): Promise<ProviderEngineResolveOutput> {
    type SettlementBase = { readonly index: number; readonly providerId: ProviderId };
    type Settlement =
      | (SettlementBase & { readonly kind: "success"; readonly result: ProviderResolveResult })
      | (SettlementBase & {
          readonly kind: "failure";
          readonly failure: ProviderFailure;
          readonly result?: ProviderResolveResult;
        })
      | (SettlementBase & { readonly kind: "aborted" });

    type InFlight = {
      readonly index: number;
      readonly providerId: ProviderId;
      readonly controller: AbortController;
      readonly settled: Promise<Settlement>;
    };

    const indexedAttempts: Array<{ index: number; attempt: ProviderEngineResolveAttempt }> = [];
    const offlineEvidence = new OfflineEvidenceTracker(this.consecutiveOfflineThreshold);
    const inFlight = new Map<number, InFlight>();
    let nextIndex = 0;

    // Attempts settle out of order under hedging; callers still expect them in
    // candidate order, same as the sequential path.
    const orderedAttempts = (): ProviderEngineResolveAttempt[] =>
      [...indexedAttempts].sort((left, right) => left.index - right.index).map((it) => it.attempt);

    const hasAttemptAt = (index: number) => indexedAttempts.some((entry) => entry.index === index);

    /**
     * Aborts every in-flight candidate and hands back their settlement
     * promises so the caller can await them and record what each candidate was
     * doing when it got cancelled — the last act of the timeline is otherwise
     * invisible to diagnostics and problem classification.
     */
    const abortAll = (reason?: unknown): Promise<Settlement>[] => {
      const pending = [...inFlight.values()].map((entry) => entry.settled);
      for (const entry of inFlight.values()) entry.controller.abort(reason);
      inFlight.clear();
      return pending;
    };

    const recordSettledAttempts = async (
      pending: readonly Promise<Settlement>[],
    ): Promise<void> => {
      for (const settled of await Promise.allSettled(pending)) {
        if (settled.status !== "fulfilled" || hasAttemptAt(settled.value.index)) continue;
        const outcome = settled.value;
        if (outcome.kind === "aborted") {
          indexedAttempts.push({
            index: outcome.index,
            attempt: { providerId: outcome.providerId, aborted: true },
          });
        } else if (outcome.kind === "success") {
          indexedAttempts.push({
            index: outcome.index,
            attempt: { providerId: outcome.providerId, result: outcome.result },
          });
        } else {
          const attempt: MutableFailureAttempt = {
            providerId: outcome.providerId,
            failure: outcome.failure,
          };
          if (outcome.result) attempt.result = outcome.result;
          indexedAttempts.push({ index: outcome.index, attempt });
        }
      }
    };

    /** Starts the next untried candidate, or returns null when none remain. */
    const launchNext = (): ProviderId | null => {
      const providerId = candidateIds[nextIndex];
      if (!providerId) return null;
      const index = nextIndex++;
      const controller = new AbortController();
      if (signal?.aborted) controller.abort(signal.reason);

      const settled: Promise<Settlement> = this.resolve(
        input,
        providerId,
        controller.signal,
        observer,
        () => offlineEvidence.verdict !== "offline" && nextIndex < candidateIds.length,
        acceptResult,
      ).then(
        (result): Settlement => ({ kind: "success", index, providerId, result }),
        (error): Settlement => {
          if (controller.signal.aborted || signal?.aborted) {
            return { kind: "aborted", index, providerId };
          }
          const failure: ProviderFailure =
            error instanceof ProviderResolveFailureError
              ? error.failure
              : {
                  providerId,
                  code: "unknown",
                  message: error instanceof Error ? error.message : String(error),
                  retryable: true,
                  at: this.now(),
                };
          return {
            kind: "failure",
            index,
            providerId,
            failure,
            ...(error instanceof ProviderResolveFailureError && error.result
              ? { result: error.result }
              : {}),
          };
        },
      );

      inFlight.set(index, { index, providerId, controller, settled });
      return providerId;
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

        const full = inFlight.size >= this.maxConcurrentCandidates;
        const canHedge =
          offlineEvidence.verdict !== "offline" &&
          nextIndex < candidateIds.length &&
          inFlight.size < this.maxConcurrentCandidates + this.extraCandidatesWhenStalled;
        const hedgeDelayMs = full ? this.hedgeDelayMs * STALLED_AFTER_HEDGES : this.hedgeDelayMs;

        let hedgeTimer: ReturnType<typeof setTimeout> | null = null;
        const racers: Array<Promise<Settlement | "hedge">> = [...inFlight.values()].map(
          (entry) => entry.settled,
        );
        if (canHedge) {
          racers.push(
            new Promise<"hedge">((resolve) => {
              hedgeTimer = setTimeout(() => resolve("hedge"), hedgeDelayMs);
            }),
          );
        }

        const outcome = await Promise.race(racers);
        if (hedgeTimer) clearTimeout(hedgeTimer);

        if (outcome === "hedge") {
          const slowest = [...inFlight.values()][0];
          const hedgedProviderId = launchNext();
          if (slowest && hedgedProviderId) {
            observer?.({
              type: "provider-hedge-started",
              fromProviderId: slowest.providerId,
              toProviderId: hedgedProviderId,
              at: this.now(),
              hedgeDelayMs,
            });
          }
          continue;
        }

        inFlight.delete(outcome.index);
        const providerId = outcome.providerId;

        if (outcome.kind === "aborted") {
          indexedAttempts.push({
            index: outcome.index,
            attempt: { providerId, aborted: true },
          });
          continue;
        }

        if (outcome.kind === "success") {
          indexedAttempts.push({
            index: outcome.index,
            attempt: { providerId, result: outcome.result },
          });
          await recordSettledAttempts(abortAll(new ProviderResolveAbortError()));
          return { result: outcome.result, providerId, attempts: orderedAttempts() };
        }

        indexedAttempts.push({
          index: outcome.index,
          attempt: {
            providerId,
            failure: outcome.failure,
            ...(outcome.result ? { result: outcome.result } : {}),
          },
        });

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
              at: this.now(),
              failure: outcome.failure,
            });
          }
          continue;
        }

        const nextProviderId = candidateIds[nextIndex];
        if (nextProviderId && inFlight.size < this.maxConcurrentCandidates) {
          observer?.({
            type: "provider-fallback-started",
            fromProviderId: providerId,
            toProviderId: nextProviderId,
            at: this.now(),
            failure: outcome.failure,
          });
          launchNext();
        }
      }

      await recordSettledAttempts([
        ...pendingFromAbort,
        ...abortAll(new ProviderResolveAbortError()),
      ]);
      return { result: null, providerId: null, attempts: orderedAttempts() };
    } finally {
      signal?.removeEventListener("abort", onParentAbort);
      abortAll(new ProviderResolveAbortError());
    }
  }

  private async resolveWithTimeout(
    module: CoreProviderModule,
    input: ProviderResolveInput,
    startedAt: string,
    signal?: AbortSignal,
  ): Promise<ProviderResolveResult | null> {
    if (signal?.aborted) throw this.abortError();

    const attemptController = new AbortController();
    const attemptSignal = attemptController.signal;
    const traceEvents: ProviderTraceEvent[] = [];

    const onParentAbort = () => attemptController.abort(signal?.reason);
    signal?.addEventListener("abort", onParentAbort, { once: true });

    const context: ProviderRuntimeContext = createProviderRuntimeContext({
      now: this.now,
      providerId: module.providerId,
      signal: attemptSignal,
      retryPolicy: { maxAttempts: this.maxAttempts },
      fetch: resolveFetchPort(this.fetch, module.providerId),
      auth: this.auth,
      // Cancelling an attempt says nothing about the endpoint. Hedged fallback
      // aborts every losing candidate, so an unguarded port would let the
      // provider's own catch blocks quarantine healthy-but-slower endpoints.
      endpointHealth: this.endpointHealth
        ? guardEndpointHealthAgainstCancellation(this.endpointHealth, attemptSignal)
        : undefined,
      titleBridge: this.titleBridge,
      cache: this.cache,
      emit: (event) => traceEvents.push(event),
    });

    const operation = module.resolve(input, context);
    let timeout: ReturnType<typeof setTimeout> | null = null;
    let onAbortReject: (() => void) | null = null;

    try {
      return await Promise.race([
        operation,
        new Promise<ProviderResolveResult | null>((_, reject) => {
          timeout = setTimeout(() => {
            reject(
              createAttemptTimeoutError(
                input,
                module.providerId,
                startedAt,
                this.now(),
                traceEvents,
                this.attemptTimeoutMs,
              ),
            );
            // Reject first, or a provider rejecting synchronously on abort wins
            // the race. Typed so the health guard sees "too slow", not a cancel.
            attemptController.abort(new ProviderAttemptTimeoutError());
          }, this.attemptTimeoutMs);

          onAbortReject = () => {
            if (timeout) clearTimeout(timeout);
            reject(this.abortError());
          };
          signal?.addEventListener("abort", onAbortReject, { once: true });
        }),
      ]);
    } finally {
      signal?.removeEventListener("abort", onParentAbort);
      if (onAbortReject) signal?.removeEventListener("abort", onAbortReject);
      if (timeout) clearTimeout(timeout);
    }
  }

  private sleepWithAbort(ms: number, signal?: AbortSignal): Promise<void> {
    if (signal?.aborted) throw this.abortError();
    return new Promise<void>((resolve, reject) => {
      const onAbort = () => {
        clearTimeout(timer);
        reject(this.abortError());
      };
      const timer = setTimeout(() => {
        signal?.removeEventListener("abort", onAbort);
        resolve();
      }, ms);
      signal?.addEventListener("abort", onAbort, { once: true });
    });
  }

  private abortError(): Error {
    return new ProviderResolveAbortError();
  }
}

function resolveFetchPort(
  fetchPort: ProviderFetchPort | ProviderFetchPortFactory | undefined,
  providerId: ProviderId,
): ProviderFetchPort | undefined {
  if (!fetchPort) return undefined;
  return typeof fetchPort === "function" ? fetchPort(providerId) : fetchPort;
}

export function createProviderEngine(opts: ProviderEngineOptions): ProviderEngine {
  return new ProviderEngine(opts);
}
