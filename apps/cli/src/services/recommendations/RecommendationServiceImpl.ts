// RecommendationServiceImpl
//
// TMDB-backed recommendation service with SQLite cache.
// Falls back from the TMDB mirror chain to the direct TMDB API on failure.

import type { ContentType, SearchResult } from "@/domain/types";
import { createCacheGenerationGate } from "@/infra/concurrency/cache-generation";
import { classifyRecordAnime } from "@/services/anime-classifier";
import { parseCachedSearchResults } from "@/services/catalog/cached-search-results";
import {
  recordFallbackCatalogAnswer,
  recordPrimaryCatalogAnswer,
} from "@/services/catalog/catalog-source-ledger";
import { clearTmdbSessionCache, fetchTmdbJsonCached } from "@/services/catalog/tmdb-proxy";
import { RecommendationCacheRepository } from "@kunai/storage";
import { isJsonNumber, isJsonObject, isJsonString, type JsonValue } from "@kunai/types";

import type {
  RecommendationHistorySeed,
  RecommendationSection,
  RecommendationService,
} from "./RecommendationService";

// ── Cache helpers (exported for tests) ────────────────────────────────────────

export function buildRecommendCacheKey(id: string, type: string): string {
  return `recommend:${type}:${id}`;
}

export function isCacheExpired(cachedAt: number, ttlMs: number): boolean {
  return Date.now() - cachedAt > ttlMs;
}

const TTL_SIMILAR = 24 * 60 * 60 * 1000;
const TTL_TRENDING = 6 * 60 * 60 * 1000;
/**
 * How long a row survives past its freshness TTL as the last good answer.
 *
 * Freshness and retention are different clocks. The repository deletes a row
 * on read once `expires_at` passes, and startup maintenance prunes expired
 * rows, so writing `expires_at = now + freshness TTL` meant the "stale"
 * fallback could never find anything older than the TTL: a TMDB outage longer
 * than 6 hours blanked trending and recommendations. The row now lives for the
 * retention window; freshness is judged from the payload's `cachedAt`.
 */
export const RECOMMENDATION_STALE_RETENTION_MS = 14 * 24 * 60 * 60 * 1000;

// ── Fetch helper ──────────────────────────────────────────────────────────────

const PERSONALIZED_HISTORY_LIMIT = 5;

async function tmdbFetch(path: string, signal?: AbortSignal): Promise<unknown> {
  return fetchTmdbJsonCached(path, signal);
}

// ── SQLite cache helpers ──────────────────────────────────────────────────────

type CacheValue = {
  cachedAt: number;
  items: readonly SearchResult[];
  /**
   * Process that wrote the row, paired with `generation`. Absent on rows
   * written before this field existed. Not a freshness clock by itself.
   */
  writer?: string;
  generation: number;
};

// ── TMDB result → SearchResult ────────────────────────────────────────────────

function toSearchResult(
  item: Record<string, unknown>,
  fallbackMediaType?: "movie" | "tv",
): SearchResult | null {
  const id = String(item["id"] ?? "");
  const mediaType = String(item["media_type"] ?? fallbackMediaType ?? "");
  const title = String(item["title"] ?? item["name"] ?? "");
  const year = String(
    (item["release_date"] ?? item["first_air_date"] ?? "").toString().slice(0, 4),
  );
  if (!id || !title) return null;
  if (mediaType !== "movie" && mediaType !== "tv") return null;
  const type: ContentType = mediaType === "movie" ? "movie" : "series";
  return {
    id,
    type,
    title,
    year,
    overview: String(item["overview"] ?? ""),
    posterPath: item["poster_path"] ? String(item["poster_path"]) : null,
    rating: typeof item["vote_average"] === "number" ? item["vote_average"] : null,
    ...(classifyRecordAnime(item) ? { isAnime: true } : null),
  };
}

// ── Implementation ────────────────────────────────────────────────────────────

