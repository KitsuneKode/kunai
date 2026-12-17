import { isStreamTimestampFresh } from "@/domain/playback/in-memory-stream-replay-policy";
import { describeProviderResolveProviderNote } from "@/domain/playback/provider-resolve-copy";
import {
  createProviderAttemptTimeline,
  type ProviderAttemptTimelineSnapshot,
} from "@/domain/provider/ProviderAttemptTimeline";
import {
  classifyProviderFailure,
  fallbackPolicyForProviderFailureClass,
} from "@/domain/provider/ProviderFailureClassifier";
import {
  decideRecovery,
  type RecoveryMode,
  type RecoveryPolicyDecision,
} from "@/domain/recovery/RecoveryPolicy";
import type { EpisodeInfo, ShellMode, StreamInfo, TitleInfo } from "@/domain/types";
import { withTimeoutSignal } from "@/infra/abort/timeout-signal";
import { buildApiStreamResolveCacheKey } from "@/services/cache/stream-resolve-cache";
import {
  createCorrelationId,
  type DiagnosticCorrelation,
} from "@/services/diagnostics/correlation";
import type { CacheStore } from "@/services/persistence/CacheStore";
import { providerResolveResultToStreamInfo } from "@/services/providers/provider-result-adapter";
import { streamRequestToResolveInput } from "@/services/providers/stream-request-adapter";
import { isVideasyFamilyProvider } from "@kunai/core";
import {
  resolveProviderCatalogIdentity,
  resolveProviderId,
  type ProviderEngine,
  type CoreProviderModule,
  type ProviderEngineEvent,
  type ProviderEngineResolveAttempt,
  type ProviderPriorityInput,
  type ResolveAttempt,
  isOfflineNetworkFailure,
  orderProviderModulesByPriority,
} from "@kunai/core";
import { isOrgOnlyProviderResolveResult, type StreamHealthPhase } from "@kunai/providers";
import { isStremioAddonProviderId } from "@kunai/providers/light";
import type { CatalogCrosswalkRepository, ProviderHealthRepository } from "@kunai/storage";
import type {
  MediaKind,
  ProviderId,
  ProviderHealthDelta,
  ProviderResolveInput,
  ProviderResolveResult,
  ProviderSelectionDecision,
  StartupPriority,
} from "@kunai/types";

import { getBoundNetworkObserver } from "../network/network-observation";
import { computeProviderHealthUpdate } from "./provider-health-observation";
import { resolveEffectiveProviderHealth } from "./provider-health-policy";
import { resolveProviderTotalDeadlineMs } from "./provider-resolve-budget-policy";
import { planProviderCandidates } from "./ProviderCandidatePlanner";
import type { ProviderEndpointHealthService } from "./ProviderEndpointHealthService";
import {
  cancellationReasonFromSignal,
  decideResolveResultCommit,
  type ResolveCancellationReason,
} from "./ResolveResultCommitPolicy";
import type { SourceInventoryCacheInput, SourceInventoryService } from "./SourceInventoryService";
import { StreamHealthService } from "./StreamHealthService";
import type { TitlePlaybackSourceService } from "./TitlePlaybackSourceService";
import type {
  CountableTitleProviderFailure,
  TitleProviderHealthService,
} from "./TitleProviderHealthService";

export type PlaybackResolveFeedback = {
  readonly detail?: string | null;
  readonly note?: string | null;
};

export type PlaybackResolveEvent =
  | {
      readonly type: "cache-hit";
      readonly providerId: string;
    }
  | {
      readonly type: "cache-miss";
      readonly providerId: string;
    }
  | {
      readonly type: "cache-stale";
      readonly providerId: string;
    }
  | {
      readonly type: "cache-hit-validated";
      readonly providerId: string;
    }
  | {
      readonly type: "cache-health-check";
      readonly providerId: string;
      readonly strategy: "hls-manifest-get" | "head-then-range" | "range-direct-media";
      readonly healthy: boolean;
      readonly ageMs?: number;
    }
  | {
      readonly type: "source-inventory-hit";
      readonly providerId: string;
    }
  | {
      readonly type: "provider-resolve-started";
      readonly providerId: string;
      readonly candidateCount: number;
    }
  | {
      readonly type: "selection-decision";
      readonly providerId: string;
      readonly decision: ProviderSelectionDecision;
    }
  | {
      readonly type: "provider-engine-event";
      readonly event: ProviderEngineEvent;
    }
  | {
      readonly type: "attempt";
      readonly providerId: string;
      readonly providerName: string;
      readonly attempt: number;
      readonly maxAttempts: number;
    }
  | {
      readonly type: "failure";
      readonly providerId: string;
      readonly providerName: string;
      readonly attempt: number;
      readonly maxAttempts: number;
      readonly issue: string;
      readonly retryable: boolean;
    }
  | {
      readonly type: "recovery-decision";
      readonly providerId: string;
      readonly decision: RecoveryPolicyDecision["decision"];
      readonly reason: RecoveryPolicyDecision["reason"];
      readonly recoveryMode: RecoveryMode;
      readonly userVisible: boolean;
    }
  | {
      readonly type: "fresh-source-failed-using-cache";
      readonly providerId: string;
    }
  | {
      readonly type: "title-provider-suggestion";
      readonly providerId: string;
      readonly suggestedProviderId: string;
    }
  | {
      readonly type: "provider-health-skipped";
      readonly providerId: string;
      readonly effectiveStatus: string;
      readonly storedStatus: string;
      readonly consecutiveFailures?: number;
      readonly healedByTtl: boolean;
    }
  | {
      readonly type: "provider-kind-skipped";
      readonly providerId: string;
      readonly requestedMediaKind: MediaKind;
      readonly supportedMediaKinds: readonly MediaKind[];
    };

