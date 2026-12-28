import type { Container } from "@/container";
import type { SeenEpisode } from "@/domain/media/episode-map";
import type { SearchResult } from "@/domain/types";
import {
  titlePageMarksSource,
  type EpisodeMarksSource,
  type TitlePageEpisodes,
} from "@/services/catalog/episode-marks-source";
import { isFinished } from "@/services/continuation/history-progress";

/** The details sheet's local inputs (structurally its history and availability). */
export type DetailsSheetContext = {
  readonly history: {
    readonly season?: number;
    readonly episode?: number;
    readonly positionSeconds: number;
    readonly durationSeconds?: number;
    readonly completed: boolean;
  } | null;
  readonly availability: {
    readonly providers: readonly string[];
    readonly offline: boolean;
    readonly subs: readonly string[];
  } | null;
  readonly seen: readonly SeenEpisode[];
  /** The filler and recap marks for the episodes the page shows. */
  readonly marksFor: (shown: TitlePageEpisodes) => EpisodeMarksSource | null;
};

/**
 * The parts of the details sheet only local state knows: your latest progress
 * on the title, where you last watched it, and whether a ready download
 * exists. The sheet rendered `history: null, availability: null` always, so
 * "Your progress" and "Where" never appeared (Neon features review #4).
 */
export function detailsSheetContextFor(
  container: Pick<
    Container,
    "historyRepository" | "downloadService" | "providerRegistry" | "episodeMarks" | "connectivity"
  >,
  title: Pick<SearchResult, "id" | "type" | "title" | "isAnime" | "externalIds">,
): DetailsSheetContext {
  const watched = container.historyRepository
    // The same show has another id in another lane, or from an older version.
    .listByTitleIdentity({
      id: title.id,
      title: title.title,
      kind: title.isAnime ? "anime" : title.type,
      externalIds: title.externalIds,
    })
    .toSorted((a, b) => Date.parse(a.updatedAt) - Date.parse(b.updatedAt));
  const latest = watched.at(-1);
  const offline = container.downloadService
    .listCompleted(500)
    .some((job) => job.titleId === title.id);
  const history: DetailsSheetContext["history"] = latest
    ? {
        season: latest.season,
        episode: latest.episode ?? latest.absoluteEpisode,
        positionSeconds: latest.positionSeconds,
        durationSeconds: latest.durationSeconds,
        completed: latest.completed,
      }
    : null;
  // A source that is gone is not a place to watch it.
  const source = latest?.providerId && container.providerRegistry.get(latest.providerId);
  const providers = source ? [source.metadata.name] : [];
  return {
    history,
    availability: providers.length > 0 || offline ? { providers, offline, subs: [] } : null,
    marksFor: (shown) => titlePageMarksSource(container, title, shown),
    seen: watched.flatMap((row) => {
      const episode = row.episode ?? row.absoluteEpisode;
      return episode ? [{ season: row.season ?? 1, episode, done: isFinished(row) }] : [];
    }),
  };
}
