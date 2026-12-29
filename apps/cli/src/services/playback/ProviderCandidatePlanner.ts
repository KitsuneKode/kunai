import type { RecoveryMode } from "@/domain/recovery/RecoveryPolicy";
import {
  isProviderFallbackEligible,
  resolveEffectiveProviderHealth,
  type EffectiveProviderHealth,
} from "@/services/playback/provider-health-policy";
import {
  independentPlayersFirst,
  orderProviderCandidates,
} from "@/services/playback/provider-ordering";
import type { CachedPublishedCheck } from "@/services/playback/published-check";
import type { MediaKind, ProviderHealth, ProviderId } from "@kunai/types";

export type ProviderCandidatePlannerModule = {
  readonly providerId: ProviderId;
  readonly manifest: {
    readonly mediaKinds: readonly MediaKind[];
  };
};

export type ProviderCandidatePlannerInput = {
  readonly primaryProviderId: ProviderId;
  readonly configuredPriority?: readonly string[];
  readonly mediaKind: MediaKind;
  readonly recoveryMode: RecoveryMode;
  readonly modules: readonly ProviderCandidatePlannerModule[];
  readonly getProviderHealth?: (providerId: ProviderId) => ProviderHealth | undefined;
  readonly publishedCheck?: CachedPublishedCheck | null;
  readonly ignoreProviderHealth?: boolean;
  readonly now?: () => Date;
  readonly suggestion?: {
    readonly providerId?: string;
    readonly suggestedProviderId: string;
  } | null;
  /**
   * The user just chose this provider (a switch, `/recompute`, manual mode):
   * it leads whatever its health, and title suggestions do not reorder it.
   */
  readonly keepPrimaryFirst?: boolean;
  /** Display names for `orderNote`; ids are used when omitted. */
  readonly nameOf?: (providerId: ProviderId) => string;
};

/**
 * Why a provider never made it into the candidate list. Every exclusion carries
 * a reason so a short candidate list is explainable rather than mysterious —
 * media-kind drops used to vanish without a trace.
 */
export type SkippedFallbackProvider =
  | {
      readonly reason: "health";
      readonly providerId: ProviderId;
      readonly effectiveHealth: EffectiveProviderHealth;
    }
  | {
      readonly reason: "media-kind";
      readonly providerId: ProviderId;
      readonly requestedMediaKind: MediaKind;
      readonly supportedMediaKinds: readonly MediaKind[];
    };

export type ProviderCandidatePlan = {
  readonly candidateIds: readonly ProviderId[];
  readonly hasCompatibleFallback: boolean;
  readonly skippedFallbackProviders: readonly SkippedFallbackProvider[];
  /** Why the order differs from "your provider first", for the loading line. */
  readonly orderNote?: string;
};

// One failure changes the next start briefly without declaring a source down.
const RECENT_FAILURE_MS = 5 * 60_000;
export function justFailed(health: ProviderHealth | undefined, now = new Date()) {
  if (!health) return false;
  const recent = (at?: string) => now.getTime() - Date.parse(at ?? "") < RECENT_FAILURE_MS;
  return (
    ((health.consecutiveFailures ?? 0) > 0 && recent(health.checkedAt)) ||
    (health.lastStreamFailed === true && recent(health.streamObservedAt))
  );
}

/** How long what this machine saw outranks the published check. */
const LOCAL_EVIDENCE_MS = 3 * 24 * 60 * 60 * 1_000;

/**
 * Combine local provider health with the published daily check. The check runs
 * on one server, so it only speaks for a source this machine has not used
 * lately: a local record from the last three days wins, good or bad, because a
 * source that works here must not be passed over. Otherwise a source that
 * failed the check counts as degraded, so healthy sources lead.
 */
export function resolveEffectiveHealthWithPublished(
  providerId: ProviderId,
  stored: ProviderHealth | undefined,
  publishedCheck: CachedPublishedCheck | null | undefined,
  now: Date = new Date(),
): EffectiveProviderHealth | undefined {
  const effective = resolveEffectiveProviderHealth(stored, now);
  if (effective?.effectiveStatus === "healthy" && justFailed(stored, now))
    return { ...effective, effectiveStatus: "degraded" };
  if (!publishedCheck || publishedCheck.check.get(providerId) !== false) return effective;
  const localMs = stored?.checkedAt ? Date.parse(stored.checkedAt) : Number.NaN;
  if (now.getTime() - localMs < LOCAL_EVIDENCE_MS) return effective;
  if (
    !effective ||
    effective.effectiveStatus === "healthy" ||
    effective.effectiveStatus === "unknown"
  ) {
    return {
      providerId,
      stored,
      effectiveStatus: "degraded",
      checkedAt: effective?.checkedAt,
      consecutiveFailures: effective?.consecutiveFailures,
      recentFailureRate: effective?.recentFailureRate,
      healedByTtl: false,
      streakAgedOut: false,
    };
  }
  return effective;
}

