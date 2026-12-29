/**
 * Live catalog check for Kunai's search filters.
 *
 * Calls the real `searchTitles` through the real `SearchRegistryImpl` and
 * `ProviderRegistry`, then verifies every returned title against the catalog's
 * own detail record fetched separately (never trusting Kunai's result fields).
 * Also checks the genres claimed by `filter-catalog.ts` against TMDB and AniList.
 *
 * Options:
 *   --refresh-cache   ignore cached detail records under /var/tmp
 *   --probe-genres    also probe TMDB /discover per genre (adds ~35 requests)
 *
 * Touches no real user profile: uses an isolated profile under /var/tmp and
 * stores cached detail records in /var/tmp/kunai-live-filters-cache.
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { loadProductionProviderModules } from "@/container/bootstrap-providers";
import type { Logger } from "@/infra/logger/Logger";
import type { Span, Tracer } from "@/infra/tracer/Tracer";
import { ANILIST_GRAPHQL_URL } from "@/services/catalog/anilist-client";
import {
  resolveTmdbApiKey,
  TMDB_DIRECT_BASE,
  TMDB_PROXY_BASE,
} from "@/services/catalog/tmdb-proxy";
import { createProviderPrioritySnapshot } from "@/services/providers/provider-priority";
import { createProviderRegistry } from "@/services/providers/ProviderRegistry";
import { SEARCH_SERVICE_DEFINITIONS } from "@/services/search/definitions";
import { SearchRegistryImpl } from "@/services/search/SearchRegistry";
import { searchTitles } from "@/services/search/SearchRoutingService";
import { DEFAULT_CONFIG } from "@kunai/config";
import { createProviderEngine } from "@kunai/core";
import { isJsonNumber, isJsonObject, isJsonString, type JsonObject } from "@kunai/types";

import { storageRootEnv } from "../helpers/storage-env";
import {
  buildIntentForCase,
  catalogGenreToAniListName,
  catalogGenresFor,
  checkOrderAndUnreleased,
  FILTER_CASES,
  findDroppedEvidence,
  formatCasesTable,
  mapAniListGenreToCatalogId,
  mapTmdbGenreNameToCatalogIds,
  validateDetailAgainstIntent,
  type CatalogDetailRecord,
  type FilterCaseResult,
} from "./filters-check";

const MAX_REQUESTS = 199;
const CACHE_DIR = "/var/tmp/kunai-live-filters-cache";
const CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const ANILIST_GAP_MS = 2_200;
const TMDB_GAP_MS = 120;
const OTHER_GAP_MS = 150;

const args = new Set(process.argv.slice(2));
const refreshCache = args.has("--refresh-cache");
const probeTmdbGenres = args.has("--probe-genres");

class BudgetError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "BudgetError";
  }
}

class RateLimitError extends Error {
  constructor(url: string) {
    super(`HTTP 429 from ${new URL(url).host} — stopping immediately`);
    this.name = "RateLimitError";
  }
}

function noopLogger(): Logger {
  const logger: Logger = {
    debug: () => {},
    info: () => {},
    warn: () => {},
    error: () => {},
    fatal: () => {},
    child: () => logger,
  };
  return logger;
}

function noopTracer(): Tracer {
  const span: Span = {
    id: "live-filters",
    name: "live-filters",
    startTime: 0,
    attributes: {},
    events: [],
    setAttribute: () => {},
    addEvent: () => {},
    end: () => {},
  };
  return {
    span: async (_name, fn) => fn(span),
    getCurrentTrace: () => null,
    getCurrentSpan: () => null,
  };
}

function readCached<T>(key: string): T | null {
  if (refreshCache) return null;
  const path = join(CACHE_DIR, `${key}.json`);
  if (!existsSync(path)) return null;
  try {
    // SAFETY: cache files in CACHE_DIR are written exclusively by writeCached<T> with { savedAt, value }.
    const raw = JSON.parse(readFileSync(path, "utf8")) as { savedAt: number; value: T };
    if (Date.now() - raw.savedAt > CACHE_TTL_MS) return null;
    return raw.value;
  } catch {
    return null;
  }
}

function writeCached<T>(key: string, value: T): void {
  mkdirSync(CACHE_DIR, { recursive: true });
  writeFileSync(join(CACHE_DIR, `${key}.json`), JSON.stringify({ savedAt: Date.now(), value }));
}

function installProfileEnv(rootDir: string): () => void {
  const env = storageRootEnv(rootDir);
  const previous = new Map<string, string | undefined>();
  for (const [key, value] of Object.entries(env)) {
    previous.set(key, process.env[key]);
    process.env[key] = value;
  }
  return () => {
    for (const [key, value] of previous) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  };
}

type PoliteFetchGate = {
  readonly getRequestCount: () => number;
  readonly getHostCounts: () => Readonly<Record<string, number>>;
  readonly restore: () => void;
};

const TMDB_SITES = ["wingsdatabase.com", "themoviedb.org", "tmdb.org"];

function isSite(host: string, site: string): boolean {
  return host === site || host.endsWith(`.${site}`);
}

function installPoliteFetchGate(): PoliteFetchGate {
  const realFetch = globalThis.fetch;
  let requestCount = 0;
  const hostCounts = new Map<string, number>();
  const lastAtByHost = new Map<string, number>();
  let queue: Promise<void> = Promise.resolve();

  const waitTurn = async (host: string): Promise<void> => {
    const gap = isSite(host, "anilist.co")
      ? ANILIST_GAP_MS
      : TMDB_SITES.some((site) => isSite(host, site))
        ? TMDB_GAP_MS
        : OTHER_GAP_MS;
    const last = lastAtByHost.get(host) ?? 0;
    const waitMs = Math.max(0, last + gap - Date.now());
    if (waitMs > 0) await Bun.sleep(waitMs);
    lastAtByHost.set(host, Date.now());
  };

  const gatedFetch = async (
    input: string | URL | Request,
    init?: RequestInit,
  ): Promise<Response> => {
    const url = isJsonString(input) ? input : input instanceof URL ? input.href : input.url;
    const host = new URL(url).host;

    let release!: () => void;
    const previous = queue;
    queue = new Promise<void>((resolve) => {
      release = resolve;
    });
    await previous;
    try {
      if (requestCount >= MAX_REQUESTS) {
        throw new BudgetError(`Reached request budget (${MAX_REQUESTS})`);
      }
      await waitTurn(host);
      requestCount += 1;
      hostCounts.set(host, (hostCounts.get(host) ?? 0) + 1);
      const response = await realFetch(input, init);
      if (response.status === 429) {
        await response.body?.cancel().catch(() => undefined);
        throw new RateLimitError(url);
      }
      return response;
    } finally {
      release();
    }
  };

  globalThis.fetch = Object.assign(gatedFetch, { preconnect: realFetch.preconnect });
  return {
    getRequestCount: () => requestCount,
    getHostCounts: () => Object.fromEntries(hostCounts),
    restore: () => {
      globalThis.fetch = realFetch;
    },
  };
}

async function fetchTmdbRawJson(path: string): Promise<JsonObject> {
  const credential = resolveTmdbApiKey();
  const base = credential.key ? TMDB_DIRECT_BASE : TMDB_PROXY_BASE;
  const separator = path.includes("?") ? "&" : "?";
  const url =
    credential.key && credential.kind === "api-key"
      ? `${base}${path}${separator}api_key=${encodeURIComponent(credential.key)}`
      : `${base}${path}`;
  const headers = new Headers({ accept: "application/json" });
  if (credential.key && credential.kind === "bearer") {
    headers.set("authorization", `Bearer ${credential.key}`);
  }
  const response = await fetch(url, { headers, signal: AbortSignal.timeout(15_000) });
  if (!response.ok) {
    throw new Error(`TMDB ${path} returned HTTP ${response.status}`);
  }
  const parsed = await response.json();
  if (!isJsonObject(parsed)) {
    throw new Error(`TMDB ${path} returned non-object JSON`);
  }
  return parsed;
}

async function fetchAniListRawJson(query: string, variables?: JsonObject): Promise<JsonObject> {
  const response = await fetch(ANILIST_GRAPHQL_URL, {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json" },
    body: JSON.stringify({ query, variables }),
    signal: AbortSignal.timeout(20_000),
  });
  if (!response.ok) {
    throw new Error(`AniList returned HTTP ${response.status}`);
  }
  const parsed = await response.json();
  if (!isJsonObject(parsed)) {
    throw new Error("AniList returned non-object JSON");
  }
  return parsed;
}

async function fetchTmdbDetail(
  mediaType: "movie" | "series",
  id: string,
): Promise<CatalogDetailRecord> {
  const cacheKey = `tmdb-${mediaType}-${id}`;
  const cached = readCached<CatalogDetailRecord>(cacheKey);
  if (cached) return cached;

  const endpoint =
    mediaType === "movie" ? `/movie/${id}?language=en-US` : `/tv/${id}?language=en-US`;
  const raw = await fetchTmdbRawJson(endpoint);
  const rawGenres = Array.isArray(raw.genres) ? raw.genres : [];
  const genres = [
    ...new Set(
      rawGenres.flatMap((entry) => {
        const name = isJsonObject(entry) && isJsonString(entry.name) ? entry.name : "";
        return name ? mapTmdbGenreNameToCatalogIds(name, mediaType) : [];
      }),
    ),
  ];
  const dateField = mediaType === "movie" ? raw.release_date : raw.first_air_date;
  const releaseDate = isJsonString(dateField) && dateField.length >= 4 ? dateField : null;
  const year = releaseDate ? Number.parseInt(releaseDate.slice(0, 4), 10) : null;
  const record: CatalogDetailRecord = {
    catalog: "tmdb",
    id,
    mediaType,
    title: String(raw.title ?? raw.name ?? raw.original_title ?? raw.original_name ?? id),
    genres,
    year: Number.isFinite(year) ? year : null,
    releaseDate,
    rating: isJsonNumber(raw.vote_average) ? raw.vote_average : null,
    popularity: isJsonNumber(raw.popularity) ? raw.popularity : null,
    origin: isJsonString(raw.original_language) ? raw.original_language : null,
    runtimeMinutes: isJsonNumber(raw.runtime) ? raw.runtime : null,
    status: isJsonString(raw.status) ? raw.status : null,
    fetchedAt: new Date().toISOString(),
  };
  writeCached(cacheKey, record);
  return record;
}

async function fetchAniListDetailsBatch(
  ids: readonly string[],
): Promise<Map<string, CatalogDetailRecord>> {
  const result = new Map<string, CatalogDetailRecord>();
  const missing: number[] = [];

  for (const id of new Set(ids)) {
    const cached = readCached<CatalogDetailRecord>(`anilist-${id}`);
    if (cached) {
      result.set(id, cached);
    } else if (/^\d+$/.test(id)) {
      missing.push(Number(id));
    }
  }

  for (let offset = 0; offset < missing.length; offset += 50) {
    const chunk = missing.slice(offset, offset + 50);
    const data = await fetchAniListRawJson(
      `query($ids: [Int]) {
        Page(page: 1, perPage: 50) {
          media(id_in: $ids, type: ANIME) {
            id
            title { english romaji native }
            genres
            averageScore
            popularity
            startDate { year month day }
            status
            format
            duration
          }
        }
      }`,
      { ids: chunk },
    );
    const dataObj = isJsonObject(data.data) ? data.data : null;
    const pageObj = dataObj && isJsonObject(dataObj.Page) ? dataObj.Page : null;
    const mediaList = pageObj && Array.isArray(pageObj.media) ? pageObj.media : [];

    for (const media of mediaList) {
      if (!isJsonObject(media) || !isJsonNumber(media.id)) continue;
      const id = String(media.id);
      const startDate = isJsonObject(media.startDate) ? media.startDate : null;
      const y = startDate && isJsonNumber(startDate.year) ? startDate.year : null;
      const m = startDate && isJsonNumber(startDate.month) ? startDate.month : null;
      const d = startDate && isJsonNumber(startDate.day) ? startDate.day : null;
      const releaseDate =
        y !== null
          ? `${String(y).padStart(4, "0")}-${String(m ?? 1).padStart(2, "0")}-${String(d ?? 1).padStart(2, "0")}`
          : null;
      const titleObj = isJsonObject(media.title) ? media.title : null;
      const title =
        (titleObj && isJsonString(titleObj.english) && titleObj.english) ||
        (titleObj && isJsonString(titleObj.romaji) && titleObj.romaji) ||
        (titleObj && isJsonString(titleObj.native) && titleObj.native) ||
        id;
      const rawMediaGenres = Array.isArray(media.genres) ? media.genres : [];
      const record: CatalogDetailRecord = {
        catalog: "anilist",
        id,
        mediaType: "anime",
        title,
        genres: rawMediaGenres.filter(isJsonString).map(mapAniListGenreToCatalogId),
        year: y,
        releaseDate,
        rating: isJsonNumber(media.averageScore) ? media.averageScore / 10 : null,
        popularity: isJsonNumber(media.popularity) ? media.popularity : null,
        origin: null,
        runtimeMinutes: isJsonNumber(media.duration) ? media.duration : null,
        status: isJsonString(media.status) ? media.status : null,
        fetchedAt: new Date().toISOString(),
      };
      writeCached(`anilist-${id}`, record);
      result.set(id, record);
    }
  }

  return result;
}

type GenreCheckSummary = {
  readonly ok: boolean;
  readonly issues: readonly string[];
  readonly tmdbMovieGenres: readonly string[];
  readonly tmdbTvGenres: readonly string[];
  readonly anilistGenres: readonly string[];
};

async function checkCatalogGenres(): Promise<GenreCheckSummary> {
  const issues: string[] = [];

  const movieGenreList = await fetchTmdbRawJson("/genre/movie/list?language=en-US");
  const tvGenreList = await fetchTmdbRawJson("/genre/tv/list?language=en-US");
  const parseGenres = (raw: JsonObject) =>
    (Array.isArray(raw.genres) ? raw.genres : []).flatMap((entry) =>
      isJsonObject(entry) && isJsonNumber(entry.id) && isJsonString(entry.name)
        ? [{ id: entry.id, name: entry.name }]
        : [],
    );
  const tmdbMovies = parseGenres(movieGenreList);
  const tmdbTv = parseGenres(tvGenreList);

  const movieCatalog = catalogGenresFor("screen", "movie");
  const tvCatalog = catalogGenresFor("screen", "series");
  const animeCatalog = catalogGenresFor("anime", undefined);

  const tmdbMovieMapped = new Set(
    tmdbMovies.flatMap((g) => mapTmdbGenreNameToCatalogIds(g.name, "movie")),
  );
  const tmdbTvMapped = new Set(
    tmdbTv.flatMap((g) => mapTmdbGenreNameToCatalogIds(g.name, "series")),
  );

  for (const genre of movieCatalog) {
    if (!tmdbMovieMapped.has(genre.id)) {
      issues.push(`movie genre "${genre.id}" (${genre.label}) is not in TMDB /genre/movie/list`);
    }
  }
  for (const g of tmdbMovies) {
    const mapped = mapTmdbGenreNameToCatalogIds(g.name, "movie");
    if (!mapped.some((id) => movieCatalog.some((c) => c.id === id))) {
      issues.push(`TMDB movie genre "${g.name}" (id ${g.id}) is missing from filter-catalog.ts`);
    }
  }

  for (const genre of tvCatalog) {
    if (!tmdbTvMapped.has(genre.id)) {
      issues.push(`series genre "${genre.id}" (${genre.label}) is not in TMDB /genre/tv/list`);
    }
  }
  for (const g of tmdbTv) {
    const mapped = mapTmdbGenreNameToCatalogIds(g.name, "series");
    if (!mapped.some((id) => tvCatalog.some((c) => c.id === id))) {
      issues.push(`TMDB TV genre "${g.name}" (id ${g.id}) is missing from filter-catalog.ts`);
    }
  }

  // Single GraphQL request checks GenreCollection AND whether every claimed anime genre returns titles.
  const aliasParts = animeCatalog.map((genre, index) => {
    const aniName = catalogGenreToAniListName(genre.id);
    return `g${index}: Page(page: 1, perPage: 1) { pageInfo { total } media(type: ANIME, isAdult: false, status_not: NOT_YET_RELEASED, genre_in: [${JSON.stringify(aniName)}]) { id } }`;
  });
  const aniData = await fetchAniListRawJson(`query { GenreCollection ${aliasParts.join(" ")} }`);
  const payload = isJsonObject(aniData.data) ? aniData.data : {};
  const anilistGenres = Array.isArray(payload.GenreCollection)
    ? payload.GenreCollection.filter(isJsonString)
    : [];
  const anilistSet = new Set(anilistGenres);

  for (const [index, genre] of animeCatalog.entries()) {
    const aniName = catalogGenreToAniListName(genre.id);
    if (!anilistSet.has(aniName)) {
      issues.push(
        `anime genre "${genre.id}" (${genre.label}) -> "${aniName}" not in AniList GenreCollection`,
      );
    }
    const page = payload[`g${index}`];
    const pageMedia = isJsonObject(page) && Array.isArray(page.media) ? page.media : [];
    if (!pageMedia.length) {
      issues.push(`anime genre "${genre.id}" (${genre.label}) returned 0 titles on AniList`);
    }
  }
  for (const aniName of anilistGenres) {
    const mapped = mapAniListGenreToCatalogId(aniName);
    if (!animeCatalog.some((c) => c.id === mapped)) {
      issues.push(`AniList genre "${aniName}" is missing from filter-catalog.ts`);
    }
  }

  if (probeTmdbGenres) {
    for (const g of tmdbMovies) {
      const res = await fetchTmdbRawJson(
        `/discover/movie?language=en-US&page=1&with_genres=${g.id}`,
      );
      const count = Array.isArray(res.results) ? res.results.length : 0;
      if (count === 0) issues.push(`TMDB movie genre "${g.name}" (${g.id}) returned 0 titles`);
    }
    for (const g of tmdbTv) {
      const res = await fetchTmdbRawJson(`/discover/tv?language=en-US&page=1&with_genres=${g.id}`);
      const count = Array.isArray(res.results) ? res.results.length : 0;
      if (count === 0) issues.push(`TMDB TV genre "${g.name}" (${g.id}) returned 0 titles`);
    }
  }

  return {
    ok: issues.length === 0,
    issues,
    tmdbMovieGenres: tmdbMovies.map((g) => `${g.name} (${g.id})`),
    tmdbTvGenres: tmdbTv.map((g) => `${g.name} (${g.id})`),
    anilistGenres,
  };
}

const todayIso = new Date().toISOString().slice(0, 10);
const profileDir = mkdtempSync("/var/tmp/kunai-live-filters-profile-");
const restoreEnv = installProfileEnv(profileDir);
const fetchGate = installPoliteFetchGate();

const results: FilterCaseResult[] = [];
let genreSummary: GenreCheckSummary | null = null;
let fatalError: string | null = null;

try {
  const logger = noopLogger();
  const tracer = noopTracer();
  const providerModules = await loadProductionProviderModules(
    createProviderPrioritySnapshot(DEFAULT_CONFIG),
  );
  const engine = createProviderEngine({ modules: providerModules });
  const providerRegistry = createProviderRegistry(engine, {
    ...createProviderPrioritySnapshot(DEFAULT_CONFIG),
    disabledProviderIds: [],
  });
  const searchRegistry = new SearchRegistryImpl({ logger, tracer }, SEARCH_SERVICE_DEFINITIONS);

  const defaultSeriesProvider = providerRegistry.getDefault(false).metadata.id;
  const defaultAnimeProvider = providerRegistry.getDefault(true).metadata.id;

  const animeResultsByCase = new Map<
    string,
    {
      readonly searchResults: Awaited<ReturnType<typeof searchTitles>>;
      readonly intent: ReturnType<typeof buildIntentForCase>["intent"];
    }
  >();

  for (const filterCase of FILTER_CASES) {
    const { intent, parseErrors } = buildIntentForCase(filterCase);
    if (parseErrors.length > 0) {
      results.push({
        id: filterCase.id,
        description: filterCase.description,
        queryText: filterCase.queryText,
        sourceId: "parser",
        strategy: "error",
        count: 0,
        checkedCount: 0,
        unverifiableTitles: [],
        brokenTitles: [],
        orderViolations: [],
        unreleasedTitles: [],
        mixedMediaNote: null,
        droppedEvidence: [],
        unsupportedEvidence: [],
        upstreamEvidence: [],
        localEvidence: [],
        error: `Parse errors: ${parseErrors.join(", ")}`,
      });
      continue;
    }

    const mode = filterCase.sessionMode === "anime" ? "anime" : "series";
    const providerId = mode === "anime" ? defaultAnimeProvider : defaultSeriesProvider;

    try {
      const searchResult = await searchTitles(intent, {
        mode,
        providerId,
        animeLanguageProfile: { audio: "sub", subtitle: "en", quality: "1080p" },
        searchRegistry,
        providerRegistry,
        enrichAnimeMetadata: false,
      });

      if (mode === "anime") {
        animeResultsByCase.set(filterCase.id, { searchResults: searchResult, intent });
        continue;
      }

      const details: CatalogDetailRecord[] = [];
      const unverifiableTitles: string[] = [];
      const brokenTitles: { id: string; title: string; reasons: string[] }[] = [];

      for (const item of searchResult.results) {
        const tmdbId = item.externalIds?.tmdbId ?? item.id;
        if (!/^\d+$/.test(tmdbId) || (item.type !== "movie" && item.type !== "series")) {
          unverifiableTitles.push(`${item.title} (${item.id})`);
          continue;
        }
        const detail = await fetchTmdbDetail(item.type, tmdbId);
        details.push(detail);
        const reasons = validateDetailAgainstIntent(detail, intent);
        if (reasons.length > 0) {
          brokenTitles.push({ id: detail.id, title: detail.title, reasons: [...reasons] });
        }
      }

      const { orderViolations, unreleasedTitles } = checkOrderAndUnreleased(
        details,
        intent.sort,
        todayIso,
      );
      const movieCount = details.filter((d) => d.mediaType === "movie").length;
      const seriesCount = details.filter((d) => d.mediaType === "series").length;
      const mixedMediaNote = filterCase.expectMixedMedia
        ? `movies=${movieCount}, series=${seriesCount}${movieCount === 0 || seriesCount === 0 ? " (MISSING TYPE)" : ""}`
        : null;

      results.push({
        id: filterCase.id,
        description: filterCase.description,
        queryText: filterCase.queryText,
        sourceId: searchResult.sourceId,
        strategy: searchResult.strategy,
        count: searchResult.results.length,
        checkedCount: details.length,
        unverifiableTitles,
        brokenTitles,
        orderViolations,
        unreleasedTitles,
        mixedMediaNote,
        droppedEvidence: findDroppedEvidence(intent, searchResult.evidence),
        unsupportedEvidence: [...searchResult.evidence.unsupported],
        upstreamEvidence: [...searchResult.evidence.upstream],
        localEvidence: [...searchResult.evidence.local],
      });
    } catch (error) {
      if (error instanceof RateLimitError || error instanceof BudgetError) throw error;
      results.push({
        id: filterCase.id,
        description: filterCase.description,
        queryText: filterCase.queryText,
        sourceId: "error",
        strategy: "error",
        count: 0,
        checkedCount: 0,
        unverifiableTitles: [],
        brokenTitles: [],
        orderViolations: [],
        unreleasedTitles: [],
        mixedMediaNote: null,
        droppedEvidence: [],
        unsupportedEvidence: [],
        upstreamEvidence: [],
        localEvidence: [],
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }

  // Batch-fetch all AniList detail records across every anime case in 1-3 requests.
  const allAnimeIds = [...animeResultsByCase.values()].flatMap(({ searchResults }) =>
    searchResults.results.map((item) => item.externalIds?.anilistId ?? item.id),
  );
  const animeDetails = await fetchAniListDetailsBatch(allAnimeIds);

  for (const filterCase of FILTER_CASES) {
    const entry = animeResultsByCase.get(filterCase.id);
    if (!entry) continue;
    const { searchResults, intent } = entry;
    const details: CatalogDetailRecord[] = [];
    const unverifiableTitles: string[] = [];
    const brokenTitles: { id: string; title: string; reasons: string[] }[] = [];

    for (const item of searchResults.results) {
      const anilistId = item.externalIds?.anilistId ?? item.id;
      const detail = animeDetails.get(anilistId);
      if (!detail) {
        unverifiableTitles.push(`${item.title} (${anilistId})`);
        continue;
      }
      details.push(detail);
      const reasons = validateDetailAgainstIntent(detail, intent);
      if (reasons.length > 0) {
        brokenTitles.push({ id: detail.id, title: detail.title, reasons: [...reasons] });
      }
    }

    const { orderViolations, unreleasedTitles } = checkOrderAndUnreleased(
      details,
      intent.sort,
      todayIso,
    );

    results.push({
      id: filterCase.id,
      description: filterCase.description,
      queryText: filterCase.queryText,
      sourceId: searchResults.sourceId,
      strategy: searchResults.strategy,
      count: searchResults.results.length,
      checkedCount: details.length,
      unverifiableTitles,
      brokenTitles,
      orderViolations,
      unreleasedTitles,
      mixedMediaNote: null,
      droppedEvidence: findDroppedEvidence(intent, searchResults.evidence),
      unsupportedEvidence: [...searchResults.evidence.unsupported],
      upstreamEvidence: [...searchResults.evidence.upstream],
      localEvidence: [...searchResults.evidence.local],
    });
  }

  genreSummary = await checkCatalogGenres();
} catch (error) {
  fatalError = error instanceof Error ? error.message : String(error);
} finally {
  fetchGate.restore();
  restoreEnv();
  rmSync(profileDir, { recursive: true, force: true });
}

console.log(`Requests made: ${fetchGate.getRequestCount()} / ${MAX_REQUESTS}`);
console.log(`Requests by host: ${JSON.stringify(fetchGate.getHostCounts())}`);
console.log(`Detail cache: ${CACHE_DIR}`);
if (fatalError) console.error(`Stopped early: ${fatalError}`);

console.log("\n## Filter Cases\n");
console.log(formatCasesTable(results));

console.log("\n## Details\n");
for (const row of results) {
  const issues =
    row.error ||
    row.brokenTitles.length > 0 ||
    row.orderViolations.length > 0 ||
    row.unreleasedTitles.length > 0 ||
    row.droppedEvidence.length > 0 ||
    row.unverifiableTitles.length > 0 ||
    row.mixedMediaNote?.includes("MISSING TYPE") ||
    row.count === 0;
  if (!issues) continue;
  console.log(
    `### ${row.id} (\`${row.queryText}\`) [${row.sourceId}/${row.strategy}, ${row.count} titles]`,
  );
  if (row.error) console.log(`- Error: ${row.error}`);
  if (row.mixedMediaNote) console.log(`- Mixed media: ${row.mixedMediaNote}`);
  if (row.droppedEvidence.length > 0)
    console.log(`- Dropped evidence: ${row.droppedEvidence.join(", ")}`);
  if (row.unsupportedEvidence.length > 0)
    console.log(`- Reported unsupported: ${row.unsupportedEvidence.join(", ")}`);
  if (row.upstreamEvidence.length > 0 || row.localEvidence.length > 0) {
    console.log(
      `- Reported applied: upstream=[${row.upstreamEvidence.join(", ")}] local=[${row.localEvidence.join(", ")}]`,
    );
  }
  if (row.unverifiableTitles.length > 0) {
    console.log(
      `- Unverifiable (${row.unverifiableTitles.length}): ${row.unverifiableTitles.slice(0, 5).join(", ")}`,
    );
  }
  if (row.brokenTitles.length > 0) {
    console.log(`- Broken (${row.brokenTitles.length}):`);
    for (const item of row.brokenTitles.slice(0, 5)) {
      console.log(`  - ${item.title}: ${item.reasons.join("; ")}`);
    }
    if (row.brokenTitles.length > 5) console.log(`  - ...and ${row.brokenTitles.length - 5} more`);
  }
  if (row.orderViolations.length > 0) {
    console.log(`- Order violations (${row.orderViolations.length}):`);
    for (const v of row.orderViolations.slice(0, 5)) {
      console.log(`  - ${v.title}: ${v.reason}`);
    }
  }
  if (row.unreleasedTitles.length > 0) {
    console.log(
      `- Unreleased (${row.unreleasedTitles.length}): ${row.unreleasedTitles.slice(0, 5).join(", ")}`,
    );
  }
}

if (genreSummary) {
  console.log("\n## Genre Catalog Check\n");
  if (genreSummary.issues.length === 0) {
    console.log("All genres match TMDB and AniList.");
  } else {
    for (const issue of genreSummary.issues) console.log(`- ${issue}`);
  }
}

const hasFailures =
  Boolean(fatalError) ||
  results.some(
    (row) =>
      Boolean(row.error) ||
      row.count === 0 ||
      row.brokenTitles.length > 0 ||
      row.orderViolations.length > 0 ||
      row.unreleasedTitles.length > 0 ||
      row.droppedEvidence.length > 0 ||
      row.unverifiableTitles.length > 0 ||
      Boolean(row.mixedMediaNote?.includes("MISSING TYPE")),
  ) ||
  (genreSummary ? !genreSummary.ok : true);

process.exit(hasFailures ? 1 : 0);
