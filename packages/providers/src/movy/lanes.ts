import type { ProviderCycleCandidate, ProviderSourceCandidate, CachePolicy } from "@kunai/types";

import {
  createProviderSourceEvidence,
  providerInventorySourceId,
} from "../shared/source-inventory";
import { MOVY_PROVIDER_ID } from "./manifest";

/**
 * Lane order puts fast, verified hosts first (`boise`/`miami` on
 * `moon.goldenkite.top`, `seattle`/`portland`/`phoenix`/`paris`/`cancun` on
 * `sun*.warmsquare.top`). Retired 404 route `dallas` is omitted, and `berlin`
 * (`mbph.warmsquare.top`, which passes HTTP probes then stalls in mpv) trails
 * as last resort. Individual lanes fail independently.
 */
export const MOVY_LANES = [
  "boise",
  "seattle",
  "portland",
  "phoenix",
  "paris",
  "miami",
  "cancun",
  "munich",
  "austin",
  "delhi",
  "berlin",
] as const;

const MOVY_IMDB_REQUIRED_LANES: ReadonlySet<MovyLane> = new Set(["austin", "delhi"]);

export type MovyLane = (typeof MOVY_LANES)[number];

export function buildMovyCycleCandidates(
  lanes: readonly MovyLane[],
  preferredSourceId?: string,
  imdbId?: string,
): readonly ProviderCycleCandidate[] {
  const missingImdbId = imdbId === "";
  return lanes.flatMap((lane, index) => {
    const sourceId = providerInventorySourceId(MOVY_PROVIDER_ID, lane);
    if (missingImdbId && MOVY_IMDB_REQUIRED_LANES.has(lane) && sourceId !== preferredSourceId) {
      return [];
    }
    return [
      {
        id: `candidate:${sourceId}`,
        providerId: MOVY_PROVIDER_ID,
        sourceId,
        serverId: lane,
        label: `Movy ${lane}`,
        nativeLabel: lane,
        priority: sourceId === preferredSourceId ? index - 10_000 : index,
        metadata: { lane, sourceHost: "api.wecollege.net" },
      },
    ];
  });
}

export function buildMovySourceInventoryCandidates(
  candidates: readonly ProviderCycleCandidate[],
  cachePolicy: CachePolicy,
): readonly ProviderSourceCandidate[] {
  return candidates.flatMap((candidate) => {
    const sourceId = candidate.sourceId;
    const lane = String(candidate.serverId ?? candidate.metadata?.lane ?? "");
    if (!sourceId || !lane) return [];
    return [
      {
        id: sourceId,
        providerId: MOVY_PROVIDER_ID,
        kind: "provider-api" as const,
        label: `Movy ${lane}`,
        host: "api.wecollege.net",
        status: "probing" as const,
        confidence: 0.75,
        requiresRuntime: "direct-http" as const,
        cachePolicy,
        sourceEvidence: [
          createProviderSourceEvidence({
            sourceId,
            serverId: lane,
            nativeLabel: lane,
            host: "api.wecollege.net",
            confidence: 0.75,
          }),
        ],
        metadata: { lane, sourceHost: "api.wecollege.net" },
      },
    ];
  });
}
