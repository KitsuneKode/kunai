// The skip settings on the continue surfaces
//
// A continue row knows an episode number and no list of episodes, so it goes by
// the marks saved when the title was last open. Without them it skips nothing.

import { isAnimeOnlyProviderId } from "@/domain/media/content-kind";
import {
  skipMarkedEpisodes,
  type EpisodePosition,
  type EpisodeSkip,
  type EpisodeSkipRules,
} from "@/domain/media/episode-marks";
import {
  skipRulesFrom,
  type EpisodeListOwner,
  type EpisodeMarksService,
} from "@/services/catalog/EpisodeMarksService";
import type { ConfigService } from "@/services/persistence/ConfigService";
import { resolveProviderIdAlias } from "@kunai/core";
import type { HistoryProgress } from "@kunai/storage";

/** What to play when the episode after a finished one is `from`. */
export type HistoryEpisodeSkip = (
  entry: HistoryProgress,
  from: EpisodePosition,
) => EpisodeSkip & { readonly lastListed: EpisodePosition | null };

export type EpisodeSkipContainer = {
  readonly config: Pick<ConfigService, "skipFillerEpisodes" | "skipRecapEpisodes">;
  readonly episodeMarks: Pick<EpisodeMarksService, "peek">;
};

/** Anime sources number their own episodes; everything else counts TMDB seasons. */
function ownerOfHistoryRow(entry: HistoryProgress): EpisodeListOwner {
  const providerId = entry.providerId && resolveProviderIdAlias(entry.providerId);
  return providerId && isAnimeOnlyProviderId(providerId)
    ? { kind: "source", providerId }
    : { kind: "seasons" };
}

/** Undefined with both settings off, so nothing is read for a list of rows that needs none. */
export function historyEpisodeSkip({
  config,
  episodeMarks,
}: EpisodeSkipContainer): HistoryEpisodeSkip | undefined {
  const rules: EpisodeSkipRules = skipRulesFrom(config);
  if (!rules.filler && !rules.recap) return undefined;
  return (entry, from) => {
    const marks = episodeMarks.peek(
      { id: entry.titleId, externalIds: entry.externalIds },
      ownerOfHistoryRow(entry),
    );
    const last = marks?.episodes.at(-1);
    return {
      ...skipMarkedEpisodes(from, marks, rules, Date.now()),
      lastListed: last ? { season: last.season, episode: last.episode } : null,
    };
  };
}