export class RecommendationServiceImpl implements RecommendationService {
  /**
   * Bumped by refresh. A fetch captures it and may commit only while it still
   * matches. The number is process-local: it is stored only next to
   * {@link instanceId}, and a reader ignores both until this instance has
   * refreshed.
   */
  private readonly writes = createCacheGenerationGate();
  /** Distinguishes this process's refresh from a row another process wrote. */
  private readonly instanceId = crypto.randomUUID();
  /** Set on the first refresh. Before that, freshness is the TTL alone. */
  private refreshed = false;

  constructor(private readonly cacheRepository: RecommendationCacheRepository) {}

  /**
   * A refresh forces live requests without deleting anything. Deleting the
   * table (what this used to do, on every Discover open) also deleted the
   * last-known-good rows — trending lists included — at exactly the moment an
   * outage would need them.
   */
  async clearCache(): Promise<void> {
    this.refreshed = true;
    this.writes.invalidate();
    clearTmdbSessionCache();
  }

  private readCacheEntry(key: string, ttlMs: number): CacheValue | null {
    const parsed = this.readAnyCacheEntry(key);
    if (!parsed || isCacheExpired(parsed.cachedAt, ttlMs)) return null;
    // Until this process refreshes, a TTL-valid row is the current answer,
    // including rows written by an older build or another process. After a
    // refresh, only a row this process wrote at the current generation is fresh.
    if (
      this.refreshed &&
      (parsed.writer !== this.instanceId || !this.writes.isCurrent({ value: parsed.generation }))
    ) {
      return null;
    }
    // A fresh entry is a recent live TMDB answer, so it counts as primary.
    recordRecommendationsAnswer(false);
    return parsed;
  }

  private readAnyCacheEntry(key: string): CacheValue | null {
    const entry = this.cacheRepository.get(key);
    if (!entry) return null;
    try {
      const parsed: JsonValue = JSON.parse(entry.payloadJson);
      if (!isJsonObject(parsed) || !isJsonNumber(parsed.cachedAt)) return null;
      const items = parseCachedSearchResults(parsed.items);
      const generation = isJsonNumber(parsed.generation) ? parsed.generation : 0;
      const writer = isJsonString(parsed.writer) ? parsed.writer : undefined;
      return items ? { cachedAt: parsed.cachedAt, items, writer, generation } : null;
    } catch {
      return null;
    }
  }

  private commitCacheEntry(
    key: string,
    token: { readonly value: number },
    items: readonly SearchResult[],
    options: { readonly signal?: AbortSignal; readonly complete?: boolean },
  ): void {
    this.writes.commitIfFresh(token, options, () => {
      this.writeCacheEntry(key, {
        cachedAt: Date.now(),
        items,
        writer: this.instanceId,
        generation: token.value,
      });
    });
  }

  private writeCacheEntry(key: string, value: CacheValue): void {
    // Only live TMDB answers are written, so a write is a healthy answer.
    recordRecommendationsAnswer(false);
    const now = new Date();
    const expiresAt = new Date(now.getTime() + RECOMMENDATION_STALE_RETENTION_MS).toISOString();
    this.cacheRepository.set(key, JSON.stringify(value), expiresAt, now.toISOString());
  }

  /** The last good answer for `key`, marked stale, or an empty section. */
  private staleSection(
    key: string,
    reason: RecommendationSection["reason"],
  ): RecommendationSection {
    const stale = this.readAnyCacheEntry(key);
    if (!stale || stale.items.length === 0) return { label: "", reason, items: [] };
    recordRecommendationsAnswer(true);
    return { label: "", reason, items: stale.items, staleSince: stale.cachedAt };
  }

  async getForTitle(
    tmdbId: string,
    type: ContentType,
    signal?: AbortSignal,
  ): Promise<RecommendationSection> {
    const key = buildRecommendCacheKey(tmdbId, type);
    const entry = this.readCacheEntry(key, TTL_SIMILAR);
    if (entry) {
      return { label: "", reason: "similar", items: entry.items };
    }
    const token = this.writes.capture();
    const segment = type === "movie" ? "movie" : "tv";
    const data = await fetchRecommendationData(`/${segment}/${tmdbId}/recommendations`, signal);
    // A 200 without a `results` array is a broken answer, not an empty one.
    if (!data || !Array.isArray(data.results)) return this.staleSection(key, "similar");
    const items = (data?.results ?? [])
      .map((r) => toSearchResult(r, segment === "movie" ? "movie" : "tv"))
      .filter((r): r is SearchResult => r !== null)
      .slice(0, 10);
    this.commitCacheEntry(key, token, items, { signal, complete: true });
    return { label: "", reason: "similar", items };
  }