export type PlaybackResolveInput = {
  readonly title: TitleInfo;
  readonly episode: EpisodeInfo;
  readonly mode: ShellMode;
  readonly providerId: string;
  readonly audioPreference: string;
  readonly subtitlePreference: string;
  readonly qualityPreference?: string;
  readonly startupPriority?: StartupPriority;
  readonly selectedSourceId?: string;
  readonly selectedStreamId?: string;
  readonly favoriteSourceNames?: readonly string[];
  readonly signal: AbortSignal;
  readonly prefetchedStream?: StreamInfo | null;
  readonly forceHealthCheck?: boolean;
  readonly preferFreshStream?: boolean;
  readonly preserveCachedStreamOnFreshFailure?: boolean;
  readonly blockedStreamUrls?: readonly string[];
  readonly ignoreTitleHealthSuggestion?: boolean;
  readonly ignoreProviderHealth?: boolean;
  readonly keepPrimaryFirst?: boolean;
  readonly resolveIntent?: ProviderResolveInput["intent"];
  readonly recoveryMode?: RecoveryMode;
  readonly cancellationReason?: ResolveCancellationReason;
  /**
   * Downloads never use Stremio addons — set on the download work path so an
   * addon module, cached addon stream or addon-produced result is excluded
   * even while the experimental feature is on.
   */
  readonly excludeStremioAddons?: boolean;
  readonly correlation?: DiagnosticCorrelation;
  readonly onFeedback?: (feedback: PlaybackResolveFeedback) => void;
  readonly onEvent?: (event: PlaybackResolveEvent) => void;
};

export type StreamHealthChecker = (
  url: string,
  headers?: Record<string, string>,
  signal?: AbortSignal,
) => Promise<boolean>;

export type PlaybackResolveOutput = {
  readonly stream: StreamInfo | null;
  readonly providerId: string;
  readonly attempts: readonly ResolveAttempt<StreamInfo>[];
  readonly providerTimeline?: ProviderAttemptTimelineSnapshot;
  readonly cacheStatus: "hit" | "miss" | "prefetched";
  readonly cacheProvenance: "fresh" | "cached" | "revalidated" | "refetched" | "prefetched";
};

export class PlaybackResolveService {
  constructor(
    private readonly deps: {
      readonly engine: ProviderEngine;
      readonly cacheStore: CacheStore;
      readonly providerHealth?: Pick<ProviderHealthRepository, "get" | "set">;
      /**
       * Fired on each failed attempt while a provider is `down` (the receiver
       * throttles). Firing only on the transition missed providers that went
       * down while a check was throttled and then stayed down.
       */
      readonly onProviderDown?: (providerId: string) => void;
      readonly streamHealth?: StreamHealthChecker;
      readonly streamHealthService?: StreamHealthService;
      readonly sourceInventory?: Pick<SourceInventoryService, "get" | "set" | "delete"> &
        Partial<Pick<SourceInventoryService, "getEntry">>;
      readonly getProviderPriority?: () => ProviderPriorityInput;
      /** Memoized priority ordering — persists across per-resolve service instances. */
      readonly getOrderedModules?: () => readonly CoreProviderModule[];
      titleProviderHealth?: Pick<
        TitleProviderHealthService,
        "recordFailure" | "recordCleanSuccess"
      > &
        Partial<Pick<TitleProviderHealthService, "getSwitchSuggestion">>;
      readonly endpointHealth?: Pick<ProviderEndpointHealthService, "isQuarantined">;
      readonly titlePlaybackSource?: Pick<TitlePlaybackSourceService, "delete">;
      /** Test seam for compressing the total-resolve deadline; production always
       *  takes the `resolveProviderTotalDeadlineMs` fallback below. */
      readonly resolveTotalDeadlineMs?: (priority: StartupPriority) => number;
      /** Inject the deadline boundary so tests can fire it without real timers. */
      readonly deadlineSignal?: typeof withTimeoutSignal;
      /** Crosswalk lookup for cross-lane episode maps (ARM tmdb-season). */
      readonly catalogCrosswalk?: Pick<CatalogCrosswalkRepository, "get">;
    },
  ) {}

  /**
   * Commit decision for a resolved stream. The cancellation reason rides on
   * the aborting signal (AbortController.abort(reason)); the explicit input
   * field remains as a test/override seam. `signal` may be a combined
   * deadline signal — its reason wins, falling back to the caller's signal.
   */
  private resolveCommitDecision(
    input: PlaybackResolveInput,
    signal: AbortSignal = input.signal,
  ): ReturnType<typeof decideResolveResultCommit> {
    return decideResolveResultCommit({
      hasResolvedStream: true,
      signalAborted: signal.aborted,
      cancellationReason:
        input.cancellationReason ??
        cancellationReasonFromSignal(signal) ??
        cancellationReasonFromSignal(input.signal),
    });
  }

  /**
   * Output for a validated cache hit. A hit already lives in the cache, so a
   * late arrival after cancellation needs no extra write — the stream is
   * simply withheld from playback unless the session is still active.
   */
  private cachedHitOutput(
    input: PlaybackResolveInput,
    stream: StreamInfo,
    provenance: "cached" | "revalidated",
  ): PlaybackResolveOutput {
    const commit = this.resolveCommitDecision(input);
    return {
      stream:
        commit.action === "persist-and-return" ? { ...stream, cacheProvenance: provenance } : null,
      providerId: input.providerId,
      attempts: [],
      cacheStatus: "hit",
      cacheProvenance: provenance,
    };
  }

