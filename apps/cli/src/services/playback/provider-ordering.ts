import { resolveProviderId } from "@kunai/core";
import type { ProviderId } from "@kunai/types";

import type {
  EffectiveProviderHealth,
  EffectiveProviderHealthStatus,
} from "./provider-health-policy";
import type { TitleProviderFailure } from "./TitleProviderHealthService";

/**
 * Sort weight per effective status. Lower sorts earlier.
 *
 * `unknown` ranks with `healthy` on purpose: no data is not evidence of being
 * broken, and demoting unmeasured providers would bury every newly added one.
 */
const STATUS_RANK: Record<EffectiveProviderHealthStatus, number> = {
  healthy: 0,
  unknown: 0,
  degraded: 1,
  down: 2,
};

/**
 * Order provider candidates for this resolve.
 *
 * Try alternatives without a recent failure on this title first. For equally
 * reliable providers use global health, then measured latency. Preserve
 * configured priority when the available evidence is tied.
 *
 * Applied to fallback candidates only. The provider the user selected leads the
 * list regardless of how it ranks here.
 */
export function orderProviderCandidates(
  candidates: readonly ProviderId[],
  health: Readonly<Record<string, EffectiveProviderHealth | undefined>>,
  titleFailures?: Readonly<
    Record<string, Pick<TitleProviderFailure, "consecutiveFailures"> | null | undefined>
  >,
): readonly ProviderId[] {
  return [...candidates]
    .map((providerId, configuredIndex) => ({ providerId, configuredIndex }))
    .sort((left, right) => {
      const leftTitleFailures = titleFailures?.[left.providerId]?.consecutiveFailures ?? 0;
      const rightTitleFailures = titleFailures?.[right.providerId]?.consecutiveFailures ?? 0;
      const leftTitleFailed = leftTitleFailures > 0 ? 1 : 0;
      const rightTitleFailed = rightTitleFailures > 0 ? 1 : 0;
      if (leftTitleFailed !== rightTitleFailed) return leftTitleFailed - rightTitleFailed;
      if (leftTitleFailures !== rightTitleFailures) return leftTitleFailures - rightTitleFailures;

      const leftHealth = health[left.providerId];
      const rightHealth = health[right.providerId];

      const leftRank = STATUS_RANK[leftHealth?.effectiveStatus ?? "unknown"];
      const rightRank = STATUS_RANK[rightHealth?.effectiveStatus ?? "unknown"];
      if (leftRank !== rightRank) return leftRank - rightRank;

      // Unmeasured providers sort after measured ones rather than ahead of
      // them: an unknown latency is not evidence of speed.
      const leftMs = leftHealth?.stored?.medianResolveMs ?? Number.POSITIVE_INFINITY;
      const rightMs = rightHealth?.stored?.medianResolveMs ?? Number.POSITIVE_INFINITY;
      if (leftMs !== rightMs) return leftMs - rightMs;

      return left.configuredIndex - right.configuredIndex;
    })
    .map((entry) => entry.providerId);
}

// These catalogs all use the same Ravok player. A playback failure is a
// reason to try independent hosts first, not to mark sibling catalogs down.
const ravok = new Set(["piratexplay", "animelok", "animesalt"]);

export function orderAfterFailedStart(ids: ProviderId[], failed: ReadonlySet<ProviderId>): void {
  const normalizedFailed = new Set<string>([...failed].map((id) => resolveProviderId(id)));
  const ravokFailed = [...normalizedFailed].some((id) => ravok.has(id));
  const rank = (id: ProviderId) => {
    const canonical = resolveProviderId(id);
    return normalizedFailed.has(canonical) ? 2 : ravokFailed && ravok.has(canonical) ? 1 : 0;
  };
  ids.sort((a, b) => rank(a) - rank(b));
}