  async getTrending(signal?: AbortSignal): Promise<RecommendationSection> {
    const key = buildRecommendCacheKey("trending", "trending");
    const entry = this.readCacheEntry(key, TTL_TRENDING);
    if (entry) {
      return { label: "", reason: "trending", items: entry.items };
    }
    const token = this.writes.capture();
    const data = await fetchRecommendationData("/trending/all/week", signal);
    if (!data || !Array.isArray(data.results)) return this.staleSection(key, "trending");
    const items = (data?.results ?? [])
      .map((r) => toSearchResult(r))
      .filter((r): r is SearchResult => r !== null)
      .slice(0, 10);
    this.commitCacheEntry(key, token, items, { signal, complete: true });
    return { label: "", reason: "trending", items };
  }

  async getPersonalizedByHistory(
    historyEntries: readonly RecommendationHistorySeed[],
    signal?: AbortSignal,
  ): Promise<RecommendationSection> {
    if (historyEntries.length === 0) {
      return { label: "", reason: "genre-affinity", items: [] };
    }

    const sorted = [...dedupeHistory(historyEntries)].sort(
      (a: RecommendationHistorySeed, b: RecommendationHistorySeed) =>
        Date.parse(b.watchedAt) - Date.parse(a.watchedAt),
    );
    const withTmdbIds = sorted.filter((entry) => hasResolvableTmdbId(entry));
    const withoutTmdbIds = sorted.filter((entry) => !hasResolvableTmdbId(entry));
    const recentUnique = [...withTmdbIds, ...withoutTmdbIds].slice(0, PERSONALIZED_HISTORY_LIMIT);
    if (recentUnique.length === 0) {
      return { label: "", reason: "genre-affinity", items: [] };
    }

    const profileKey = buildRecommendCacheKey(
      recentUnique.map((entry) => `${entry.type}:${entry.titleId ?? entry.title}`).join("|"),
      "genre-affinity",
    );
    const cached = this.readCacheEntry(profileKey, TTL_SIMILAR);
    if (cached) {
      return { label: "", reason: "genre-affinity", items: cached.items };
    }
    const token = this.writes.capture();

    const watchedTitles = new Set(
      recentUnique.map((entry: RecommendationHistorySeed) => normalizeTitle(entry.title)),
    );
    const genreWeights = new Map<number, number>();
    const now = Date.now();
    const halfLifeMs = 30 * 24 * 60 * 60 * 1000;

    const seenTitleIds = new Set<string>();
    let stagesComplete = true;
    const genreProfiles = await Promise.all(
      (recentUnique as readonly RecommendationHistorySeed[]).map(async (entry) => {
        const resolved = await resolveHistoryTitle(entry, signal).catch(() => {
          stagesComplete = false;
          return null;
        });
        if (!resolved) return null;
        const dedupeKey = `${resolved.mediaType}:${resolved.id}`;
        if (seenTitleIds.has(dedupeKey)) return null;
        seenTitleIds.add(dedupeKey);
        const genres = await fetchTmdbGenres(resolved.id, resolved.mediaType, signal).catch(() => {
          stagesComplete = false;
          return null;
        });
        if (!genres) return null;
        return { entry, genres };
      }),
    );
    for (const profile of genreProfiles) {
      if (!profile) continue;
      const watchedAtMs = Date.parse(profile.entry.watchedAt);
      const ageMs = Number.isNaN(watchedAtMs) ? 0 : Math.max(0, now - watchedAtMs);
      const weight = 2 ** -(ageMs / halfLifeMs);
      for (const genreId of profile.genres) {
        genreWeights.set(genreId, (genreWeights.get(genreId) ?? 0) + weight);
      }
    }

    const topGenres = [...genreWeights.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 3)
      .map(([genreId]) => genreId);
    if (topGenres.length === 0) return this.staleSection(profileKey, "genre-affinity");

    const [movieCandidates, tvCandidates] = await Promise.all([
      discoverByGenres(topGenres, "movie", signal),
      discoverByGenres(topGenres, "tv", signal),
    ]);
    // null = that request failed; [] = a valid answer with no matches. Only a
    // total failure falls back; writing [] there would overwrite the last
    // good answer with nothing.
    if (movieCandidates === null && tvCandidates === null) {
      return this.staleSection(profileKey, "genre-affinity");
    }

    const scored = [...(movieCandidates ?? []), ...(tvCandidates ?? [])]
      .filter((candidate) => !watchedTitles.has(normalizeTitle(candidate.item.title)))
      .map((candidate) => ({
        item: candidate.item,
        score: candidate.genreIds.reduce(
          (sum, genreId) => sum + (genreWeights.get(genreId) ?? 0),
          0,
        ),
      }))
      .sort((a, b) => b.score - a.score);

    const best = scored
      .filter((entry) => entry.score > 0)
      .slice(0, 10)
      .map((entry) => entry.item);
    const items = best.length > 0 ? best : scored.slice(0, 10).map((entry) => entry.item);
    this.commitCacheEntry(profileKey, token, items, {
      signal,
      complete: stagesComplete && movieCandidates !== null && tvCandidates !== null,
    });
    return { label: "", reason: "genre-affinity", items };
  }