  /** High-confidence ARM season map for the title's AniList entry, if cached. */
  private tmdbSeasonHintFor(title: PlaybackResolveInput["title"]): number | undefined {
    const anilistId = title.externalIds?.anilistId;
    if (!anilistId || !this.deps.catalogCrosswalk) return undefined;
    const graph = this.deps.catalogCrosswalk.get("anilist", anilistId);
    return graph?.confidence === "high" ? graph.tmdbSeason : undefined;
  }

  async resolve(input: PlaybackResolveInput): Promise<PlaybackResolveOutput> {
    const manifest = this.deps.engine.getManifest(input.providerId);
    const catalogIdentity = manifest ? resolveProviderCatalogIdentity(manifest) : undefined;

    // A cached URL is still a provider result. Manual exclusions must apply
    // before replay or any health probe, not only to fresh engine attempts.
    const orderedModules = this.getPriorityOrderedModules(input.excludeStremioAddons === true);
    const admittedIds =
      this.deps.getOrderedModules || input.excludeStremioAddons
        ? new Set(orderedModules.map((module) => resolveProviderId(module.providerId)))
        : null;
    const isAdmitted = (providerId: ProviderId) =>
      !admittedIds || admittedIds.has(resolveProviderId(providerId));
    // Results replay under the input provider's slot even when another
    // provider produced them, so an addon-produced artifact must be checked by
    // provenance — `providerResolveResult.providerId` — not only by outer id.
    const isAdmittedProducer = (providerId: ProviderId | undefined) =>
      providerId === undefined || !isStremioAddonProviderId(providerId) || isAdmitted(providerId);
    const providerAdmitted = isAdmitted(input.providerId);

    if (
      providerAdmitted &&
      input.prefetchedStream &&
      isAdmittedProducer(input.prefetchedStream.providerResolveResult?.providerId)
    ) {
      const prefetched = input.prefetchedStream;
      const blocked = isBlockedStreamUrl(prefetched.url, input.blockedStreamUrls);
      const stale = !isStreamTimestampFresh(prefetched);
      if (!blocked && !stale) {
        return {
          stream: prefetched,
          providerId: input.providerId,
          attempts: [],
          cacheStatus: "prefetched",
          cacheProvenance: "prefetched",
        };
      }
      input.onEvent?.({ type: "cache-stale", providerId: input.providerId });
    }

    // The resolve deadline covers the whole resolve — including the cache and
    // inventory health probes below — so callers see one bound, not a budget
    // that starts only once the provider engine runs.
    const startupPriority = input.startupPriority ?? "balanced";
    const resolveSignal = (this.deps.deadlineSignal ?? withTimeoutSignal)(
      input.signal,
      this.deps.resolveTotalDeadlineMs?.(startupPriority) ??
        resolveProviderTotalDeadlineMs(startupPriority),
    );

    const cacheKey = this.buildCacheKey(input, input.providerId);
    // Cache reads are best-effort: a failing store (disk full, corrupt DB) must
    // degrade to a live resolve rather than take the whole playback down.
    let cachedStream = providerAdmitted ? await this.readCachedStream(input, cacheKey) : null;
    let cacheBecameStale = false;
    if (cachedStream && !isAdmittedProducer(cachedStream.providerResolveResult?.providerId)) {
      // An addon-produced cache entry is dropped before any health probe when
      // addons are off; the row is left in place so re-enabling finds it.
      cachedStream = null;
    } else if (cachedStream?.deferredLocator) {
      await this.deleteCachedStream(cacheKey);
      cachedStream = null;
      cacheBecameStale = true;
    } else if (cachedStream && isBlockedStreamUrl(cachedStream.url, input.blockedStreamUrls)) {
      await this.deleteCachedStream(cacheKey);
      cachedStream = null;
      cacheBecameStale = true;
      input.onEvent?.({ type: "cache-stale", providerId: input.providerId });
    } else if (cachedStream && !cachedStreamMatchesSelection(cachedStream, input)) {
      await this.deleteCachedStream(cacheKey);
      cachedStream = null;
      cacheBecameStale = true;
      input.onEvent?.({ type: "cache-stale", providerId: input.providerId });
    } else if (cachedStream && input.preferFreshStream !== true) {
      const health = await this.checkCachedStreamHealth(cachedStream, {
        force: input.forceHealthCheck === true,
        signal: resolveSignal,
        phase: "cache-revalidate",
      });
      if (health.checked) {
        input.onEvent?.({
          type: "cache-health-check",
          providerId: input.providerId,
          strategy:
            health.strategy === "hls-manifest-get" || health.strategy === "range-direct-media"
              ? health.strategy
              : "head-then-range",
          healthy: health.healthy,
          ageMs: health.ageMs,
        });
      }

      if (health.checked) {
        if (!health.healthy) {
          await this.deleteCachedStream(cacheKey);
          input.onEvent?.({ type: "cache-stale", providerId: input.providerId });
          cacheBecameStale = true;
          // Fall through to refetch below
        } else {
          input.onEvent?.({ type: "cache-hit-validated", providerId: input.providerId });
          return this.cachedHitOutput(input, cachedStream, "revalidated");
        }
      } else {
        input.onEvent?.({ type: "cache-hit", providerId: input.providerId });
        return this.cachedHitOutput(input, cachedStream, "cached");
      }
    }

    if (!cachedStream || cacheBecameStale) {
      input.onEvent?.({ type: "cache-miss", providerId: input.providerId });
    }

    const resolveInput = streamRequestToResolveInput(
      {
        title: input.title,
        episode: input.episode,
        audioPreference: input.audioPreference,
        subtitlePreference: input.subtitlePreference,
        qualityPreference: input.qualityPreference,
        startupPriority: input.startupPriority,
        selectedSourceId: input.selectedSourceId,
        selectedStreamId: input.selectedStreamId,
        favoriteSourceNames: input.favoriteSourceNames,
      },
      input.mode,
      input.resolveIntent ?? "play",
      catalogIdentity,
      input.providerId,
      { tmdbSeasonHint: this.tmdbSeasonHintFor(input.title) },
    );

    const inventoryInput = {
      providerId: input.providerId,
      mediaKind: resolveInput.mediaKind,
      titleId: input.title.id,
      season: input.episode.season,
      episode: input.episode.episode,
      providerEpisodeIdentity: input.episode.providerEpisodeIdentity,
      audioMode: input.audioPreference,
      subtitleLanguage: input.subtitlePreference,
      qualityPreference: input.qualityPreference,
      startupPriority: input.startupPriority,
    };
    const inventoryEntry = providerAdmitted ? await this.readSourceInventory(inventoryInput) : null;
    const inventoryResult = inventoryEntry?.inventory ?? null;
    if (
      inventoryResult &&
      inventoryMatchesSelection(inventoryResult, input) &&
      isAdmittedProducer(inventoryResult.providerId)
    ) {
      if (
        isVideasyFamilyProvider(input.providerId) &&
        isOrgOnlyProviderResolveResult(inventoryResult)
      ) {
        await this.deleteSourceInventory(inventoryInput);
        input.onFeedback?.({
          note: "Stale ORG-only cache cleared — try o source or purge episode cache",
        });
        input.onEvent?.({ type: "cache-stale", providerId: input.providerId });
      } else if (providerResultHasDeferredStream(inventoryResult)) {
        await this.deleteSourceInventory(inventoryInput);
      } else {
        const inventoryStream = providerResolveResultToStreamInfo({
          result: inventoryResult,
          title: input.title.name,
          subtitlePreference: input.subtitlePreference,
          selectedSourceId: input.selectedSourceId,
          selectedStreamId: input.selectedStreamId,
          blockedStreamUrls: input.blockedStreamUrls,
        });
        if (inventoryStream) {
          input.onEvent?.({ type: "source-inventory-hit", providerId: input.providerId });
          // Stamp the row's real age so the health plan's staleness window can
          // skip probing a fresh entry; `force` survives for ports that cannot
          // report the row's age — and for a corrupt timestamp, so the probe
          // stays mandatory rather than depending on NaN comparison semantics.
          const inventoryCreatedMs =
            inventoryEntry?.createdAt !== undefined
              ? Date.parse(inventoryEntry.createdAt)
              : Number.NaN;
          const agedStream = Number.isFinite(inventoryCreatedMs)
            ? { ...inventoryStream, timestamp: inventoryCreatedMs }
            : inventoryStream;
          const health = await this.checkCachedStreamHealth(agedStream, {
            force: !Number.isFinite(inventoryCreatedMs),
            signal: resolveSignal,
            phase: "cache-revalidate",
          });
          if (health.checked) {
            input.onEvent?.({
              type: "cache-health-check",
              providerId: input.providerId,
              strategy:
                health.strategy === "hls-manifest-get" || health.strategy === "range-direct-media"
                  ? health.strategy
                  : "head-then-range",
              healthy: health.healthy,
              ageMs: health.ageMs,
            });
          }
          if (health.healthy) {
            emitSelectionDecision(input, input.providerId, inventoryResult);
            input.onEvent?.({ type: "cache-hit-validated", providerId: input.providerId });
            // Unlike a cache hit, an inventory hit learned fresh health data,
            // so the keep paths persist before returning.
            const commit = this.resolveCommitDecision(input);
            if (commit.action !== "discard") {
              await this.persistResolvedStream(input, input.providerId, inventoryStream);
            }
            return {
              stream:
                commit.action === "persist-and-return"
                  ? { ...inventoryStream, cacheProvenance: "revalidated" }
                  : null,
              providerId: input.providerId,
              attempts: [],
              cacheStatus: "hit",
              cacheProvenance: "revalidated",
            };
          }
          // A cancelled probe is not a failed one — keep the entry.
          if (!health.cancelled) {
            await this.deleteSourceInventory(inventoryInput);
          }
        } else if (
          inventoryResult.streams.some((stream) =>
            isBlockedStreamUrl(stream.url, input.blockedStreamUrls),
          )
        ) {
          await this.deleteSourceInventory(inventoryInput);
        }
      }
    }

    const recoveryMode = input.recoveryMode ?? "guided";
    const primaryStoredHealth =
      input.ignoreProviderHealth === true
        ? undefined
        : this.deps.providerHealth?.get(input.providerId);
    const primaryEffectiveHealth = resolveEffectiveProviderHealth(primaryStoredHealth);
    const primaryHealth =
      primaryEffectiveHealth && primaryEffectiveHealth.effectiveStatus !== "unknown"
        ? { status: primaryEffectiveHealth.effectiveStatus as "healthy" | "degraded" | "down" }
        : undefined;
    const titleSuggestion =
      input.ignoreTitleHealthSuggestion === true
        ? null
        : typeof this.deps.titleProviderHealth?.getSwitchSuggestion === "function"
          ? this.deps.titleProviderHealth.getSwitchSuggestion(input.title.id, input.providerId)
          : null;
    const candidatePlan = planProviderCandidates({
      primaryProviderId: input.providerId,
      mediaKind: resolveInput.mediaKind,
      recoveryMode,
      modules: this.getPriorityOrderedModules(input.excludeStremioAddons === true),
      getProviderHealth:
        input.ignoreProviderHealth === true
          ? undefined
          : (providerId) => this.deps.providerHealth?.get(providerId),
      ignoreProviderHealth: input.ignoreProviderHealth,
      suggestion: titleSuggestion,
      keepPrimaryFirst: input.keepPrimaryFirst,
      nameOf: (id) => this.deps.engine.getManifest(id)?.displayName ?? id,
    });
    const recoveryDecision = decideRecovery({
      mode: recoveryMode,
      intent: "automatic",
      network: "unknown",
      cache: cachedStream ? "health-failed" : "none",
      providerHealth: primaryHealth,
      compatibleProviderAvailable: candidatePlan.hasCompatibleFallback,
    });
    input.onEvent?.({
      type: "recovery-decision",
      providerId: input.providerId,
      decision: recoveryDecision.decision,
      reason: recoveryDecision.reason,
      recoveryMode,
      userVisible: recoveryDecision.userVisible,
    });

    if (titleSuggestion) {
      input.onEvent?.({
        type: "title-provider-suggestion",
        providerId: titleSuggestion.providerId,
        suggestedProviderId: titleSuggestion.suggestedProviderId,
      });
    }

    for (const skipped of candidatePlan.skippedFallbackProviders) {
      if (skipped.reason === "media-kind") {
        // Diagnostics only: a user in anime mode does not need to be told that
        // every TMDB-catalog provider was filtered out, but a trace does.
        input.onEvent?.({
          type: "provider-kind-skipped",
          providerId: skipped.providerId,
          requestedMediaKind: skipped.requestedMediaKind,
          supportedMediaKinds: skipped.supportedMediaKinds,
        });
        continue;
      }
      input.onEvent?.({
        type: "provider-health-skipped",
        providerId: skipped.providerId,
        effectiveStatus: skipped.effectiveHealth.effectiveStatus,
        storedStatus: skipped.effectiveHealth.stored?.status ?? "unknown",
        consecutiveFailures: skipped.effectiveHealth.consecutiveFailures,
        healedByTtl: skipped.effectiveHealth.healedByTtl,
      });
    }
    const healthSkippedProviders = candidatePlan.skippedFallbackProviders.filter(
      (skipped) => skipped.reason === "health",
    );
    if (healthSkippedProviders.length > 0) {
      const skippedNames = healthSkippedProviders
        .map((skipped) => {
          const name =
            this.deps.engine.getManifest(skipped.providerId)?.displayName ?? skipped.providerId;
          return `${name} (${skipped.effectiveHealth.effectiveStatus})`;
        })
        .join(", ");
      input.onFeedback?.({
        note: `${skippedNames} skipped in auto-fallback — /reset-provider-health to retry`,
      });
    }

    // The planner deliberately prepends the selected provider, including when
    // absent from its module list. Enforce manual admission at the dispatch
    // boundary too; the engine still owns all registered modules.
    const compatibleIds = candidatePlan.candidateIds.filter(isAdmitted);

    input.onFeedback?.({
      detail: compatibleIds[0]
        ? `Resolving via ${this.deps.engine.getManifest(compatibleIds[0])?.displayName ?? compatibleIds[0]}`
        : "No enabled providers available",
      note:
        compatibleIds.length > 0
          ? (candidatePlan.orderNote ?? describeProviderResolveProviderNote(false))
          : "Enable a provider in Settings to retry.",
    });
    input.onEvent?.({
      type: "provider-resolve-started",
      providerId: input.providerId,
      candidateCount: compatibleIds.length,
    });

    let engineResult = await this.deps.engine.resolveWithFallback(
      resolveInput,
      compatibleIds,
      resolveSignal,
      (event) => input.onEvent?.({ type: "provider-engine-event", event }),
    );
    const emitAttempts = (
      attempts: readonly ProviderEngineResolveAttempt[],
      offset = 0,
      maxAttempts = compatibleIds.length,
    ) => {
      attempts.forEach((attempt, index) => {
        const attemptedName =
          this.deps.engine.getManifest(attempt.providerId)?.displayName ?? attempt.providerId;
        input.onEvent?.({
          type: "attempt",
          providerId: attempt.providerId,
          providerName: attemptedName,
          attempt: offset + index + 1,
          maxAttempts,
        });
        const failure = attempt.failure ?? attempt.result?.failures[0];
        if (failure) {
          input.onEvent?.({
            type: "failure",
            providerId: attempt.providerId,
            providerName: attemptedName,
            attempt: offset + index + 1,
            maxAttempts,
            issue: classifyProviderFailure(failure).failureClass,
            retryable: failure.retryable,
          });
        }
      });
    };
    emitAttempts(engineResult.attempts);
    let resolvedStream: StreamInfo | null = null;
    if (engineResult.result) {
      const resolvedProviderId = engineResult.providerId ?? input.providerId;
      const selection = providerScopedSelection(input, resolvedProviderId);
      const candidateStream = providerResolveResultToStreamInfo({
        result: engineResult.result,
        title: input.title.name,
        subtitlePreference: input.subtitlePreference,
        selectedSourceId: selection.selectedSourceId,
        selectedStreamId: selection.selectedStreamId,
        blockedStreamUrls: input.blockedStreamUrls,
      });

      if (candidateStream) {
        // Fresh provider results go straight to mpv. Immediate playback failure is
        // already classified as a dead stream by PlaybackPhase, which records the
        // URL in the episode/provider ledger, invalidates caches, and re-enters
        // resolution with blockedStreamUrls so this candidate cannot loop.
        resolvedStream = candidateStream;
      }
    }
    const providerTimeline = buildProviderTimeline(
      engineResult,
      input.providerId,
      input.correlation,
    );

    // Caller cancellation is not provider-health evidence. The service's own
    // deadline is different: completed attempts may carry genuine timeout
    // evidence, which must survive the combined deadline signal's abort.
    if (!input.signal.aborted) {
      for (const attempt of engineResult.attempts) {
        if (
          attempt.result?.healthDelta &&
          !attempt.result.failures.some((failure) => isOfflineNetworkFailure(failure))
        ) {
          this.persistProviderHealthDelta(attempt.result.healthDelta);
        }
      }
    }

    if (engineResult.result) {
      const stream = resolvedStream;

      if (stream) {
        if (!providerResultHasDeferredStream(engineResult.result)) {
          await this.persistSourceInventory(
            { ...inventoryInput, providerId: engineResult.providerId ?? input.providerId },
            engineResult.result,
          );
        }
        const resolvedProviderId = engineResult.providerId ?? input.providerId;
        // Title-level provider health is evidence too: a cancelled resolve is
        // neither a success nor a failure worth remembering.
        if (!resolveSignal.aborted) {
          const primaryFailureKind = titleProviderFailureFromAttempts(
            engineResult.attempts,
            input.providerId,
          );
          if (primaryFailureKind && resolvedProviderId !== input.providerId) {
            this.deps.titleProviderHealth?.recordFailure(
              input.title.id,
              input.providerId,
              resolvedProviderId,
              primaryFailureKind,
            );
          } else if (resolvedProviderId === input.providerId) {
            this.deps.titleProviderHealth?.recordCleanSuccess(input.title.id, input.providerId);
          }
        }
        const commitDecision = this.resolveCommitDecision(input, resolveSignal);

        if (commitDecision.action !== "discard") {
          await this.persistResolvedStream(
            input,
            engineResult.providerId ?? input.providerId,
            stream,
          );
        }

        if (commitDecision.action === "persist-and-return") {
          emitSelectionDecision(input, resolvedProviderId, engineResult.result);
          return {
            stream,
            providerId: engineResult.providerId ?? input.providerId,
            attempts: engineResult.attempts.map((a) => ({
              providerId: a.providerId,
              stream: a.result
                ? providerResolveResultToStreamInfo({
                    result: a.result,
                    title: input.title.name,
                    subtitlePreference: input.subtitlePreference,
                    selectedSourceId: providerScopedSelection(input, a.providerId).selectedSourceId,
                    selectedStreamId: providerScopedSelection(input, a.providerId).selectedStreamId,
                    blockedStreamUrls: input.blockedStreamUrls,
                  })
                : null,
              result: a.result,
              failure: a.failure,
              aborted: a.aborted,
            })),
            providerTimeline,
            cacheStatus: "miss",
            cacheProvenance: cachedStream ? "refetched" : "fresh",
          };
        }
      }
    }

    const primaryFailureKind = resolveSignal.aborted
      ? null
      : titleProviderFailureFromAttempts(engineResult.attempts, input.providerId);
    if (primaryFailureKind) {
      this.deps.titleProviderHealth?.recordFailure(
        input.title.id,
        input.providerId,
        undefined,
        primaryFailureKind,
      );
    }

    await this.clearQuarantinedTitleSourcePin(input);

    if (cachedStream && input.preserveCachedStreamOnFreshFailure === true) {
      input.onEvent?.({ type: "fresh-source-failed-using-cache", providerId: input.providerId });
      return {
        stream: { ...cachedStream, cacheProvenance: "cached" },
        providerId: input.providerId,
        attempts: engineResult.attempts.map((a) => ({
          providerId: a.providerId,
          stream: null,
          result: a.result,
          failure: a.failure,
          aborted: a.aborted,
        })),
        providerTimeline,
        cacheStatus: "hit",
        cacheProvenance: "cached",
      };
    }

    return {
      stream: null,
      providerId: input.providerId,
      attempts: engineResult.attempts.map((a) => ({
        providerId: a.providerId,
        stream: null,
        result: a.result,
        failure: a.failure,
        aborted: a.aborted,
      })),
      providerTimeline,
      cacheStatus: "miss",
      cacheProvenance: cachedStream ? "refetched" : "fresh",
    };
  }

