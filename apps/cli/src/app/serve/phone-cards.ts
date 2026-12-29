import { titleFromHistorySelection } from "@/app/bootstrap/launch-entry";
import type { Container } from "@/container";
import { resolveCatalogPosterUrl } from "@/domain/catalog/resolve-catalog-poster-url";
import { resolveProvenNumericTmdbId } from "@/domain/catalog/tmdb-identity";
import { classifyPersistedKind } from "@/domain/media/content-kind";
import { seasonEpisodeCode } from "@/domain/media/spoken-episode";
import type { TitleInfo } from "@/domain/types";
import { historyProviderLane, isFinished } from "@/services/continuation/history-progress";
import { resolveCanonicalCatalogTitleId } from "@kunai/core";
import type { HistoryProgress, HistoryTitleLookup, ListItem, QueueEntry } from "@kunai/storage";
import type { ProviderExternalIds } from "@kunai/types";

import type { PhoneCard, PhoneLane, PhoneQueueItem } from "./phone-types";

export const ROW_LIMIT = 20;
export const WATCHED_LIMIT = 60;
/** Must match the allowlist in `apps/iphone/src/host/Kunai.js`. */
export const ALLOWED_TRAILER_URL =
  /^https:\/\/(?:(?:www\.|m\.)?youtube\.com\/|youtu\.be\/|(?:www\.)?dailymotion\.com\/|dai\.ly\/|(?:www\.)?vimeo\.com\/)/;
/** A film is in cinemas for about this long before it can be watched at home. */
const CINEMA_MS = 45 * 24 * 60 * 60_000;

export type KnownTitle = { readonly title: TitleInfo; readonly lane: PhoneLane };
export type KeepKnownTitle = (
  known: KnownTitle,
) => { readonly key: string; readonly known: KnownTitle } | null;

export const modeOf = (lane: PhoneLane) => (lane === "anime" ? "anime" : "series");

export function poster(candidate: string | null | undefined, size = "w342"): string | undefined {
  const tmdb = candidate?.replace(/^(https:\/\/image\.tmdb\.org\/t\/p\/)w\d+/, `$1${size}`);
  return resolveCatalogPosterUrl(tmdb, { tmdbSize: size }) ?? undefined;
}

const day = new Intl.DateTimeFormat("en", { dateStyle: "medium", timeZone: "UTC" });

/** Said about a title that is still to come, or a film that has just come out. */
export function newTitleNote(title: TitleInfo, now: number, date = title.release?.airDate) {
  const out = date ? Date.parse(date) : Number.NaN;
  if (out > now) return `Comes out on ${day.format(out)}, so sources do not have it yet.`;
  // A series is watched at home from its first day.
  return title.type === "movie" && out >= now - CINEMA_MS
    ? `Came out on ${day.format(out)}. Sources often do not have a film this new.`
    : undefined;
}

/** What can be watched tonight goes first. */
export const tonightFirst = (cards: readonly PhoneCard[]) =>
  cards.toSorted((one, two) => Number(one.tooNew ?? false) - Number(two.tooNew ?? false));

/** The catalog wants a bare number; older history rows keep it behind "tmdb:". */
export const catalogId = (title: TitleInfo) =>
  resolveProvenNumericTmdbId(title, "series") ?? title.id;

/** Public catalog link suitable for sharing a title out of Kunai. */
export function shareUrlOf({ title, lane }: KnownTitle): string | undefined {
  const anilistId = title.externalIds?.anilistId?.replace(/^anilist:/, "");
  if (lane === "anime" && anilistId && /^\d+$/.test(anilistId)) {
    return `https://anilist.co/anime/${anilistId}`;
  }
  const imdbId = title.externalIds?.imdbId;
  if (imdbId && /^tt\d+$/.test(imdbId)) {
    return `https://www.imdb.com/title/${imdbId}/`;
  }
  const tmdbId = resolveProvenNumericTmdbId(title, modeOf(lane));
  if (tmdbId && /^\d+$/.test(tmdbId)) {
    const kind = title.type === "movie" ? "movie" : "tv";
    return `https://www.themoviedb.org/${kind}/${tmdbId}`;
  }
  if (lane === "anime" && /^\d+$/.test(title.id)) {
    return `https://anilist.co/anime/${title.id}`;
  }
  return undefined;
}

/** How the history knows a title: under the kind it was saved as, or by an id both catalogs share. */
export function historyLookup({ title, lane }: KnownTitle): HistoryTitleLookup {
  return {
    id: title.id,
    kind: classifyPersistedKind(title, modeOf(lane)),
    title: title.name,
    externalIds: title.externalIds,
  };
}

/** One title can be on the list as `123` from a search and as `tmdb:123` from the history. */
export function isListed(
  item: { titleId: string; mediaKind: string; externalIds?: ProviderExternalIds },
  known: KnownTitle,
): boolean {
  const { id, kind, externalIds } = historyLookup(known);
  if (item.mediaKind !== kind) return false;
  const [one, other] = [
    { id: item.titleId, kind, externalIds: item.externalIds },
    { id, kind, externalIds },
  ].map((title) => resolveCanonicalCatalogTitleId(title).replace(/^tmdb:/, ""));
  return one === other;
}

