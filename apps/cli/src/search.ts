import { catalogBackdropArtwork } from "@/domain/catalog/resolve-catalog-poster-url";
import { clipProse } from "@/domain/text-display";
import { isAnimeLikely } from "@/services/anime-classifier";
// Search service registry
//
// A SearchService wraps a search endpoint so the UI knows:
//   • which providers can consume its results
//   • which service name to show in error messages
//
// API providers own their own search() — they don't
// appear here. This layer is for providers that delegate search to a shared
// HTTP endpoint (TMDB proxy today; HiAnime as a future SearchService).
import {
  fetchTmdbJsonCached,
  formatTmdbSearchError,
  TMDB_PROXY_BASE,
} from "@/services/catalog/tmdb-proxy";
import { BoundedTtlCache } from "@kunai/core";
import type { ProviderArtworkInfo } from "@kunai/types";

export type SearchResult = {
  id: string;
  type: "movie" | "series";
  title: string;
  year: string;
  overview: string;
  posterPath: string | null;
  artwork?: ProviderArtworkInfo;
  rating?: number | null;
  popularity?: number | null;
  /** Deterministic anime detection (anime-classifier) for routing + badge. */
  isAnime?: boolean;
  externalIds?: { readonly tmdbId?: string };
};

// The catalog mirrors speak the TMDB /3 API. No API key is needed for the
// mirror lane; responses match TMDB /search/multi.

// Mapped-result cache on top of fetchTmdbJsonCached's JSON cache — the extra
// layer buys case-insensitive dedup (path keys differ by raw casing). Same
// short TTL as the JSON cache, plus a bound so a long session of distinct
// queries cannot grow it forever.
const RESULT_CACHE_TTL_MS = 2 * 60 * 1_000;
const RESULT_CACHE_MAX = 100;
const cache = new BoundedTtlCache<string, SearchResult[]>({
  ttlMs: RESULT_CACHE_TTL_MS,
  maxEntries: RESULT_CACHE_MAX,
});

async function fetchTmdbSearchJson(path: string, signal?: AbortSignal): Promise<unknown> {
  try {
    return await fetchTmdbJsonCached(path, signal, 8000);
  } catch (error) {
    throw formatTmdbSearchError(error);
  }
}

export async function searchTmdbCatalog(
  query: string,
  signal?: AbortSignal,
): Promise<SearchResult[]> {
  const key = query.toLowerCase().trim();
  const cached = cache.get(key);
  if (cached !== undefined) return cached;

  let data: Record<string, unknown>;
  try {
    data = (await fetchTmdbSearchJson(
      `/search/multi?language=en&page=1&query=${encodeURIComponent(query)}`,
      signal,
    )) as Record<string, unknown>;
  } catch (error) {
    throw formatTmdbSearchError(error);
  }
  const rawResults = Array.isArray(data.results) ? data.results : [];
  const results: SearchResult[] = rawResults
    .map(readSearchRecord)
    .filter((r) => r.media_type === "movie" || r.media_type === "tv")
    // Stubs nobody has voted on or drawn a poster for go last, not between real titles.
    .sort((left, right) => Number(isStub(left)) - Number(isStub(right)))
    .slice(0, 12)
    .map((r) => tmdbRecordToSearchResult(r, r.media_type === "tv" ? "series" : "movie"));

  cache.set(key, results);
  return results;
}

function isStub(r: ReturnType<typeof readSearchRecord>): boolean {
  return !readString(r.poster_path) && !r.vote_count;
}

function tmdbRecordToSearchResult(
  r: ReturnType<typeof readSearchRecord>,
  type: "movie" | "series",
): SearchResult {
  return {
    id: String(r.id),
    type,
    title: readString(r.title) || readString(r.name) || "Unknown",
    year: (readString(r.release_date) || readString(r.first_air_date)).split("-")[0] || "?",
    overview: clipProse(readString(r.overview)),
    posterPath: readString(r.poster_path) || null,
    artwork: catalogBackdropArtwork(readString(r.backdrop_path)),
    rating: typeof r.vote_average === "number" ? r.vote_average : null,
    popularity: typeof r.popularity === "number" ? r.popularity : null,
    isAnime: classifyRecordAnime(r),
    externalIds: { tmdbId: String(r.id) },
  };
}

/** One film or series by its TMDB id, as a search would have returned it. */
export async function lookupTmdbTitle(
  type: "movie" | "series",
  id: string,
  signal?: AbortSignal,
): Promise<SearchResult[]> {
  const path = `/${type === "series" ? "tv" : "movie"}/${encodeURIComponent(id)}?language=en`;
  const record = readSearchRecord(await fetchTmdbSearchJson(path, signal));
  if (!record.id) return [];
  // A title's own page lists genres as objects; the anime check reads ids.
  const genres = Array.isArray(record.genres) ? record.genres : [];
  const genre_ids = genres.map((genre) => readSearchRecord(genre).id);
  return [tmdbRecordToSearchResult({ ...record, genre_ids }, type)];
}