  private getPriorityOrderedModules(excludeStremioAddons = false) {
    // Bootstrap supplies a memoized ordering keyed on the priority lists —
    // this service is constructed per resolve, so the cache must live in a
    // dep, not a field. Fall back to computing when the dep is absent.
    const priority = this.deps.getProviderPriority?.();
    const modules =
      this.deps.getOrderedModules?.() ??
      (priority
        ? orderProviderModulesByPriority(this.deps.engine.modules, priority)
        : this.deps.engine.modules);
    // Downloads never ask addons, even while the feature is on.
    return excludeStremioAddons
      ? modules.filter((module) => !isStremioAddonProviderId(module.providerId))
      : modules;
  }

  private async persistResolvedStream(
    input: PlaybackResolveInput,
    providerId: string,
    stream: StreamInfo,
  ): Promise<void> {
    if (stream.deferredLocator) return;
    const persistKey = this.buildCacheKey(input, providerId);
    try {
      await this.deps.cacheStore.set(persistKey, stream);
    } catch {
      // Cache persistence is best-effort; playback already succeeded.
    }
  }

  private persistProviderHealthDelta(delta: ProviderHealthDelta): void {
    if (!this.deps.providerHealth) return;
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
      const existing = this.deps.providerHealth.get(delta.providerId);
      const next = computeProviderHealthUpdate(existing, delta);
      this.deps.providerHealth.set(next);
      if (next.status === "down" && (delta.outcome === "failure" || delta.outcome === "timeout")) {
        this.deps.onProviderDown?.(delta.providerId);
      }
    } catch {
      // Health persistence is best-effort
    }
  }

  private async clearQuarantinedTitleSourcePin(input: PlaybackResolveInput): Promise<void> {
    if (!input.selectedSourceId || !this.deps.endpointHealth || !this.deps.titlePlaybackSource) {
      return;
    }

    for (const endpoint of endpointCandidatesForPinnedSource(
      input.providerId,
      input.selectedSourceId,
    )) {
      if (!this.deps.endpointHealth.isQuarantined(input.providerId, endpoint)) {
        continue;
      }
      await this.deps.titlePlaybackSource
        .delete({ providerId: input.providerId, titleId: input.title.id })
        .catch(() => undefined);
      input.onFeedback?.({
        note: "Preferred source unavailable — using default mirrors",
      });
      return;
    }
  }

  private async checkCachedStreamHealth(
    stream: StreamInfo,
    options: {
      readonly force?: boolean;
      readonly signal?: AbortSignal;
      readonly phase?: StreamHealthPhase;
    } = {},
  ): Promise<{
    readonly healthy: boolean;
    readonly checked: boolean;
    /**
     * The probe was cut short by the caller rather than finishing. Callers must
     * not read this as evidence the stream is bad: a cancelled probe learned
     * nothing, and discarding the entry on it throws away a good stream and
     * turns the next play into a cache miss.
     */
    readonly cancelled?: boolean;
    readonly strategy: "none" | "hls-manifest-get" | "head-then-range" | "range-direct-media";
    readonly ageMs?: number;
  }> {
    const healthService = this.deps.streamHealthService ?? new StreamHealthService();
    const checkOptions = {
      force: options.force,
      signal: options.signal,
      phase: options.phase,
    };
    if (this.deps.streamHealth) {
      const policy = await healthService.check(stream, checkOptions);
      if (!policy.checked) return policy;
      if (options.signal?.aborted) {
        return { healthy: false, checked: false, cancelled: true, strategy: policy.strategy };
      }
      const healthy = await this.deps.streamHealth(stream.url, stream.headers, options.signal);
      if (options.signal?.aborted) {
        return { healthy: false, checked: false, cancelled: true, strategy: policy.strategy };
      }
      return { ...policy, healthy };
    }
    return healthService.check(stream, checkOptions);
  }

  private buildCacheKey(input: PlaybackResolveInput, providerId: string): string {
    const providerManifest = this.deps.engine.getManifest(providerId);
    const selection = providerScopedSelection(input, providerId);
    return buildApiStreamResolveCacheKey({
      providerId,
      providerManifest,
      title: input.title,
      episode: input.episode,
      mode: input.mode,
      audioPreference: input.audioPreference,
      subtitlePreference: input.subtitlePreference,
      qualityPreference: input.qualityPreference,
      startupPriority: input.startupPriority,
      selectedSourceId: selection.selectedSourceId,
      selectedStreamId: selection.selectedStreamId,
    });
  }

  /** Cache reads are best-effort; playback can still resolve live without SQLite. */
  private async readCachedStream(
    input: PlaybackResolveInput,
    cacheKey: string,
  ): Promise<StreamInfo | null> {
    try {
      // The old vidking fallback here was dead weight that turned harmful:
      // `buildCacheKey(input, "vidking")` resolves the vidking→videasy alias
      // and drops the selection scope, so it read the unscoped canonical key —
      // the same key a pinned resolve just missed, resurrecting the unpinned
      // stream and silently ignoring the user's source pin.
      return await this.deps.cacheStore.get(cacheKey);
    } catch {
      return null;
    }
  }

  /** Cache invalidation is best-effort for the same reason as cache reads. */
  private async deleteCachedStream(cacheKey: string): Promise<void> {
    try {
      await this.deps.cacheStore.delete(cacheKey);
    } catch {
      // A cache fault must not prevent the live provider path from recovering.
    }
  }

  /**
   * Source inventory shares the disposable cache database with stream cache.
   * Its production service already records and absorbs repository failures;
   * keep the orchestration boundary defensive too so an alternate port cannot
   * turn a cache-only fault into a playback failure.
   */
  private async readSourceInventory(
    input: SourceInventoryCacheInput,
  ): Promise<{ readonly inventory: ProviderResolveResult; readonly createdAt?: string } | null> {
    try {
      if (this.deps.sourceInventory?.getEntry) {
        const entry = (await this.deps.sourceInventory.getEntry(input)) ?? null;
        return entry ? { inventory: entry.inventory, createdAt: entry.createdAt } : null;
      }
      const inventory = (await this.deps.sourceInventory?.get(input)) ?? null;
      return inventory ? { inventory } : null;
    } catch {
      return null;
    }
  }

  private async deleteSourceInventory(input: SourceInventoryCacheInput): Promise<void> {
    try {
      await this.deps.sourceInventory?.delete(input);
    } catch {
      // Cache invalidation is best-effort; live provider resolution still works.
    }
  }

  private async persistSourceInventory(
    input: SourceInventoryCacheInput,
    inventory: ProviderResolveResult,
  ): Promise<void> {
    try {
      await this.deps.sourceInventory?.set(input, inventory);
    } catch {
      // Inventory persistence is a performance feature, never a playback gate.
    }
  }
}

