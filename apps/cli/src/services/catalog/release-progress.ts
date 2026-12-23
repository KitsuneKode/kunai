import type { ReleaseNewSeason } from "@kunai/types";

/**
 * A sequel cour/season detected via AniList SEQUEL relations. AniList models each
 * cour as a separate media id, so a finished season's history anchor can't see the
 * next cour by episode delta alone — this is surfaced as a DISTINCT signal (never
 * folded into a +N episode count, which would corrupt the cross-media numbering).
 */
export type CatalogSeriesReleaseProgress = {
  readonly latestAiredSeason?: number;
  readonly latestAiredEpisode?: number;
  readonly nextAiringSeason?: number;
  readonly nextAiringEpisode?: number;
  readonly nextAiringAt?: string;
  readonly latestKnownReleaseAt?: string;
  /** A newer cour/season exists (AniList SEQUEL or TMDB later season). Distinct from the episode delta. */
  readonly newSeason?: ReleaseNewSeason;
  readonly sourceFingerprint: string;
};
