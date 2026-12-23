/**
 * A newer cour/season exists for a title (AniList SEQUEL media or a TMDB later
 * season), distinct from the in-season episode delta. Single source of truth for
 * the producer signal (`CatalogScheduleService`) and its persisted form
 * (`@kunai/storage` `ReleaseNewSeason`); the continuation engine keeps its own
 * minimal consumer view.
 */
export interface ReleaseNewSeason {
  /** AniList sequel media id, when the newer cour is a separate media (AniList). */
  readonly mediaId?: number;
  /** TMDB season number, when the newer season is on the same series (TMDB). */
  readonly season?: number;
  /** The sequel's own name (AniList). A TMDB season keeps the name of its series. */
  readonly title?: string;
  /** The date its first episode aired, when it has started. */
  readonly startedAt?: string;
  readonly latestAiredEpisode?: number;
  readonly nextAiringEpisode?: number;
  readonly nextAiringAt?: string;
}