function providerScopedSelection(
  input: Pick<PlaybackResolveInput, "providerId" | "selectedSourceId" | "selectedStreamId">,
  providerId: string,
): Pick<PlaybackResolveInput, "selectedSourceId" | "selectedStreamId"> {
  if (providerId !== input.providerId) return {};
  return {
    selectedSourceId: input.selectedSourceId,
    selectedStreamId: input.selectedStreamId,
  };
}

function inventoryMatchesSelection(
  inventory: { readonly streams: readonly { readonly id: string; readonly sourceId?: string }[] },
  input: Pick<PlaybackResolveInput, "selectedSourceId" | "selectedStreamId">,
): boolean {
  if (
    input.selectedStreamId &&
    !inventory.streams.some((stream) => stream.id === input.selectedStreamId)
  ) {
    return false;
  }
  if (
    input.selectedSourceId &&
    !inventory.streams.some((stream) => stream.sourceId === input.selectedSourceId)
  ) {
    return false;
  }
  return true;
}

function cachedStreamMatchesSelection(
  stream: StreamInfo,
  input: Pick<PlaybackResolveInput, "selectedSourceId" | "selectedStreamId">,
): boolean {
  const result = stream.providerResolveResult;
  if (!result) return true;
  if (input.selectedStreamId && result.selectedStreamId !== input.selectedStreamId) return false;
  if (input.selectedSourceId) {
    const selected = result.streams.find((candidate) => candidate.id === result.selectedStreamId);
    if (selected?.sourceId !== input.selectedSourceId) {
      return false;
    }
  }
  return true;
}