export function planProviderCandidates(
  input: ProviderCandidatePlannerInput,
): ProviderCandidatePlan {
  const now = input.now ?? (() => new Date());
  const nowDate = now();
  const publishedCheck = input.ignoreProviderHealth === true ? null : input.publishedCheck;
  const skippedFallbackProviders: SkippedFallbackProvider[] = [];
  // Captured during eligibility filtering so ordering reuses the same verdict
  // instead of resolving effective health a second time.
  const effectiveHealthById: Record<string, EffectiveProviderHealth | undefined> = {};
  const compatibleFallbackIds = input.modules
    .filter((module) => module.providerId !== input.primaryProviderId)
    .filter((module) => {
      if (module.manifest.mediaKinds.includes(input.mediaKind)) return true;
      skippedFallbackProviders.push({
        reason: "media-kind",
        providerId: module.providerId,
        requestedMediaKind: input.mediaKind,
        supportedMediaKinds: module.manifest.mediaKinds,
      });
      return false;
    })
    .filter((module) => {
      if (input.ignoreProviderHealth === true) return true;
      const stored = input.getProviderHealth?.(module.providerId);
      const effective = resolveEffectiveHealthWithPublished(
        module.providerId,
        stored,
        publishedCheck,
        nowDate,
      );
      effectiveHealthById[module.providerId] = effective;
      if (!isProviderFallbackEligible(effective)) {
        if (effective)
          skippedFallbackProviders.push({
            reason: "health",
            providerId: module.providerId,
            effectiveHealth: effective,
          });
        return false;
      }
      return true;
    })
    .map((module) => module.providerId);

  const hasCompatibleFallback = compatibleFallbackIds.length > 0;
  if (input.recoveryMode === "manual") {
    return {
      candidateIds: [input.primaryProviderId],
      hasCompatibleFallback,
      skippedFallbackProviders,
    };
  }

  const fallbacks = orderProviderCandidates(
    compatibleFallbackIds,
    effectiveHealthById,
    input.configuredPriority,
  );
  const primary = input.primaryProviderId;
  const name = (id: ProviderId) => input.nameOf?.(id) ?? id;
  if (input.keepPrimaryFirst === true || fallbacks.length === 0) {
    return {
      candidateIds: [primary, ...fallbacks],
      hasCompatibleFallback,
      skippedFallbackProviders,
    };
  }

  // A provider that failed for this title before, with a named alternative
  // that worked, starts from the alternative; the selected provider follows it.
  const suggested =
    input.suggestion &&
    (input.suggestion.providerId ?? primary) === primary &&
    fallbacks.includes(input.suggestion.suggestedProviderId) &&
    !justFailed(effectiveHealthById[input.suggestion.suggestedProviderId]?.stored, nowDate)
      ? input.suggestion.suggestedProviderId
      : undefined;
  // The selected provider normally leads. While its health is `down` it goes
  // last; while `degraded` (recent local failures, poor stream survival, or a
  // failing daily check) healthy fallbacks go ahead of it instead of wasting
  // the first attempt. It stays in the list so recovery is still noticed.
  const primaryHealth =
    input.ignoreProviderHealth === true
      ? undefined
      : resolveEffectiveHealthWithPublished(
          primary,
          input.getProviderHealth?.(primary),
          publishedCheck,
          nowDate,
        );
  const primaryDown = !isProviderFallbackEligible(primaryHealth) && primaryHealth !== undefined;
  const rest = fallbacks.filter((id) => id !== suggested);
  const healthyRest = rest.filter((id) => effectiveHealthById[id]?.effectiveStatus !== "degraded");
  const primaryDegraded =
    !primaryDown && primaryHealth?.effectiveStatus === "degraded" && healthyRest.length > 0;
  // Three catalogs can point at a single player. Spread the first attempts
  // across players without promoting a degraded or unavailable source.
  const first: ProviderId[] = suggested ? [suggested] : [];
  if (!primaryDown && !primaryDegraded) first.push(primary);
  first.push(...healthyRest);
  const candidateIds = input.mediaKind === "anime" ? independentPlayersFirst(first) : first;
  if (primaryDegraded) candidateIds.push(primary);
  candidateIds.push(
    ...rest.filter((id) => effectiveHealthById[id]?.effectiveStatus === "degraded"),
  );
  if (primaryDown) candidateIds.push(primary);
  const notes = [
    suggested ? `Trying ${name(suggested)} first: it worked for this title before.` : undefined,
    primaryDown
      ? `${name(primary)} is down (${primaryHealth?.consecutiveFailures ?? "repeated"} failures), so it is tried last.`
      : primaryDegraded && !suggested && candidateIds[0]
        ? `${name(primary)} struggled recently, so trying ${name(candidateIds[0])} first.`
        : undefined,
  ].filter((note): note is string => note !== undefined);
  return {
    candidateIds,
    hasCompatibleFallback,
    skippedFallbackProviders,
    orderNote: notes.length > 0 ? notes.join(" ") : undefined,
  };
}