export function timeLeft(row: HistoryProgress): string | undefined {
  if (!row.durationSeconds || isFinished(row)) return undefined;
  const minutes = Math.ceil((row.durationSeconds - row.positionSeconds) / 60);
  return minutes > 0 ? `${minutes} min left` : undefined;
}

export function fraction(row: HistoryProgress | undefined): number | undefined {
  if (!row?.durationSeconds || row.positionSeconds <= 0) return undefined;
  return Math.min(1, row.positionSeconds / row.durationSeconds);
}

export function cardOf(key: string, { title, lane }: KnownTitle, now: number): PhoneCard {
  const kind = classifyPersistedKind(title, modeOf(lane));
  return {
    key,
    title: title.name,
    kind: kind === "anime" ? "anime" : title.type === "movie" ? "film" : "series",
    year: title.year || undefined,
    poster: poster(title.posterUrl),
    tooNew: newTitleNote(title, now) ? true : undefined,
  };
}

export function fromHistory(row: HistoryProgress, keep: KeepKnownTitle) {
  const provider = historyProviderLane(row);
  if (provider === "youtube") return null;
  return keep({
    title: titleFromHistorySelection({ titleId: row.titleId, entry: row }),
    lane: provider === "anime" ? "anime" : "screen",
  });
}

export function fromList(
  historyRepository: Pick<Container["historyRepository"], "getLatestForTitle">,
  entry: ListItem | QueueEntry,
  keep: KeepKnownTitle,
) {
  if (entry.mediaKind === "video" || entry.externalIds?.youtubeId) return null;
  const anime = entry.mediaKind === "anime";
  return keep({
    lane: anime ? "anime" : "screen",
    title: {
      id: entry.titleId,
      type: entry.contentType ?? (entry.mediaKind === "movie" ? "movie" : "series"),
      name: entry.title,
      externalIds: entry.externalIds,
      isAnime: anime || undefined,
      posterUrl: historyRepository.getLatestForTitle(entry.titleId)?.posterUrl,
    },
  });
}

export function continueCards(
  continueWatchingService: Pick<Container["continueWatchingService"], "recentRow">,
  keep: KeepKnownTitle,
  now: number,
): readonly PhoneCard[] {
  return continueWatchingService.recentRow(ROW_LIMIT).flatMap((decision) => {
    const { anchor } = decision;
    if (!anchor || (decision.state !== "resume" && decision.state !== "next-up")) return [];
    const found = fromHistory(anchor, keep);
    if (!found) return [];
    const { key, known } = found;
    const episode =
      known.title.type === "series"
        ? { season: decision.season ?? 1, episode: decision.episode ?? 1 }
        : undefined;
    const resuming = decision.state === "resume";
    const parts = [
      episode ? seasonEpisodeCode(episode.season, episode.episode) : undefined,
      resuming ? timeLeft(anchor) : "Next episode",
    ].filter((part) => part !== undefined);
    return [
      {
        ...cardOf(key, known, now),
        detail: parts.join(", ") || undefined,
        progress: resuming ? fraction(anchor) : undefined,
        episode,
      },
    ];
  });
}

/** Every title that was started, the last one first. */
export function watchedCards(
  historyRepository: Pick<Container["historyRepository"], "listLatestByTitle">,
  keep: KeepKnownTitle,
  now: number,
): readonly PhoneCard[] {
  return historyRepository.listLatestByTitle(WATCHED_LIMIT).flatMap((row) => {
    const found = fromHistory(row, keep);
    if (!found) return [];
    const number = row.episode ?? row.absoluteEpisode;
    const parts = [
      found.known.title.type === "series" && number
        ? seasonEpisodeCode(row.season ?? 1, number)
        : undefined,
      isFinished(row) ? "Watched" : timeLeft(row),
    ].filter((part) => part !== undefined);
    return [
      {
        ...cardOf(found.key, found.known, now),
        detail: parts.join(", ") || undefined,
        progress: isFinished(row) ? undefined : fraction(row),
      },
    ];
  });
}

/** Up Next items with their queue row ids for reordering and removal. */
export function queueItems(
  container: Pick<Container, "queueService" | "historyRepository">,
  keep: KeepKnownTitle,
  now: number,
): readonly PhoneQueueItem[] {
  return container.queueService
    .getUnplayed()
    .slice(0, ROW_LIMIT)
    .flatMap((entry) => {
      const found = fromList(container.historyRepository, entry, keep);
      if (!found) return [];
      const { key, known } = found;
      const number = entry.episode ?? entry.absoluteEpisode;
      const episode =
        known.title.type === "series" && number
          ? { season: entry.season ?? 1, episode: number }
          : undefined;
      return [
        {
          id: entry.id,
          card: {
            ...cardOf(key, known, now),
            detail: episode && seasonEpisodeCode(episode.season, episode.episode),
            episode,
          },
        },
      ];
    });
}