/** The film or series behind an IMDb id. Empty when TMDB does not know it. */
export async function lookupTmdbTitleByImdb(
  imdbId: string,
  signal?: AbortSignal,
): Promise<SearchResult[]> {
  const found = (await fetchTmdbSearchJson(
    `/find/${encodeURIComponent(imdbId)}?external_source=imdb_id`,
    signal,
  )) as Record<string, unknown> | null;
  const read = (key: string, type: "movie" | "series") => {
    const records = found?.[key];
    return Array.isArray(records)
      ? records.map((record) => tmdbRecordToSearchResult(readSearchRecord(record), type))
      : [];
  };
  return [...read("movie_results", "movie"), ...read("tv_results", "series")];
}

export type TmdbDiscoverPlan = {
  readonly urls: readonly { readonly url: string; readonly type: "movie" | "series" }[];
  readonly evidence: {
    readonly upstream: readonly string[];
    readonly unsupported: readonly string[];
  };
};

export async function discoverTmdbCatalog(
  intent: import("./domain/search/SearchIntent").SearchIntent,
  signal?: AbortSignal,
): Promise<SearchResult[]> {
  const { urls } = buildTmdbDiscoverPlan(intent);
  if (urls.length === 0) return searchTmdbCatalog(intent.query, signal);

  const responses = await Promise.allSettled(
    urls.map(async ({ url, type }) => {
      const path = url.slice(TMDB_PROXY_BASE.length);
      const data = (await fetchTmdbSearchJson(path, signal)) as Record<string, unknown>;
      const rawResults = Array.isArray(data.results) ? data.results : [];
      return rawResults
        .map(readSearchRecord)
        .filter((record) => record.id !== null && record.id !== undefined)
        .map((record) => tmdbRecordToSearchResult(record, type));
    }),
  );

  const fulfilled = responses
    .filter((response): response is PromiseFulfilledResult<SearchResult[]> => {
      return response.status === "fulfilled";
    })
    .flatMap((response) => response.value);
  if (fulfilled.length > 0) {
    const seen = new Set<string>();
    const deduped: SearchResult[] = [];
    for (const result of fulfilled) {
      const key = `${result.type}:${result.id}`;
      if (seen.has(key)) continue;
      seen.add(key);
      deduped.push(result);
      if (deduped.length >= 20) break;
    }
    return deduped;
  }

  const firstFailure = responses.find(
    (response): response is PromiseRejectedResult => response.status === "rejected",
  );
  throw formatTmdbSearchError(
    firstFailure?.reason instanceof Error
      ? firstFailure.reason
      : new Error("Search failed: all TMDB discover endpoints failed"),
  );
}

export function buildTmdbDiscoverUrls(
  intent: import("./domain/search/SearchIntent").SearchIntent,
): readonly { readonly url: string; readonly type: "movie" | "series" }[] {
  return buildTmdbDiscoverPlan(intent).urls;
}

export function buildTmdbDiscoverPlan(
  intent: import("./domain/search/SearchIntent").SearchIntent,
): TmdbDiscoverPlan {
  if (intent.query.trim().length > 0) {
    return { urls: [], evidence: { upstream: [], unsupported: [] } };
  }
  const mediaTypes = resolveTmdbMediaTypes(intent);
  if (mediaTypes.length === 0) {
    return { urls: [], evidence: { upstream: [], unsupported: [] } };
  }

  const urls: TmdbDiscoverPlan["urls"] = mediaTypes.map((mediaType) => {
    const params = new URLSearchParams({
      language: "en-US",
      page: "1",
      sort_by: tmdbSortBy(intent.sort, mediaType),
      "vote_count.gte": intent.sort === "rating" ? "150" : "20",
    });

    const genreId = resolveTmdbGenreId(intent.filters.genres?.[0], mediaType);
    if (genreId) params.set("with_genres", genreId);
    if (typeof intent.filters.minRating === "number") {
      params.set("vote_average.gte", String(intent.filters.minRating));
    }
    applyTmdbYearParams(params, intent.filters.year, mediaType);

    return {
      type: mediaType === "tv" ? ("series" as const) : ("movie" as const),
      url: `${TMDB_PROXY_BASE}/discover/${mediaType}?${params.toString()}`,
    };
  });

  return {
    urls,
    evidence: {
      upstream: buildTmdbUpstreamEvidence(intent, mediaTypes),
      unsupported: buildTmdbUnsupportedEvidence(intent, mediaTypes),
    },
  };
}

function resolveTmdbMediaTypes(
  intent: import("./domain/search/SearchIntent").SearchIntent,
): readonly ("movie" | "tv")[] {
  if (intent.filters.type === "movie" || intent.mode === "movie") return ["movie"];
  if (intent.filters.type === "series" || intent.mode === "series") return ["tv"];
  return ["movie", "tv"];
}