  async getGenreAffinity(
    topGenreIds: number[],
    signal?: AbortSignal,
  ): Promise<RecommendationSection> {
    if (topGenreIds.length === 0) return { label: "", reason: "genre-affinity", items: [] };
    const key = buildRecommendCacheKey(topGenreIds.join("-"), "genre-affinity");
    const entry = this.readCacheEntry(key, TTL_SIMILAR);
    if (entry) {
      return { label: "", reason: "genre-affinity", items: entry.items };
    }
    const token = this.writes.capture();
    const genres = topGenreIds.slice(0, 3).join(",");
    const [tvData, movieData] = await Promise.all([
      tmdbFetch(
        `/discover/tv?with_genres=${genres}&sort_by=vote_average.desc&vote_count.gte=200`,
        signal,
      ).catch(() => null) as Promise<{ results?: Record<string, unknown>[] } | null>,
      tmdbFetch(
        `/discover/movie?with_genres=${genres}&sort_by=vote_average.desc&vote_count.gte=200`,
        signal,
      ).catch(() => null) as Promise<{ results?: Record<string, unknown>[] } | null>,
    ]);
    const tvOk = tvData !== null && Array.isArray(tvData.results);
    const movieOk = movieData !== null && Array.isArray(movieData.results);
    if (!tvOk && !movieOk) return this.staleSection(key, "genre-affinity");

    const seen = new Set<string>();
    // Only a validated half is merged; spreading a malformed `results` would throw.
    const tvResults = tvOk && tvData?.results ? tvData.results : [];
    const movieResults = movieOk && movieData?.results ? movieData.results : [];
    const items = [...tvResults, ...movieResults]
      .map((r) => toSearchResult(r, r["title"] ? "movie" : "tv"))
      .filter((r): r is SearchResult => r !== null)
      .filter((item) => {
        const dedupeKey = `${item.type}:${item.id}`;
        if (seen.has(dedupeKey)) return false;
        seen.add(dedupeKey);
        return true;
      })
      .slice(0, 10);
    this.commitCacheEntry(key, token, items, { signal, complete: tvOk && movieOk });
    return { label: "", reason: "genre-affinity", items };
  }
}

async function fetchRecommendationData(
  path: string,
  signal?: AbortSignal,
): Promise<{ results?: Record<string, unknown>[] } | null> {
  return (await tmdbFetch(path, signal).catch(() => null)) as {
    results?: Record<string, unknown>[];
  } | null;
}