function providerResultHasDeferredStream(result: ProviderResolveResult): boolean {
  return result.streams.some((stream) => Boolean(stream.deferredLocator));
}

function isBlockedStreamUrl(
  url: string | undefined,
  blockedStreamUrls?: readonly string[],
): boolean {
  return Boolean(url && blockedStreamUrls?.includes(url));
}

function emitSelectionDecision(
  input: PlaybackResolveInput,
  providerId: string,
  result: ProviderResolveResult,
): void {
  if (!result.selectionDecision) return;
  input.onEvent?.({
    type: "selection-decision",
    providerId,
    decision: result.selectionDecision,
  });
}

function titleProviderFailureFromAttempts(
  attempts: readonly ProviderEngineResolveAttempt[],
  providerId: string,
): CountableTitleProviderFailure | null {
  const attempt = attempts.find((candidate) => candidate.providerId === providerId);
  const failure = attempt?.failure ?? attempt?.result?.failures[0];
  if (!failure) return null;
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

function buildProviderTimeline(
  engineResult: {
    readonly providerId?: string | null;
    readonly result?: unknown;
    readonly attempts: readonly ProviderEngineResolveAttempt[];
  },
  primaryProviderId: string,
  correlation?: DiagnosticCorrelation,
): ProviderAttemptTimelineSnapshot {
  const traceId = correlation?.providerAttemptId ?? createCorrelationId("provider");
  const timeline = createProviderAttemptTimeline({ traceId });
  let lastFailureClass: ReturnType<typeof classifyProviderFailure>["failureClass"] | null = null;
  let lastFailedProviderId: string | null = null;
  let timelineOrder = 0;
  const nextTimelineOrder = () => timelineOrder++;

  engineResult.attempts.forEach((attempt, index) => {
    const attemptId = `provider-attempt-${index + 1}`;
    const isFallback = index > 0;

    if (isFallback && lastFailureClass && lastFailedProviderId) {
      timeline.record({
        type: "fallback-started",
        attemptId,
        fromProviderId: lastFailedProviderId,
        toProviderId: attempt.providerId,
        reason: lastFailureClass,
        at: nextTimelineOrder(),
      });
    } else {
      timeline.record({
        type: "attempt-started",
        attemptId,
        providerId: attempt.providerId,
        reason: attempt.providerId === primaryProviderId ? "primary" : "fallback",
        at: nextTimelineOrder(),
      });
    }

    const resolvedProviderId = engineResult.providerId ?? null;
    const succeeded =
      Boolean(attempt.result?.streams.length) ||
      (resolvedProviderId !== null && attempt.providerId === resolvedProviderId);

    if (succeeded) {
      timeline.record({
        type: "attempt-succeeded",
        attemptId,
        providerId: attempt.providerId,
        at: nextTimelineOrder(),
        cacheHit: attempt.result?.trace.cacheHit,
        streamCount: attempt.result?.streams.length,
      });
      lastFailureClass = null;
      lastFailedProviderId = null;
      return;
    }

    if (attempt.aborted) {
      timeline.record({
        type: "attempt-aborted",
        attemptId,
        providerId: attempt.providerId,
        at: nextTimelineOrder(),
      });
      return;
    }

    const failure = attempt.failure ?? attempt.result?.failures[0];
    const classification = classifyProviderFailure(
      failure ?? {
        providerId: attempt.providerId,
        code: "not-found",
        message: "Provider returned no playable stream candidates",
        retryable: true,
      },
    );
    timeline.record({
      type: "attempt-failed",
      attemptId,
      providerId: attempt.providerId,
      at: nextTimelineOrder(),
      failureClass: classification.failureClass,
      retryable: classification.fallbackPolicy === "auto-fallback",
      userSummary: failure?.message ?? classification.userSummary,
      developerDetail: classification.developerDetail,
    });
    lastFailureClass = classification.failureClass;
    lastFailedProviderId = attempt.providerId;
  });

  if (!engineResult.providerId && !engineResult.result) {
    const lastAttempt = engineResult.attempts.at(-1);
    const classification = classifyProviderFailure(lastAttempt?.failure);
    const policy = fallbackPolicyForProviderFailureClass(classification.failureClass);
    timeline.record({
      type: "final-failed",
      at: nextTimelineOrder(),
      userSummary:
        policy === "guided-action"
          ? "Provider needs your choice before Kunai can continue."
          : "No playable stream found after trying available providers.",
    });
  }

  return timeline.snapshot();
}

export function endpointCandidatesForPinnedSource(
  providerId: string,
  sourceId: string,
): readonly string[] {
  const normalized = sourceId.trim();
  if (!normalized) return [];
  const candidates = new Set<string>([normalized]);
  const prefix = `source:${providerId}:`;
  if (normalized.startsWith(prefix)) {
    candidates.add(normalized.slice(prefix.length));
  }
  if (isVideasyFamilyProvider(providerId)) {
    candidates.add(normalized.replace(/^source:(videasy|vidking):/, ""));
  }
  return [...candidates];
}