function tmdbSortBy(
  sort: import("./domain/search/SearchIntent").SearchSort,
  mediaType: "movie" | "tv",
): string {
  if (sort === "rating") return "vote_average.desc";
  if (sort === "recent")
    return mediaType === "movie" ? "primary_release_date.desc" : "first_air_date.desc";
  return "popularity.desc";
}

function applyTmdbYearParams(
  params: URLSearchParams,
  year: import("./domain/search/SearchIntent").SearchIntentFilters["year"],
  mediaType: "movie" | "tv",
): void {
  if (!year) return;
  const prefix = mediaType === "movie" ? "primary_release_date" : "first_air_date";
  if (typeof year === "number") {
    params.set(
      mediaType === "movie" ? "primary_release_year" : "first_air_date_year",
      String(year),
    );
    return;
  }
  if (typeof year.from === "number") params.set(`${prefix}.gte`, `${year.from}-01-01`);
  if (typeof year.to === "number") params.set(`${prefix}.lte`, `${year.to}-12-31`);
}

const TMDB_MOVIE_GENRES: Readonly<Record<string, string>> = {
  action: "28",
  adventure: "12",
  animation: "16",
  comedy: "35",
  crime: "80",
  documentary: "99",
  drama: "18",
  family: "10751",
  fantasy: "14",
  history: "36",
  horror: "27",
  mystery: "9648",
  romance: "10749",
  "science-fiction": "878",
  "sci-fi": "878",
  scifi: "878",
  thriller: "53",
  war: "10752",
  western: "37",
};

const TMDB_TV_GENRES: Readonly<Record<string, string>> = {
  action: "10759",
  adventure: "10759",
  animation: "16",
  comedy: "35",
  crime: "80",
  documentary: "99",
  drama: "18",
  family: "10751",
  kids: "10762",
  mystery: "9648",
  news: "10763",
  reality: "10764",
  romance: "10749",
  "science-fiction": "10765",
  "sci-fi": "10765",
  scifi: "10765",
  fantasy: "10765",
  soap: "10766",
  talk: "10767",
  politics: "10768",
  western: "37",
};

function resolveTmdbGenreId(genre: string | undefined, mediaType: "movie" | "tv"): string | null {
  if (!genre) return null;
  const normalized = genre.trim().toLowerCase().replace(/\s+/g, "-");
  return (mediaType === "movie" ? TMDB_MOVIE_GENRES : TMDB_TV_GENRES)[normalized] ?? null;
}

function buildTmdbUpstreamEvidence(
  intent: import("./domain/search/SearchIntent").SearchIntent,
  mediaTypes: readonly ("movie" | "tv")[],
): readonly string[] {
  return [
    intent.filters.type || intent.mode === "movie" || intent.mode === "series" ? "type" : null,
    getSupportedTmdbGenreEvidence(intent.filters.genres?.[0], mediaTypes),
    typeof intent.filters.minRating === "number" ? "rating" : null,
    intent.filters.year ? "year" : null,
    intent.sort !== "relevance" && intent.sort !== "progress" ? "sort" : null,
  ].filter((value): value is string => Boolean(value));
}

function buildTmdbUnsupportedEvidence(
  intent: import("./domain/search/SearchIntent").SearchIntent,
  mediaTypes: readonly ("movie" | "tv")[],
): readonly string[] {
  const genres = intent.filters.genres ?? [];
  return genres
    .filter((genre, index) => index > 0 || !isTmdbGenreSupported(genre, mediaTypes))
    .map((genre) => `genre:${normalizeTmdbGenreKey(genre)}`);
}

function getSupportedTmdbGenreEvidence(
  genre: string | undefined,
  mediaTypes: readonly ("movie" | "tv")[],
): string | null {
  if (!genre || !isTmdbGenreSupported(genre, mediaTypes)) return null;
  return `genre:${normalizeTmdbGenreKey(genre)}`;
}

function isTmdbGenreSupported(genre: string, mediaTypes: readonly ("movie" | "tv")[]): boolean {
  return mediaTypes.some((mediaType) => resolveTmdbGenreId(genre, mediaType));
}

function normalizeTmdbGenreKey(genre: string): string {
  return genre.trim().toLowerCase().replace(/\s+/g, "-");
}

function readSearchRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

/** Deterministic anime tag for a raw TMDB record (search has original_language + genre_ids). */
function classifyRecordAnime(r: Record<string, unknown>): boolean {
  return isAnimeLikely({
    original_language: typeof r.original_language === "string" ? r.original_language : undefined,
    genre_ids: Array.isArray(r.genre_ids)
      ? r.genre_ids.filter((g): g is number => typeof g === "number")
      : undefined,
    origin_country: Array.isArray(r.origin_country)
      ? r.origin_country.filter((c): c is string => typeof c === "string")
      : undefined,
  }).isAnime;
}

function readString(value: unknown): string {
  return typeof value === "string" ? value : "";
}
