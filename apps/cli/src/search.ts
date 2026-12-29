import { catalogBackdropArtwork } from "@/domain/catalog/resolve-catalog-poster-url";
import { canonicalGenre, genreExistsFor } from "@/domain/search/filter-catalog";
import type {
  FilterStateKey,
  SearchIntent,
  SearchIntentFilters,
  SearchSort,
} from "@/domain/search/SearchIntent";
import { clipProse } from "@/domain/text-display";
import { classifyRecordAnime } from "@/services/anime-classifier";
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
import {
  collectSearchPages,
  collectShortFilms,
  type SearchPagePolicy,
  type SearchPage,
} from "@/services/search/search-pages";
import { BoundedTtlCache } from "@kunai/core";
import { isJsonNumber, type ProviderArtworkInfo } from "@kunai/types";

export type SearchResult = {
  id: string;
  type: "movie" | "series";
  title: string;
  year: string;
  overview: string;
  posterPath: string | null;
  artwork?: ProviderArtworkInfo;
  tmdbGenreIds?: readonly number[];
  originalLanguage?: string;
  rating?: number | null;
  popularity?: number | null;
  /** Deterministic anime detection (anime-classifier) for routing + badge. */
  isAnime?: boolean;
  externalIds?: { readonly tmdbId?: string };
  release?: { readonly airDate?: string };
};

// The catalog mirrors speak the TMDB /3 API. No API key is needed for the
// mirror lane; responses match TMDB /search/multi.