function dedupeHistory(
  entries: readonly RecommendationHistorySeed[],
): readonly RecommendationHistorySeed[] {
  const seen = new Set<string>();
  const out: RecommendationHistorySeed[] = [];
  for (const entry of entries) {
    const key = `${entry.type}:${normalizeTitle(entry.title)}`;
    if (normalizeTitle(entry.title).length > 0 && !seen.has(key)) {
      seen.add(key);
      out.push(entry);
    }
  }
  return out;
}

function normalizeTitle(title: string): string {
  return title
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ");
}

function hasResolvableTmdbId(entry: RecommendationHistorySeed): boolean {
  const titleId = entry.titleId?.trim() ?? "";
  return /^\d+$/.test(titleId) || /^tmdb:\d+$/.test(titleId);
}

async function resolveHistoryTitle(
  entry: RecommendationHistorySeed,
  signal?: AbortSignal,
): Promise<{ id: string; mediaType: "movie" | "tv" } | null> {
  const mediaType = entry.type === "movie" ? "movie" : "tv";
  const titleId = entry.titleId?.trim() ?? "";
  if (/^\d+$/.test(titleId)) {
    return { id: titleId, mediaType };
  }
  const tmdbPrefixed = /^tmdb:(\d+)$/.exec(titleId);
  if (tmdbPrefixed?.[1]) {
    return { id: tmdbPrefixed[1], mediaType };
  }
  return resolveTmdbTitleByName(entry.title, mediaType, signal);
}

async function resolveTmdbTitleByName(
  title: string,
  mediaType: "movie" | "tv",
  signal?: AbortSignal,
): Promise<{ id: string; mediaType: "movie" | "tv" } | null> {
  if (title.length === 0) return null;
  const search = (await tmdbFetch(
    `/search/${mediaType}?query=${encodeURIComponent(title)}&include_adult=false&page=1`,
    signal,
  )) as { results?: Record<string, unknown>[] };
  const match = (search.results ?? []).find((item) => String(item["id"] ?? "") !== "");
  if (!match) return null;
  return { id: String(match["id"]), mediaType };
}

async function fetchTmdbGenres(
  id: string,
  mediaType: "movie" | "tv",
  signal?: AbortSignal,
): Promise<readonly number[]> {
  const details = (await tmdbFetch(`/${mediaType}/${id}`, signal)) as {
    genres?: Array<{ id?: number }>;
  };
  return (details.genres ?? [])
    .map((genre) => genre.id)
    .filter((genreId): genreId is number => typeof genreId === "number");
}

async function discoverByGenres(
  genreIds: readonly number[],
  mediaType: "movie" | "tv",
  signal?: AbortSignal,
): Promise<readonly { item: SearchResult; genreIds: readonly number[] }[] | null> {
  const genres = genreIds.join(",");
  const data = (await tmdbFetch(
    `/discover/${mediaType}?with_genres=${genres}&sort_by=vote_average.desc&vote_count.gte=200&page=1`,
    signal,
  ).catch(() => null)) as {
    results?: Record<string, unknown>[];
  } | null;
  if (!data || !Array.isArray(data.results)) return null;
  const candidates = data.results
    .map((result) => {
      const item = toSearchResult(result, mediaType);
      if (!item) return null;
      const resultGenreIds = Array.isArray(result["genre_ids"])
        ? result["genre_ids"].filter((value): value is number => typeof value === "number")
        : [];
      return { item, genreIds: resultGenreIds };
    })
    .filter(
      (candidate): candidate is { item: SearchResult; genreIds: number[] } => candidate !== null,
    );
  return candidates;
}

function recordRecommendationsAnswer(fromSaved: boolean): void {
  if (fromSaved) {
    recordFallbackCatalogAnswer(
      {
        capability: "recommendations",
        lane: "movie-series",
        sourceId: "saved",
        sourceName: "saved list",
      },
      "TMDB unreachable",
    );
    return;
  }
  recordPrimaryCatalogAnswer({
    capability: "recommendations",
    lane: "movie-series",
    sourceId: "tmdb",
    sourceName: "TMDB",
  });
}
