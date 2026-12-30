import { titleFromHistorySelection } from "@/app/bootstrap/launch-entry";
import { describeTrending } from "@/app/discover/discovery-lists";
import type { Container } from "@/container";
import { resolveCatalogPosterUrl } from "@/domain/catalog/resolve-catalog-poster-url";
import { resolveProvenNumericTmdbId } from "@/domain/catalog/tmdb-identity";
import { classifyPersistedKind, resolveContentKind } from "@/domain/media/content-kind";
import { seasonEpisodeCode } from "@/domain/media/spoken-episode";
import type { SearchResult, TitleInfo } from "@/domain/types";
import { historyProviderLane, isFinished } from "@/services/continuation/history-progress";
import { resolveCanonicalCatalogTitleId } from "@kunai/core";
import type { HistoryProgress, HistoryTitleLookup, ListItem, QueueEntry } from "@kunai/storage";
import type { ProviderExternalIds } from "@kunai/types";

import type {
  PhoneCard,
  PhoneEpisode,
  PhoneHome,
  PhoneHomeMore,
  PhoneLane,
  PhoneQueueItem,
  PhoneRow,
} from "./phone-types";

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
  if (lane === "anime" && anilistId && /^\d+$/.test(anilistId))
    return `https://anilist.co/anime/${anilistId}`;
  const imdbId = title.externalIds?.imdbId;
  if (imdbId && /^tt\d+$/.test(imdbId)) return `https://www.imdb.com/title/${imdbId}/`;
  const tmdbId = resolveProvenNumericTmdbId(title, modeOf(lane));
  if (tmdbId && /^\d+$/.test(tmdbId))
    return `https://www.themoviedb.org/${title.type === "movie" ? "movie" : "tv"}/${tmdbId}`;
  if (lane === "anime" && /^\d+$/.test(title.id)) return `https://anilist.co/anime/${title.id}`;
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
  const kind = resolveContentKind(title, modeOf(lane));
  const backdropUrl = poster(title.artwork?.backdropUrl, "w780");
  return {
    key,
    title: title.name,
    kind: kind === "anime" ? "anime" : title.type === "movie" ? "film" : "series",
    year: title.year || undefined,
    poster: poster(title.posterUrl),
    backdrop: backdropUrl,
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

/** Films, shows and anime are numbered separately, so a bare number names more than one title. */
const posterKeys = ({
  mediaKind: kind,
  titleId,
  externalIds: ext,
}: Pick<ListItem, "mediaKind" | "titleId" | "externalIds">) => [
  `${kind}:${kind !== "anime" && /^\d+$/.test(titleId) ? "tmdb:" : ""}${titleId}`,
  ...(ext?.tmdbId ? [`${kind}:tmdb:${ext.tmdbId}`] : []),
  ...(ext?.anilistId ? [`${kind}:anilist:${ext.anilistId}`] : []),
];

export type PosterLookup = ReadonlyMap<string, string> & { readonly complete?: boolean };

export function posterLookupFromHistory(
  repo: Pick<Container["historyRepository"], "listLatestByTitle">,
): PosterLookup {
  const rows = repo.listLatestByTitle(500);
  const map = new Map<string, string>();
  for (const row of rows)
    if (row.posterUrl)
      for (const id of posterKeys(row)) if (!map.has(id)) map.set(id, row.posterUrl);
  return Object.assign(map, { complete: rows.length < 500 });
}

export function fromList(
  repo: Pick<Container["historyRepository"], "getLatestForTitle">,
  entry: ListItem | QueueEntry,
  keep: KeepKnownTitle,
  posters?: PosterLookup,
) {
  if (entry.mediaKind === "video" || entry.externalIds?.youtubeId) return null;
  const anime = entry.mediaKind === "anime";
  const fromMap = posters ? posterKeys(entry).find((id) => posters.has(id)) : undefined;
  const mapped = fromMap ? posters?.get(fromMap) : undefined;
  const last = mapped || posters?.complete ? undefined : repo.getLatestForTitle(entry.titleId);
  const posterUrl = mapped ?? (last?.mediaKind === entry.mediaKind ? last.posterUrl : undefined);
  return keep({
    lane: anime ? "anime" : "screen",
    title: {
      id: entry.titleId,
      type: entry.contentType ?? (entry.mediaKind === "movie" ? "movie" : "series"),
      name: entry.title,
      externalIds: entry.externalIds,
      isAnime: anime || undefined,
      posterUrl,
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
  const unplayed = container.queueService.getUnplayed().slice(0, ROW_LIMIT);
  if (unplayed.length === 0) return [];
  const posters = posterLookupFromHistory(container.historyRepository);
  return unplayed.flatMap((entry) => {
    const found = fromList(container.historyRepository, entry, keep, posters);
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

/* Search ranking & cross-catalog deduplication */

const COMPANION_WORDS =
  /\b(?:bonus|making of|art of|uncovering|behind the scenes|fan letter|characters log|mini anime|recap|special|episode of)\b/i;
const SEQUEL_WORDS =
  /\b(?:season\s+[2-9]|season\s+\d{2}|[2-9](?:nd|rd|th)\s+season|part\s+(?:two|three|four|[2-9])|movie\s+\d+)\b/i;

export function normalizeMatchText(value: string): string {
  return value
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replaceAll("&", " and ")
    .replace(/[^a-z0-9\p{L}\p{N}]+/gu, " ")
    .trim();
}

function mainTitlePart(title: string): string {
  const head = title.split(/\s*(?::|\s-\s|\s—\s|\()\s*/)[0] ?? title;
  return normalizeMatchText(head);
}

/** Bounded Levenshtein distance; returns `limit + 1` as soon as the bound is exceeded. */
function editDistance(a: string, b: string, limit: number): number {
  if (Math.abs(a.length - b.length) > limit) return limit + 1;
  if (a === b) return 0;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  let curr = Array.from({ length: b.length + 1 }, () => 0);
  for (let i = 1; i <= a.length; i += 1) {
    curr[0] = i;
    let rowMin = i;
    for (let j = 1; j <= b.length; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      const val = Math.min((prev[j] ?? 0) + 1, (curr[j - 1] ?? 0) + 1, (prev[j - 1] ?? 0) + cost);
      curr[j] = val;
      if (val < rowMin) rowMin = val;
    }
    if (rowMin > limit) return limit + 1;
    [prev, curr] = [curr, prev];
  }
  return prev[b.length] ?? limit + 1;
}

function normalizedPopularity(result: SearchResult, lane: PhoneLane): number {
  const pop = result.popularity ?? 0;
  if (pop <= 0) return 0;
  const anilistScale =
    lane === "anime" ||
    Boolean(result.metadataSource?.toLowerCase().includes("anilist")) ||
    pop > 1_000;
  if (anilistScale) return Math.min(1, Math.log10(Math.max(1, pop)) / 6);
  return Math.min(1, Math.log10(Math.max(1, pop) * 10) / 3.6);
}

function primaryMatchTier(normQ: string, qWords: readonly string[], rawTitle: string): number {
  const normTitle = normalizeMatchText(rawTitle);
  if (!normTitle || !normQ) return 0;
  if (normTitle === normQ) return 6.0;

  const isCompanion = COMPANION_WORDS.test(rawTitle) && !COMPANION_WORDS.test(normQ);
  const isSequel = SEQUEL_WORDS.test(rawTitle) && !SEQUEL_WORDS.test(normQ);
  const main = mainTitlePart(rawTitle);

  if (main === normQ) {
    if (isCompanion) return 2.8;
    return isSequel ? 5.0 : 5.6;
  }

  if (normQ.length === 1) {
    if (normTitle.startsWith(`${normQ} `)) return 4.5;
    if (normTitle.startsWith(normQ)) return 3.2;
    return normTitle.includes(normQ) ? 0.5 : 0;
  }

  const titleWords = normTitle.split(" ").filter(Boolean);
  if (normTitle.startsWith(`${normQ} `)) {
    if (isCompanion) return 2.4;
    return isSequel ? 4.2 : 4.7;
  }

  if (qWords.every((word) => titleWords.includes(word))) {
    return isCompanion ? 2.2 : isSequel ? 3.7 : 4.0;
  }

  if (qWords.every((word) => titleWords.some((tw) => tw.startsWith(word)))) {
    return isCompanion ? 1.8 : 3.2;
  }

  if (normTitle.includes(normQ)) {
    return isCompanion ? 1.5 : 2.3;
  }

  // Typo tolerance on primary title (e.g., "frierenn" -> "frieren").
  if (normQ.length >= 4) {
    const maxDist = normQ.length >= 7 ? 2 : 1;
    if (editDistance(normQ, main, maxDist) <= maxDist) return isSequel ? 2.6 : 3.0;
    const allWordsClose = qWords.every((word) => {
      if (word.length < 3) return titleWords.includes(word);
      const limit = word.length >= 7 ? 2 : 1;
      return titleWords.some((tw) => editDistance(word, tw, limit) <= limit);
    });
    if (allWordsClose) return isSequel ? 2.4 : 2.8;
  }

  // Partial word match for multi-word queries.
  if (qWords.length > 1) {
    const matched = qWords.filter((w) => titleWords.some((tw) => tw.startsWith(w))).length;
    if (matched > 0) return 1.0 + (matched / qWords.length) * 0.8;
  }

  return 0;
}

function aliasMatchTier(normQ: string, qWords: readonly string[], result: SearchResult): number {
  if (!result.titleAliases?.length || !normQ) return 0;
  let best = 0;
  for (const alias of result.titleAliases) {
    const tier = primaryMatchTier(normQ, qWords, alias.value);
    if (tier <= 0) continue;
    // English/Romaji canonical titles are near-primary; other synonyms rank slightly below primary.
    const weight = alias.kind === "english" || alias.kind === "romaji" ? 0.92 : 0.65;
    best = Math.max(best, tier * weight);
  }
  return best;
}

export type RankedSearchCandidate = {
  readonly result: SearchResult;
  readonly lane: PhoneLane;
};

/**
 * Scores how well a search result answers `query`.
 * Exact and near-exact names win, then popularity; a weak or uncorroborated
 * match on another title's alternative name goes last.
 */
export function scoreSearchCandidate(
  query: string,
  { result, lane }: RankedSearchCandidate,
  now: number,
): number {
  const normQ = normalizeMatchText(query);
  if (!normQ) return normalizedPopularity(result, lane);
  const qWords = normQ.split(" ").filter(Boolean);
  const primary = primaryMatchTier(normQ, qWords, result.title);
  const alias = primary >= 5.5 ? 0 : aliasMatchTier(normQ, qWords, result);
  const tier = Math.max(primary, alias);

  const pop = normalizedPopularity(result, lane);
  const rating = result.rating ? (result.rating / 10) * 0.22 : 0;
  const hasPoster = result.posterPath ? 0.22 : 0;
  const tooNew = Boolean(
    newTitleNote(
      {
        id: result.id,
        type: result.type,
        name: result.title,
        release: result.release,
      },
      now,
    ),
  );
  const watchable = tooNew ? -0.35 : 0.25;
  const normTitle = normalizeMatchText(result.title);
  const brevity = -Math.min(0.18, Math.max(0, normTitle.length - normQ.length) * 0.004);

  if (normQ.length === 1) {
    // One-letter queries should surface recognizable, popular titles starting with that letter.
    return tier * 4 + pop * 3.5 + rating + hasPoster + watchable;
  }

  return tier * 4 + pop * 3.0 + rating + hasPoster + watchable + brevity;
}

function sameAnimeEntry(anime: SearchResult, screen: SearchResult): boolean {
  if (!screen.isAnime) return false;
  if (
    anime.externalIds?.tmdbId &&
    screen.externalIds?.tmdbId &&
    anime.externalIds.tmdbId === screen.externalIds.tmdbId
  ) {
    return true;
  }
  if (
    anime.externalIds?.imdbId &&
    screen.externalIds?.imdbId &&
    anime.externalIds.imdbId === screen.externalIds.imdbId
  ) {
    return true;
  }
  const screenNorm = normalizeMatchText(screen.title);
  if (!screenNorm) return false;
  const animeNames = [
    normalizeMatchText(anime.title),
    ...(anime.titleAliases ?? []).map((a) => normalizeMatchText(a.value)),
  ].filter(Boolean);
  if (!animeNames.includes(screenNorm)) return false;
  const y1 = Number(anime.year);
  const y2 = Number(screen.year);
  if (Number.isFinite(y1) && Number.isFinite(y2) && y1 > 0 && y2 > 0) {
    return Math.abs(y1 - y2) <= 1;
  }
  return true;
}

/**
 * Merges and ranks candidates across films, series, and anime into one list:
 * deduplicating cross-catalog anime entries while preserving distinct adaptations
 * (e.g. live-action series vs anime), then ordering by match quality + popularity.
 */
export function rankSearchCandidates(
  query: string,
  candidates: readonly RankedSearchCandidate[],
  now: number,
): readonly RankedSearchCandidate[] {
  const animeItems = candidates.filter((c) => c.lane === "anime");
  const merged: RankedSearchCandidate[] = [];
  const seenKeys = new Set<string>();

  for (const candidate of animeItems) {
    const key = `anime:${candidate.result.type}:${candidate.result.id}`;
    if (seenKeys.has(key)) continue;
    seenKeys.add(key);
    merged.push(candidate);
  }

  for (const candidate of candidates) {
    if (candidate.lane === "anime") continue;
    const dupIndex = merged.findIndex(
      (existing) => existing.lane === "anime" && sameAnimeEntry(existing.result, candidate.result),
    );
    if (dupIndex >= 0) {
      // Enrich the kept anime entry with TMDB's backdrop or external id when missing.
      const existing = merged[dupIndex];
      if (existing) {
        const needsBackdrop =
          !existing.result.artwork?.backdropUrl && candidate.result.artwork?.backdropUrl;
        const needsTmdb =
          !existing.result.externalIds?.tmdbId && candidate.result.externalIds?.tmdbId;
        if (needsBackdrop || needsTmdb) {
          merged[dupIndex] = {
            ...existing,
            result: {
              ...existing.result,
              artwork: needsBackdrop ? candidate.result.artwork : existing.result.artwork,
              externalIds: needsTmdb
                ? { ...existing.result.externalIds, tmdbId: candidate.result.externalIds?.tmdbId }
                : existing.result.externalIds,
            },
          };
        }
      }
      continue;
    }
    const key = `${candidate.lane}:${candidate.result.type}:${candidate.result.id}`;
    if (seenKeys.has(key)) continue;
    seenKeys.add(key);
    merged.push(candidate);
  }

  return merged
    .map((candidate, index) => ({
      candidate,
      score: scoreSearchCandidate(query, candidate, now),
      index,
    }))
    .toSorted((a, b) => b.score - a.score || a.index - b.index)
    .map(({ candidate }) => candidate);
}

/* Home row helpers & episode date formatting */

export type HomeGenreRowSpec = PhoneHomeMore & {
  readonly lane: PhoneLane;
  readonly f: string;
};

export const HOME_GENRE_ROWS: readonly HomeGenreRowSpec[] = [
  { id: "genre:screen:action", label: "Action & Adventure", lane: "screen", f: "genre:action" },
  {
    id: "genre:screen:science-fiction",
    label: "Sci-Fi & Fantasy",
    lane: "screen",
    f: "genre:science-fiction",
  },
  { id: "genre:screen:comedy", label: "Comedy", lane: "screen", f: "genre:comedy" },
  { id: "genre:anime:fantasy", label: "Fantasy anime", lane: "anime", f: "genre:fantasy" },
  { id: "genre:anime:action", label: "Action anime", lane: "anime", f: "genre:action" },
];

export function homeMoreRows(defaultMode: string): readonly PhoneHomeMore[] {
  const ordered =
    defaultMode === "anime"
      ? [HOME_GENRE_ROWS[4], HOME_GENRE_ROWS[3], HOME_GENRE_ROWS[0], HOME_GENRE_ROWS[1]]
      : [HOME_GENRE_ROWS[0], HOME_GENRE_ROWS[1], HOME_GENRE_ROWS[2], HOME_GENRE_ROWS[3]];
  return ordered
    .filter((spec): spec is HomeGenreRowSpec => Boolean(spec))
    .map(({ id, label }) => ({ id, label }));
}

function canonicalHomeKey(key: string): string {
  return key.replace(/:(?:tmdb|anilist):/, ":");
}

/** Picks one watchable featured title with readable landscape art, avoiding Continue watching. */
export function pickFeaturedCard(
  rows: readonly PhoneRow[],
  avoidKeys: ReadonlySet<string>,
): PhoneCard | undefined {
  const avoid = new Set([...avoidKeys].map(canonicalHomeKey));
  const candidates = rows.flatMap((row) =>
    row.cards.filter((card) => !avoid.has(canonicalHomeKey(card.key)) && !card.tooNew),
  );
  return (
    candidates.find((card) => Boolean(card.backdrop)) ??
    candidates.find((card) => Boolean(card.poster)) ??
    candidates[0]
  );
}

/** Removes duplicate titles across top Home rows so no title repeats near the top. */
export function dedupeHomeRows(
  rows: readonly PhoneRow[],
  alreadyShown: ReadonlySet<string>,
): readonly PhoneRow[] {
  const seen = new Set([...alreadyShown].map(canonicalHomeKey));
  const out: PhoneRow[] = [];
  for (const row of rows) {
    const unique: PhoneCard[] = [];
    for (const card of row.cards) {
      const id = canonicalHomeKey(card.key);
      if (seen.has(id)) continue;
      seen.add(id);
      unique.push(card);
    }
    if (unique.length > 0) out.push({ label: row.label, cards: unique });
  }
  return out;
}

/** Formats an ISO episode air date (YYYY-MM-DD) into a short readable date like "Oct 1, 2023". */
export function formatEpisodeDate(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  const parsed = Date.parse(raw.length === 10 ? `${raw}T00:00:00Z` : raw);
  if (!Number.isFinite(parsed)) return undefined;
  return day.format(parsed);
}

const STALE_TRENDING_MS = 24 * 60 * 60_000;

/** Splits a lane's trending list into watchable-first popular rows (films, series, anime). */
export function buildPopularRows(input: {
  readonly lane: PhoneLane;
  readonly results: readonly SearchResult[];
  readonly staleSince?: number;
  readonly now: number;
  readonly toCard: (result: SearchResult, lane: PhoneLane) => PhoneCard;
}): readonly PhoneRow[] {
  const stale = {
    staleSince:
      input.staleSince && input.staleSince < input.now - STALE_TRENDING_MS
        ? input.staleSince
        : undefined,
  };
  if (input.lane === "anime") {
    const cards = tonightFirst(
      input.results.slice(0, ROW_LIMIT).map((result) => input.toCard(result, input.lane)),
    );
    return cards.length > 0 ? [{ label: describeTrending(stale, input.now, "anime"), cards }] : [];
  }
  const films = tonightFirst(
    input.results
      .filter((result) => result.type === "movie")
      .slice(0, ROW_LIMIT)
      .map((result) => input.toCard(result, input.lane)),
  );
  const series = tonightFirst(
    input.results
      .filter((result) => result.type === "series")
      .slice(0, ROW_LIMIT)
      .map((result) => input.toCard(result, input.lane)),
  );
  return [
    ...(films.length > 0
      ? [{ label: describeTrending(stale, input.now, "films"), cards: films }]
      : []),
    ...(series.length > 0
      ? [{ label: describeTrending(stale, input.now, "series"), cards: series }]
      : []),
  ];
}

/** Composes Home with Continue watching first, one featured title, and deduplicated rows. */
export function composePhoneHome(input: {
  readonly continuing: readonly PhoneCard[];
  readonly queue: readonly PhoneCard[];
  readonly saved: readonly PhoneCard[];
  readonly because: PhoneRow;
  readonly popularRows: readonly PhoneRow[];
  readonly failed: boolean;
  readonly defaultMode: string;
  readonly isSaved: (key: string) => boolean;
}) {
  const continueKeys = new Set(input.continuing.map((card) => card.key));
  const featuredBase = pickFeaturedCard(input.popularRows, continueKeys);
  const featured = featuredBase
    ? { ...featuredBase, saved: input.isSaved(featuredBase.key) }
    : undefined;
  const shown = new Set(continueKeys);
  // Only hide the featured title from its row when there are other titles to show.
  const totalPopularCards = input.popularRows.reduce((sum, row) => sum + row.cards.length, 0);
  if (featured && totalPopularCards > 1) shown.add(featured.key);

  const rest = dedupeHomeRows(
    [
      { label: "Up Next", cards: input.queue },
      { label: "My list", cards: input.saved },
      input.because,
      ...input.popularRows,
    ],
    shown,
  );
  const rows = [
    ...(input.continuing.length > 0
      ? [{ label: "Continue watching", cards: input.continuing }]
      : []),
    ...rest,
  ];
  const topKeys = new Set([
    ...shown,
    ...rest.slice(0, 4).flatMap((row) => row.cards.map((card) => card.key)),
  ]);
  return {
    home: {
      ...(featured ? { featured } : {}),
      rows,
      ...(input.popularRows.length > 0 ? { more: homeMoreRows(input.defaultMode) } : {}),
      failed: input.failed || undefined,
    } satisfies PhoneHome,
    topKeys,
  };
}

export function attachNewEpisodeRow(
  home: PhoneHome,
  items: readonly { readonly key?: string; readonly body: string }[],
  knownOf: (key: string) => KnownTitle | undefined,
  now: number,
): PhoneHome {
  const shown = new Set<string>([
    ...(home.featured ? [home.featured.key] : []),
    ...(home.rows[0]?.label === "Continue watching" ? home.rows[0].cards.map((c) => c.key) : []),
  ]);
  const fresh: PhoneCard[] = [];
  for (const item of items) {
    if (!item.key || shown.has(item.key)) continue;
    const known = knownOf(item.key);
    if (!known) continue;
    shown.add(item.key);
    fresh.push({ ...cardOf(item.key, known, now), detail: item.body });
  }
  if (fresh.length === 0) return home;
  const first = home.rows[0];
  const hasContinue = first?.label === "Continue watching";
  const newRow: PhoneRow = { label: "New episodes", cards: fresh };
  return {
    ...home,
    rows: hasContinue && first ? [first, newRow, ...home.rows.slice(1)] : [newRow, ...home.rows],
  };
}

type AnimeEpRow = {
  index: number;
  name?: string;
  label: string;
  overview?: string;
  previewImageUrl?: string;
  airDate?: string;
  release?: { airDate?: string };
};
type ScreenEpRow = {
  number: number;
  name: string;
  overview: string;
  stillPath?: string;
  airDate: string;
  runtimeMinutes?: number;
};

export function episodeListCards(
  lane: PhoneLane,
  season: number,
  seen: ReadonlyMap<string, HistoryProgress>,
  items:
    | { readonly kind: "anime"; readonly rows: readonly AnimeEpRow[] }
    | { readonly kind: "screen"; readonly rows: readonly ScreenEpRow[] },
): readonly PhoneEpisode[] {
  const withProgress = (ep: PhoneEpisode): PhoneEpisode => {
    const row = seen.get(`${ep.season}:${ep.episode}`);
    return !row
      ? ep
      : isFinished(row)
        ? { ...ep, finished: true }
        : { ...ep, progress: fraction(row) };
  };
  return items.kind === "anime"
    ? items.rows.map((opt) =>
        withProgress({
          season: 1,
          episode: opt.index,
          name: opt.name ?? opt.label,
          overview: opt.overview,
          still: poster(opt.previewImageUrl, "w300"),
          airDate: formatEpisodeDate(opt.airDate ?? opt.release?.airDate),
        }),
      )
    : items.rows.map((row) =>
        withProgress({
          season: lane === "anime" ? 1 : season,
          episode: row.number,
          name: row.name || `Episode ${row.number}`,
          overview: row.overview || undefined,
          still: poster(row.stillPath, "w300"),
          airDate: formatEpisodeDate(row.airDate),
          minutes: row.runtimeMinutes,
        }),
      );
}