// Mapped-result cache on top of fetchTmdbJsonCached's JSON cache — the extra
// layer buys case-insensitive dedup (path keys differ by raw casing). Same
// short TTL as the JSON cache, plus a bound so a long session of distinct
// queries cannot grow it forever.
const RESULT_CACHE_TTL_MS = 2 * 60 * 1_000;
const RESULT_CACHE_MAX = 100;
const cache = new BoundedTtlCache<string, SearchPage>({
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
  return (await readTextPage(query, 1, signal)).results.slice(0, 12);
}

async function readTextPage(
  query: string,
  page: number,
  signal?: AbortSignal,
  kind: "multi" | "movie" | "tv" = "multi",
): Promise<SearchPage> {
  const key = kind + ":" + page + ":" + query.toLowerCase().trim();
  const cached = cache.get(key);
  if (cached !== undefined) return cached;
  const data = readSearchRecord(
    await fetchTmdbSearchJson(
      `/search/${kind}?language=en&page=${page}&query=${encodeURIComponent(query)}`,
      signal,
    ),
  );
  if (!Array.isArray(data.results)) throw new Error("Invalid catalog response");
  // Typed endpoints omit media_type. A TV match can be many pages down
  // in mixed search even when it leads the TV results.
  const results = data.results
    .map(readSearchRecord)
    .filter(
      (r) =>
        r.id !== undefined &&
        r.id !== null &&
        (kind === "multi"
          ? r.media_type === "movie" || r.media_type === "tv"
          : !r.media_type || r.media_type === kind),
    )
    .sort((left, right) => Number(isStub(left)) - Number(isStub(right)))
    .map((r) =>
      tmdbRecordToSearchResult(
        r,
        (kind === "multi" ? r.media_type : kind) === "tv" ? "series" : "movie",
      ),
    );
  const answer = { results, lastPage: Number(data.total_pages ?? 1) };
  cache.set(key, answer);
  return answer;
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
    tmdbGenreIds: Array.isArray(r.genre_ids) ? r.genre_ids.filter(isJsonNumber) : undefined,
    originalLanguage: readString(r.original_language) || undefined,
    rating: typeof r.vote_average === "number" ? r.vote_average : null,
    popularity: typeof r.popularity === "number" ? r.popularity : null,
    isAnime: classifyRecordAnime(r),
    externalIds: { tmdbId: String(r.id) },
    release: {
      airDate: readString(r.release_date) || readString(r.first_air_date) || undefined,
    },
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
  const path = `/find/${encodeURIComponent(imdbId)}?external_source=imdb_id`;
  const found = readSearchRecord(await fetchTmdbSearchJson(path, signal));
  const read = (key: string, type: "movie" | "series") => {
    const records = found[key];
    return Array.isArray(records)
      ? records.map((record) => tmdbRecordToSearchResult(readSearchRecord(record), type))
      : [];
  };
  return [...read("movie_results", "movie"), ...read("tv_results", "series")];
}

type TmdbType = "movie" | "series";
export type TmdbDiscoverPlan = {
  readonly urls: readonly { readonly url: string; readonly type: TmdbType }[];
  readonly evidence: {
    readonly upstream: readonly FilterStateKey[];
    readonly unsupported: readonly FilterStateKey[];
  };
};

export async function discoverTmdbCatalog(
  intent: SearchIntent,
  signal?: AbortSignal,
  policy?: SearchPagePolicy,
): Promise<SearchResult[]> {
  if (intent.query.trim()) {
    const type = intent.filters.type;
    if (type === "series" || type === "movie") {
      // A mixed page and a typed page cover different titles. Choose on page
      // one and carry that choice across refills and Load more requests.
      let mixed = policy?.mixed === true;
      const typedPage = async (page: number) => {
        if (!mixed)
          try {
            return await readTextPage(
              intent.query,
              page,
              signal,
              type === "series" ? "tv" : "movie",
            );
          } catch (error) {
            if (signal?.aborted || page !== 1) throw error;
            mixed = true;
            policy?.onMixed?.();
          }
        const result = await readTextPage(intent.query, page, signal);
        return { ...result, results: result.results.filter((r) => r.type === type) };
      };
      return collectSearchPages([typedPage], signal, policy);
    }
    if (!policy?.narrow && policy?.startPage === undefined)
      return searchTmdbCatalog(intent.query, signal);
    return collectSearchPages([(page) => readTextPage(intent.query, page, signal)], signal, policy);
  }
  const { urls } = buildTmdbDiscoverPlan(intent);
  const sources = urls.map(({ url, type }) => async (page: number) => {
    const request = new URL(url);
    request.searchParams.set("page", String(page));
    const data = readSearchRecord(
      await fetchTmdbSearchJson(request.href.slice(TMDB_PROXY_BASE.length), signal),
    );
    const results = (Array.isArray(data.results) ? data.results : [])
      .map(readSearchRecord)
      .filter((record) => record.id !== null && record.id !== undefined)
      .map((record) => tmdbRecordToSearchResult(record, type));
    return { results, lastPage: Number(data.total_pages ?? 1) };
  });
  const limit = intent.filters.maxMinutes;
  // A runtime constraint always narrows discovery to the film endpoint.
  if (limit !== undefined && urls[0]?.type === "movie" && sources[0]) {
    return collectShortFilms(sources[0], signal, policy, async (row) => {
      const detail = readSearchRecord(
        await fetchTmdbSearchJson(`/movie/${encodeURIComponent(row.id)}?language=en-US`, signal),
      );
      const minutes = detail.runtime;
      return isJsonNumber(minutes) && minutes > 0 && minutes <= limit;
    });
  }
  const rows = await collectSearchPages(sources, signal, policy);
  if (intent.sort !== "rating" && intent.sort !== "recent") {
    // Each endpoint ranks its own titles, and popularity counts films and series on
    // different scales, so take one of each in turn.
    const films = rows.filter((row) => row.type === "movie");
    const series = rows.filter((row) => row.type === "series");
    const mixed: SearchResult[] = [];
    for (let i = 0; i < Math.max(films.length, series.length); i++) {
      const film = films[i];
      const show = series[i];
      if (film) mixed.push(film);
      if (show) mixed.push(show);
    }
    return policy?.narrow || policy?.startPage !== undefined ? mixed : mixed.slice(0, 20);
  }
  rows.sort((a, b) => compareTmdbResults(a, b, intent.sort));
  return policy?.narrow || policy?.startPage !== undefined ? rows : rows.slice(0, 20);
}

export function compareTmdbResults(
  left: SearchResult,
  right: SearchResult,
  sort: SearchSort,
): number {
  if (sort === "rating") return (right.rating ?? -1) - (left.rating ?? -1);
  if (sort === "popular") return (right.popularity ?? -1) - (left.popularity ?? -1);
  if (sort === "recent")
    return (right.release?.airDate ?? right.year).localeCompare(left.release?.airDate ?? left.year);
  return 0;
}

export function buildTmdbDiscoverUrls(intent: SearchIntent): TmdbDiscoverPlan["urls"] {
  return buildTmdbDiscoverPlan(intent).urls;
}

export function tmdbGenrePlan(intent: SearchIntent) {
  const { type, genres = [], withoutGenres = [] } = intent.filters;
  const types: TmdbType[] =
    type === "movie" || type === "series"
      ? [type]
      : intent.mode === "movie"
        ? ["movie"]
        : ["movie", "series"];
  const known = (genre: string) =>
    genreExistsFor(genre, "movie") || genreExistsFor(genre, "series");
  const wanted = genres.filter(known);
  const supported = types.filter((kind) => wanted.every((genre) => genreExistsFor(genre, kind)));
  const active =
    !intent.query.trim() && intent.filters.maxMinutes !== undefined && supported.includes("movie")
      ? (["movie"] as const)
      : supported;
  const rules = active.map((kind) => {
    const ids = (names: readonly string[]) => [
      ...new Set(
        names.flatMap((name) => {
          const id = (kind === "movie" ? TMDB_MOVIE_GENRES : TMDB_TV_GENRES)[canonicalGenre(name)];
          return genreExistsFor(name, kind) && id ? [Number(id)] : [];
        }),
      ),
    ];
    return { type: kind, include: ids(wanted), exclude: ids(withoutGenres) };
  });
  const typeConflict = !supported.length && wanted.length > 0;
  return {
    rules,
    applied: rules.some((rule) => rule.include.length || rule.exclude.length) || typeConflict,
    unsupported:
      genres.length !== wanted.length ||
      // A genre the catalog never files series under has none to leave out.
      withoutGenres.some((genre) => !known(genre)),
  };
}

export function buildTmdbDiscoverPlan(intent: SearchIntent): TmdbDiscoverPlan {
  if (intent.query.trim()) return { urls: [], evidence: { upstream: [], unsupported: [] } };
  const { filters, sort } = intent;
  const { rules, applied, unsupported } = tmdbGenrePlan(intent);
  const useLength = filters.maxMinutes !== undefined && rules.some((rule) => rule.type === "movie");
  const urls = rules.map(({ type, include, exclude }) => {
    const mediaType = type === "movie" ? "movie" : "tv";
    const params = new URLSearchParams({
      language: "en-US",
      page: "1",
      sort_by: tmdbSortBy(sort, mediaType),
      include_adult: "false",
      "vote_count.gte": String(voteFloor(type, intent)),
    });
    if (include.length) params.set("with_genres", include.join(","));
    if (exclude.length) params.set("without_genres", exclude.join(","));
    if (filters.origin) params.set("with_original_language", filters.origin);
    if (useLength) {
      params.set("with_runtime.gte", "1");
      params.set("with_runtime.lte", String(filters.maxMinutes));
    }
    if (filters.minRating !== undefined) params.set("vote_average.gte", String(filters.minRating));
    applyTmdbYearParams(params, filters.year, mediaType);
    if (sort === "recent") {
      const key = type === "movie" ? "primary_release_date.lte" : "first_air_date.lte";
      const today = new Date().toISOString().slice(0, 10);
      if ((params.get(key) ?? "") > today || !params.has(key)) params.set(key, today);
    }
    return { type, url: `${TMDB_PROXY_BASE}/discover/${mediaType}?${params}` };
  });
  const upstream: FilterStateKey[] = [];
  if (filters.type === "movie" || filters.type === "series") upstream.push("type");
  if (applied) upstream.push("genres");
  if (filters.origin) upstream.push("origin");
  if (useLength) upstream.push("maxMinutes");
  if (filters.minRating !== undefined) upstream.push("minRating");
  if (filters.year) upstream.push("year");
  if (sort !== "relevance" && sort !== "progress") upstream.push("sort");
  return { urls, evidence: { upstream, unsupported: unsupported ? ["genres"] : [] } };
}

/** A few votes can win a rating sort. Smaller catalogs need a lower floor to fill a page. */
function voteFloor(type: TmdbType, { filters, sort }: SearchIntent): number {
  if (sort !== "rating" && filters.minRating === undefined) return 20;
  const { year } = filters;
  const end = isJsonNumber(year) ? year : year?.to;
  const old = end !== undefined && end < 1990;
  const nonEnglish = filters.origin !== undefined && filters.origin !== "en";
  const step =
    2 * Number(sort !== "rating") +
    (old ? 2 : Number(isJsonNumber(year))) +
    Math.min(filters.genres?.length ?? 0, 2) +
    2 * Number(filters.maxMinutes !== undefined) +
    3 * Number(nonEnglish);
  const floors = type === "movie" ? [3000, 1000, 300, 100, 40] : [1500, 300, 100, 50, 25];
  return floors[step] ?? 20;
}

function tmdbSortBy(sort: SearchSort, mediaType: "movie" | "tv"): string {
  if (sort === "rating") return "vote_average.desc";
  if (sort === "recent")
    return mediaType === "movie" ? "primary_release_date.desc" : "first_air_date.desc";
  return "popularity.desc";
}

function applyTmdbYearParams(
  params: URLSearchParams,
  year: SearchIntentFilters["year"],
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
  music: "10402",
  mystery: "9648",
  romance: "10749",
  "science-fiction": "878",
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
  reality: "10764",
  "science-fiction": "10765",
  fantasy: "10765",
  war: "10768",
  western: "37",
};

function readSearchRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function readString(value: unknown): string {
  return typeof value === "string" ? value : "";
}
