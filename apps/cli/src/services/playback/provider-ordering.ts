import type { ProviderId } from "@kunai/types";

import type {
  EffectiveProviderHealth,
  EffectiveProviderHealthStatus,
} from "./provider-health-policy";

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
 * The user's configured priority is authoritative and is preserved exactly
 * whenever health is equal — predictable ordering is a real UX property, and
 * this must never become a speed sort. Health and latency act only as
 * tie-breaks, which changes nothing for a user whose priority list already
 * covers their providers and helps everyone else.
 *
 * Applied to fallback candidates only. The provider the user selected leads the
 * list regardless of how it ranks here.
 */
export function orderProviderCandidates(
  candidates: readonly ProviderId[],
  health: Readonly<Record<string, EffectiveProviderHealth | undefined>>,
  priority: readonly string[] = [],
): readonly ProviderId[] {
  const ranked = new Set(priority);
  return [...candidates]
    .map((providerId, configuredIndex) => ({ providerId, configuredIndex }))
    .sort((left, right) => {
      const leftHealth = health[left.providerId];
      const rightHealth = health[right.providerId];

      const leftRank = STATUS_RANK[leftHealth?.effectiveStatus ?? "unknown"];
      const rightRank = STATUS_RANK[rightHealth?.effectiveStatus ?? "unknown"];
      if (leftRank !== rightRank) return leftRank - rightRank;

      // The caller already applied the configured order. Use speed only
      // within the unlisted tail, such as newly installed sources.
      if (ranked.has(left.providerId) || ranked.has(right.providerId)) {
        return (
          Number(ranked.has(right.providerId)) - Number(ranked.has(left.providerId)) ||
          left.configuredIndex - right.configuredIndex
        );
      }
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

/** Keep the best ranked catalog per player ahead of its siblings on phones. */
export function independentPlayersFirst(ids: readonly ProviderId[]): ProviderId[] {
  const first = ids.find((id) => ravok.has(id));
  if (!first) return [...ids];
  const repeated = (id: ProviderId) => id !== first && ravok.has(id);
  return [...ids.filter((id) => !repeated(id)), ...ids.filter(repeated)];
}

export function orderAfterFailedStart(ids: ProviderId[], failed: ReadonlySet<ProviderId>): void {
  const ravokFailed = [...failed].some((id) => ravok.has(id));
  const rank = (id: ProviderId) => (failed.has(id) ? 2 : ravokFailed && ravok.has(id) ? 1 : 0);
  ids.sort((a, b) => rank(a) - rank(b));
}
