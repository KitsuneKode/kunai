import type { Container } from "@/container";
import { titleKeys } from "@/domain/catalog/title-keys";
import type { SearchResult } from "@/domain/types";
import {
  historyContentType,
  isFinished,
  isYoutubeHistoryEntry,
  readLatestHistoryByTitle,
} from "@/services/continuation/history-progress";
import { hiddenTitles } from "@/services/persistence/hidden-titles";
import type { HistoryProgress } from "@kunai/storage";

export type SeenTitles = {
  /** What this lane watched, newest first. */
  readonly watched: readonly HistoryProgress[];
  /** Never started and not turned down: something to suggest. */
  readonly isNew: (item: SearchResult) => boolean;
  /** Worth listing among what is popular: a show may have more, a finished film does not. */
  readonly isOpen: (item: SearchResult) => boolean;
};

/**
 * Each lane reads its own history: finishing an anime must not empty the
 * series picks, and an AniList number means a different title to TMDB.
 */
export function readSeenTitles(
  container: Pick<Container, "historyRepository" | "stateManager" | "providerRegistry">,
  isHidden: (keys: readonly string[]) => boolean = hiddenTitles.has,
): SeenTitles {
  const lane = container.stateManager.getState().mode === "anime" ? "anime" : "series";
  const animeProviders = new Set(
    container.providerRegistry
      .getAll()
      .filter((provider) => provider.metadata.isAnimeProvider)
      .map((provider) => provider.metadata.id),
  );
  const watched = Object.values(readLatestHistoryByTitle(container.historyRepository))
    .filter((entry) => !isYoutubeHistoryEntry(entry))
    .filter((entry) => animeProviders.has(entry.providerId ?? "unknown") === (lane === "anime"))
    .sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
  const keysOf = (entries: readonly HistoryProgress[]) =>
    new Set(
      entries.flatMap((entry) =>
        titleKeys(
          {
            id: entry.titleId,
            type: historyContentType(entry),
            title: entry.title,
            externalIds: entry.externalIds,
          },
          lane,
        ),
      ),
    );
  const outside = (known: ReadonlySet<string>) => (item: SearchResult) => {
    const keys = titleKeys(item, lane);
    return !keys.some((key) => known.has(key)) && !isHidden(keys);
  };
  return {
    watched,
    isNew: outside(keysOf(watched)),
    isOpen: outside(
      keysOf(watched.filter((entry) => isFinished(entry) && historyContentType(entry) === "movie")),
    ),
  };
}
