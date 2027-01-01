import type { RecoveryMode } from "@/domain/recovery/RecoveryPolicy";
import {
  isProviderFallbackEligible,
  resolveEffectiveProviderHealth,
  type EffectiveProviderHealth,
} from "@/services/playback/provider-health-policy";
import { orderProviderCandidates } from "@/services/playback/provider-ordering";
import type { CachedPublishedCheck } from "@/services/playback/published-check";
import type { TitleProviderFailure } from "@/services/playback/TitleProviderHealthService";
import { resolveProviderId } from "@kunai/core";
import type { MediaKind, ProviderHealth, ProviderId } from "@kunai/types";

export type ProviderCandidatePlannerModule = {
  readonly providerId: ProviderId;
  readonly manifest: {
    readonly mediaKinds: readonly MediaKind[];
  };
};

export type ProviderCandidatePlannerInput = {
  readonly primaryProviderId: ProviderId;
  readonly mediaKind: MediaKind;
  readonly recoveryMode: RecoveryMode;
  readonly modules: readonly ProviderCandidatePlannerModule[];
  readonly getProviderHealth?: (providerId: ProviderId) => ProviderHealth | undefined;
  readonly getTitleFailure?: (providerId: ProviderId) => TitleProviderFailure | null;
  readonly publishedCheck?: CachedPublishedCheck | null;
  readonly ignoreProviderHealth?: boolean;
  readonly ignoreTitleHealthSuggestion?: boolean;
  /** False when the primary provider is disabled or otherwise excluded from dispatch. */
  readonly primaryAdmitted?: boolean;
  readonly now?: () => Date;
  readonly suggestion?: {
    readonly providerId?: string;
    readonly suggestedProviderId: string;
  } | null;
  /**
   * The user just chose this provider (a switch, `/recompute`, manual mode,
   * or an explicit source/stream pin): it leads whatever its health, and title
   * suggestions do not reorder it.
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
  /** Present only when a per-title switch suggestion actually led the plan. */
  readonly appliedSuggestion?: {
    readonly providerId: ProviderId;
    readonly suggestedProviderId: ProviderId;
  };
};

/** How long what this machine saw outranks the published check. */
const LOCAL_EVIDENCE_MS = 3 * 24 * 60 * 60 * 1_000;

/** Consecutive per-title failures before automatic routing demotes the primary. */
const PRIMARY_TITLE_DEMOTION_FAILURES = 2;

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
  const primary = input.primaryProviderId;
  const primaryCanonical = resolveProviderId(primary);
  const primaryAdmitted = input.primaryAdmitted ?? true;
  const primaryModule = input.modules.find(
    (module) => resolveProviderId(module.providerId) === primaryCanonical,
  );
  const primarySupportsMediaKind =
    !primaryModule || primaryModule.manifest.mediaKinds.includes(input.mediaKind);
  const skippedFallbackProviders: SkippedFallbackProvider[] = [];
  // Captured during eligibility filtering so ordering reuses the same verdict
  // instead of resolving effective health a second time.
  const effectiveHealthById: Record<string, EffectiveProviderHealth | undefined> = {};
  const titleFailureById: Record<string, TitleProviderFailure | null | undefined> = {};
  const compatibleFallbackIds = input.modules
    .filter((module) => resolveProviderId(module.providerId) !== primaryCanonical)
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
    .map((module) => {
      if (input.ignoreTitleHealthSuggestion !== true && input.getTitleFailure) {
        titleFailureById[module.providerId] = input.getTitleFailure(module.providerId);
      }
      return module.providerId;
    });

  const hasCompatibleFallback = compatibleFallbackIds.length > 0;
  if (input.recoveryMode === "manual") {
    return {
      candidateIds: primaryAdmitted ? [primary] : [],
      hasCompatibleFallback,
      skippedFallbackProviders,
    };
  }

  const fallbacks = orderProviderCandidates(
    compatibleFallbackIds,
    effectiveHealthById,
    titleFailureById,
  );
  const name = (id: ProviderId) => input.nameOf?.(id) ?? id;

  // A suggestion only leads when it matches this primary, is still eligible,
  // is not globally degraded, and has no live failure streak on this title.
  const pickHealthySuggestion = (): ProviderId | undefined => {
    if (input.ignoreTitleHealthSuggestion === true || !input.suggestion) return undefined;
    if (resolveProviderId(input.suggestion.providerId ?? primary) !== primaryCanonical) {
      return undefined;
    }
    const targetCanonical = resolveProviderId(input.suggestion.suggestedProviderId);
    const matched = fallbacks.find((id) => resolveProviderId(id) === targetCanonical);
    if (!matched) return undefined;
    if (effectiveHealthById[matched]?.effectiveStatus === "degraded") return undefined;
    if ((titleFailureById[matched]?.consecutiveFailures ?? 0) > 0) return undefined;
    return matched;
  };

  // A disabled primary or one whose manifest does not support this media kind
  // is excluded from automatic dispatch rather than wasting the first attempt
  // or producing misleading health notes about trying it last.
  if (!primaryAdmitted || !primarySupportsMediaKind) {
    if (primaryAdmitted && !primarySupportsMediaKind && primaryModule) {
      skippedFallbackProviders.push({
        reason: "media-kind",
        providerId: primary,
        requestedMediaKind: input.mediaKind,
        supportedMediaKinds: primaryModule.manifest.mediaKinds,
      });
    }
    if (fallbacks.length === 0) {
      return {
        candidateIds: [],
        hasCompatibleFallback,
        skippedFallbackProviders,
      };
    }
    const suggested = input.keepPrimaryFirst === true ? undefined : pickHealthySuggestion();
    const candidateIds = suggested
      ? [suggested, ...fallbacks.filter((id) => id !== suggested)]
      : [...fallbacks];
    return {
      candidateIds,
      hasCompatibleFallback,
      skippedFallbackProviders,
      ...(suggested
        ? {
            orderNote: `Trying ${name(suggested)} first: it worked for this title before.`,
            appliedSuggestion: { providerId: primary, suggestedProviderId: suggested },
          }
        : {}),
    };
  }

  if (input.keepPrimaryFirst === true || fallbacks.length === 0) {
    return {
      candidateIds: [primary, ...fallbacks],
      hasCompatibleFallback,
      skippedFallbackProviders,
    };
  }

  // A provider that failed for this title before, with a named alternative
  // that worked, starts from the alternative; the selected provider follows it.
  const suggested = pickHealthySuggestion();
  // The selected provider normally leads. While its health is `down` it goes
  // last; while `degraded` (recent local failures, poor stream survival, or a
  // failing daily check) or repeatedly failing on this title, clean healthy
  // fallbacks go ahead of it instead of wasting the first attempt. It stays in
  // the list so recovery is still noticed.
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
  const primaryTitleFailure =
    input.ignoreTitleHealthSuggestion === true ? null : (input.getTitleFailure?.(primary) ?? null);
  const rest = fallbacks.filter((id) => id !== suggested);
  const cleanHealthyRest = rest.filter(
    (id) =>
      effectiveHealthById[id]?.effectiveStatus !== "degraded" &&
      (titleFailureById[id]?.consecutiveFailures ?? 0) === 0,
  );
  const primaryDegraded =
    !primaryDown && primaryHealth?.effectiveStatus === "degraded" && cleanHealthyRest.length > 0;
  const primaryTitleStruggling =
    !primaryDown &&
    !primaryDegraded &&
    (primaryTitleFailure?.consecutiveFailures ?? 0) >= PRIMARY_TITLE_DEMOTION_FAILURES &&
    cleanHealthyRest.length > 0;
  const candidateIds: ProviderId[] = suggested ? [suggested] : [];
  if (primaryDegraded || primaryTitleStruggling) {
    const cleanHealthySet = new Set(cleanHealthyRest);
    const remainingRest = rest.filter((id) => !cleanHealthySet.has(id));
    candidateIds.push(...cleanHealthyRest, primary, ...remainingRest);
  } else {
    if (!primaryDown) candidateIds.push(primary);
    candidateIds.push(...rest);
    if (primaryDown) candidateIds.push(primary);
  }
  const notes = [
    suggested ? `Trying ${name(suggested)} first: it worked for this title before.` : undefined,
    primaryDown
      ? `${name(primary)} is down (${primaryHealth?.consecutiveFailures ?? "repeated"} failures), so it is tried last.`
      : primaryDegraded && !suggested && candidateIds[0]
        ? `${name(primary)} struggled recently, so trying ${name(candidateIds[0])} first.`
        : primaryTitleStruggling && !suggested && candidateIds[0]
          ? `${name(primary)} failed on this title before, so trying ${name(candidateIds[0])} first.`
          : undefined,
  ].filter((note): note is string => note !== undefined);
  return {
    candidateIds,
    hasCompatibleFallback,
    skippedFallbackProviders,
    orderNote: notes.length > 0 ? notes.join(" ") : undefined,
    ...(suggested
      ? { appliedSuggestion: { providerId: primary, suggestedProviderId: suggested } }
      : {}),
  };
}
