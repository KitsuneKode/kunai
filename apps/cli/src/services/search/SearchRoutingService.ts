import { providerMetadataMatchesLane, shellModeToProviderLane } from "@/domain/provider-lane";
import { filterWordsFor } from "@/domain/search/filter-catalog";
import {
  normalizeSearchIntent,
  normalizeFilterState,
  type FilterStateKey,
  type SearchIntent,
  type SearchIntentFilters,
} from "@/domain/search/SearchIntent";
import type { ProviderLane, SearchResult, ShellMode } from "@/domain/types";
import { buildTmdbDiscoverPlan, compareTmdbResults, tmdbGenrePlan } from "@/search";
import {
  recordFallbackCatalogAnswer,
  recordPrimaryCatalogAnswer,
  type CatalogAnswerSource,
} from "@/services/catalog/catalog-source-ledger";
import { searchWikidataTmdbTitles } from "@/services/catalog/wikidata-search";
import type { ProviderRegistry } from "@/services/providers/ProviderRegistry";
import { applyDeArrowTitles } from "@/services/youtube/dearrow";

import { enrichAnimeSearchResultsWithAniList } from "./anime-metadata";
import { askInTurn } from "./ask-in-turn";
import { aniListGenres } from "./definitions/anilist";
import type { NarrowMatches, SearchPagePolicy } from "./search-pages";
import type { SearchRegistry } from "./SearchRegistry";

export type SearchRoutingContext = {
  mode: ShellMode;
  providerId: string;
  animeLanguageProfile: import("@/services/persistence/ConfigService").MediaLanguageProfile;
  youtubeLanguageProfile?: import("@/services/persistence/ConfigService").MediaLanguageProfile;
  youtubeDearrow?: boolean;
  signal?: AbortSignal;
  searchRegistry: Pick<SearchRegistry, "getDefault" | "getForProvider">;
  providerRegistry: ProviderRegistry;
  enrichAnimeMetadata?: boolean;
  filterLibrary?: NarrowMatches;
  /** 1-indexed catalog page when loading more results as the user scrolls. */
  page?: number;
  mixed?: boolean;
  /** Test seam for the TMDB-outage search fallback. */
  searchWikidata?: typeof searchWikidataTmdbTitles;
};

/**
 * Why an advanced search could not use a declared compatible catalog. Advanced
 * search must never silently fall through to the default TMDB catalog, because
 * that changes the catalog identity of the returned titles without saying so.
 */
export type SearchRoutingDiagnosis =
  | {
      /** The lane's catalog failed and an independent source with the same ids answered. */
      readonly code: "catalog-fallback";
      /** The catalog that failed. */
      readonly sourceId: string;
    }
  | {
      readonly code: "provider-native-fallback";
      readonly providerId: string;
      readonly attemptedDefaultFallback: false;
    }
  | {
      readonly code: "compatible-catalog-unavailable";
      readonly providerId: string;
      readonly attemptedDefaultFallback: false;
    };

/**
 * A provider search that threw while the lane kept working. Surfaced so the
 * empty-result copy can say "the provider is down", not just "no results" —
 * an outage and a typo used to render identically (#464).
 */
export type ProviderSearchFailure = {
  readonly providerId: string;
  readonly message: string;
};

export type SearchRoutingResult = {
  readonly results: SearchResult[];
  readonly resolvedLane: ProviderLane;
  readonly sourceId: string;
  readonly sourceName: string;
  readonly strategy: "provider-native" | "registry" | "unsupported";
  readonly evidence: SearchFilterEvidence;
  readonly nextPage?: number;
  readonly mixed?: boolean;
  readonly warnings?: readonly string[];
  readonly diagnosis?: SearchRoutingDiagnosis;
  readonly providerSearchFailures?: readonly ProviderSearchFailure[];
};

export type SearchFilterEvidence = {
  upstream: FilterStateKey[];
  local: FilterStateKey[];
  unsupported: FilterStateKey[];
};

export async function searchTitles(
  input: string | SearchIntent,
  context: SearchRoutingContext,
): Promise<SearchRoutingResult> {
  const intent = typeof input === "string" ? normalizeSearchInput(input, context.mode) : input;
  const query = intent.query;
  const routing = resolveSearchRouting(intent, context);
  const resolvedLane = shellModeToProviderLane(routing.mode);
  const provider = context.providerRegistry.get(routing.providerId);
  const advanced = hasAdvancedSearchFilters(intent);
  let nextPage: number | undefined;
  let mixed = context.mixed === true;
  const pagePolicy: SearchPagePolicy | undefined =
    context.page !== undefined
      ? {
          startPage: context.page,
          mixed,
          onMixed: () => {
            mixed = true;
          },
          onNextPage: (page) => {
            nextPage = page;
          },
        }
      : undefined;

  if (provider && routing.mode === "youtube" && provider.search) {
    const youtubeProfile = context.youtubeLanguageProfile ?? {
      audio: "original",
      subtitle: "en",
      quality: "1080p",
    };
    const evidence = classifySearchEvidence(intent, "youtube", context.mode);
    const filteredResults = applyLocalSearchFilters(
      query.trim()
        ? ((
            await provider.search(
              query,
              {
                audioPreference: youtubeProfile.audio,
                subtitlePreference: youtubeProfile.subtitle,
                ...(isResultKind(intent.filters.type) ? { resultKind: intent.filters.type } : {}),
              },
              context.signal,
            )
          )?.map(normalizeProviderSearchResult) ?? [])
        : [],
      intent,
      evidence,
    );
    const results = context.youtubeDearrow
      ? await applyDeArrowTitles(filteredResults, { signal: context.signal })
      : filteredResults;

    return {
      results: withResolvedSearchLane(results, resolvedLane),
      resolvedLane,
      sourceId: provider.metadata.id,
      sourceName: provider.metadata.name,
      strategy: "provider-native",
      evidence,
    };
  }

  if (advanced) {
    const compatibleSearch = context.searchRegistry.getForProvider(
      routing.providerId,
      provider?.metadata.catalogIdentity,
    );
    if (compatibleSearch) {
      const evidence = classifySearchEvidence(intent, compatibleSearch.metadata.id, context.mode);
      const local = (rows: SearchResult[]) => applyLocalSearchFilters(rows, intent, evidence);
      const warnings: string[] = [];
      const narrow: NarrowMatches | undefined =
        evidence.local.length || context.filterLibrary
          ? async (rows) => {
              const matches = local(rows);
              return context.filterLibrary
                ? context.filterLibrary(withResolvedSearchLane(matches, resolvedLane))
                : matches;
            }
          : undefined;
      const candidates = await compatibleSearch.search(query, context.signal, intent, {
        ...pagePolicy,
        narrow,
        warn: (message) => warnings.push(message),
      });
      context.signal?.throwIfAborted();
      const results = local(candidates);
      recordSearchAnswer(
        resolvedLane,
        compatibleSearch.metadata.id,
        compatibleSearch.metadata.name,
        false,
      );
      const base: SearchRoutingResult = {
        results: withResolvedSearchLane(results, resolvedLane),
        resolvedLane,
        sourceId: compatibleSearch.metadata.id,
        sourceName: compatibleSearch.metadata.name,
        strategy: "registry",
        evidence,
      };
      const paged = nextPage === undefined ? base : { ...base, nextPage, ...(mixed && { mixed }) };
      return warnings.length ? { ...paged, warnings } : paged;
    }

    // No declared compatible catalog. A provider-native search keeps the
    // provider's own catalog identity, so it is safe; the default TMDB catalog
    // is not, and is never consulted here.
    if (provider?.search && query.trim().length > 0) {
      const evidence = classifySearchEvidence(intent, provider.metadata.id, context.mode);
      const results =
        (await provider.search(
          query,
          {
            audioPreference: context.animeLanguageProfile.audio,
            subtitlePreference: context.animeLanguageProfile.subtitle,
          },
          context.signal,
        )) ?? [];
      // The provider's own search is the designed route for a filtered query
      // with no compatible catalog, not an outage stand-in.
      recordSearchAnswer(resolvedLane, provider.metadata.id, provider.metadata.name, false);
      return {
        results: withResolvedSearchLane(
          applyLocalSearchFilters(results.map(normalizeProviderSearchResult), intent, evidence),
          resolvedLane,
        ),
        resolvedLane,
        sourceId: provider.metadata.id,
        sourceName: provider.metadata.name,
        strategy: "provider-native",
        evidence,
        diagnosis: {
          code: "provider-native-fallback",
          providerId: routing.providerId,
          attemptedDefaultFallback: false,
        },
      };
    }

    // The ambient session mode is not a filter that failed to apply, so it is
    // only reported when the search deliberately crossed modes — matching how
    // classifySearchEvidence() treats the mode key on every other path.
    const unsupported = requestedKeys(intent, context.mode);
    return {
      results: [],
      resolvedLane,
      sourceId: routing.providerId,
      sourceName: provider?.metadata.name ?? routing.providerId,
      strategy: "unsupported",
      evidence: { upstream: [], local: [], unsupported },
      diagnosis: {
        code: "compatible-catalog-unavailable",
        providerId: routing.providerId,
        attemptedDefaultFallback: false,
      },
    };
  }

  const providerSearchFailures: ProviderSearchFailure[] = [];

  if (routing.mode === "anime" && (context.page ?? 1) === 1) {
    /* The configured provider leads; the rest of the lane follows in priority
     * order. One provider's outage must not read as "no results" or hide the
     * search three working providers could have answered (#464). */
    const laneCandidates = [
      ...(provider ? [provider] : []),
      ...context.providerRegistry
        .getAll()
        .filter(
          (candidate) =>
            candidate.metadata.providerLane === "anime" &&
            candidate.metadata.id !== provider?.metadata.id,
        ),
    ];

    const { won, failures } = await askInTurn(
      laneCandidates.filter((candidate) => candidate.search),
      async (candidate, signal) =>
        candidate.search?.(
          query,
          {
            audioPreference: context.animeLanguageProfile.audio,
            subtitlePreference: context.animeLanguageProfile.subtitle,
          },
          signal,
        ),
      { signal: context.signal },
    );
    for (const { candidate, error } of failures)
      providerSearchFailures.push({
        providerId: candidate.metadata.id,
        message: error instanceof Error ? error.message : String(error),
      });

    // An honest empty answer is a catalog verdict, not an outage — hand the
    // query to the registry catalog exactly as before.
    if (won && won.results.length > 0) {
      const { candidate, results } = won;
      const normalized = results.map(normalizeProviderSearchResult);

      // Skip AniList enrichment when provider already supplied rich metadata.
      const hasNativeMetadata = normalized.some(
        (r) => r.posterPath && r.metadataSource === "AniList",
      );
      const hasCachedAliases = normalized.some((r) => (r.titleAliases?.length ?? 0) > 0);
      const enriched =
        context.enrichAnimeMetadata === false || hasNativeMetadata || hasCachedAliases
          ? normalized
          : await enrichAnimeSearchResultsWithAniList(query, normalized, context.signal);

      // Apply the same local-filter pipeline every other provider path uses so
      // the returned evidence can never claim a filter that was not applied.
      const evidence = classifySearchEvidence(intent, candidate.metadata.id, context.mode);
      recordSearchAnswer(
        resolvedLane,
        candidate.metadata.id,
        candidate.metadata.name,
        providerSearchFailures.length > 0,
      );
      return {
        results: withResolvedSearchLane(
          applyLocalSearchFilters(enriched, intent, evidence),
          resolvedLane,
        ),
        resolvedLane,
        sourceId: candidate.metadata.id,
        sourceName: candidate.metadata.name,
        strategy: "provider-native",
        evidence,
        providerSearchFailures:
          providerSearchFailures.length > 0 ? providerSearchFailures : undefined,
      };
    }
  }

  const searchService =
    context.searchRegistry.getForProvider(routing.providerId, provider?.metadata.catalogIdentity) ??
    context.searchRegistry.getDefault();

  const evidence = classifySearchEvidence(intent, searchService.metadata.id, context.mode);
  let upstream: SearchResult[];
  try {
    upstream = [...(await searchService.search(query, context.signal, intent, pagePolicy))];
  } catch (error) {
    // An anime provider without its own search (Miruro) reaches the catalog
    // only through this registry service, so an AniList outage — it answers
    // 403 "temporarily disabled" outright — left that lane with no search at
    // all. A sibling anime provider that does carry native search (AniDB,
    // AllManga) can still answer, and a degraded result set beats a dead
    // search box. Cancellation is the caller leaving, not an outage.
    if (context.signal?.aborted === true) throw error;
    if (routing.mode !== "anime") {
      const fallback = await searchTmdbTitlesViaWikidata(query, intent, searchService, context);
      if (!fallback) throw error;
      recordSearchAnswer(resolvedLane, fallback.sourceId, fallback.sourceName, true);
      return {
        results: withResolvedSearchLane(
          applyLocalSearchFilters(fallback.results, intent, evidence),
          resolvedLane,
        ),
        resolvedLane,
        sourceId: fallback.sourceId,
        sourceName: fallback.sourceName,
        strategy: "registry",
        evidence,
        diagnosis: { code: "catalog-fallback", sourceId: searchService.metadata.id },
      };
    }
    const borrowed = await searchAnimeViaSiblingProvider(query, routing.providerId, context);
    if (!borrowed) throw error;
    recordSearchAnswer(resolvedLane, borrowed.providerId, borrowed.providerName, true);
    return {
      results: withResolvedSearchLane(
        applyLocalSearchFilters(borrowed.results, intent, evidence),
        resolvedLane,
      ),
      resolvedLane,
      sourceId: borrowed.providerId,
      sourceName: borrowed.providerName,
      strategy: "provider-native",
      evidence,
      diagnosis: {
        code: "provider-native-fallback",
        providerId: borrowed.providerId,
        // Stayed inside the anime lane; the default catalog was never used.
        attemptedDefaultFallback: false,
      },
    };
  }

  const results = applyLocalSearchFilters(upstream, intent, evidence);
  recordSearchAnswer(resolvedLane, searchService.metadata.id, searchService.metadata.name, false);

  const base: SearchRoutingResult = {
    results: withResolvedSearchLane(results, resolvedLane),
    resolvedLane,
    sourceId: searchService.metadata.id,
    sourceName: searchService.metadata.name,
    strategy: "registry",
    evidence,
    providerSearchFailures: providerSearchFailures.length > 0 ? providerSearchFailures : undefined,
  };
  return nextPage !== undefined ? { ...base, nextPage } : base;
}

/**
 * Text search for the TMDB catalog when every TMDB host, including direct
 * TMDB, has failed. A mirror 401/403 or HTML 4xx is a host failure inside the
 * TMDB client and never reaches here. Wikidata
 * records TMDB's own ids, so a picked result is the same title a TMDB search
 * would have returned. Discover-style searches (filters, no text) cannot be
 * answered from Wikidata and keep the original failure.
 */
async function searchTmdbTitlesViaWikidata(
  query: string,
  intent: SearchIntent,
  searchService: { readonly servesCatalog?: string },
  context: SearchRoutingContext,
): Promise<{
  readonly results: SearchResult[];
  readonly sourceId: string;
  readonly sourceName: string;
} | null> {
  if (searchService.servesCatalog !== "tmdb" || query.trim().length === 0) return null;
  if (hasAdvancedSearchFilters(intent)) return null;
  try {
    const results = await (context.searchWikidata ?? searchWikidataTmdbTitles)(query, {
      signal: context.signal,
    });
    return { results, sourceId: "wikidata", sourceName: "Wikidata (TMDB unreachable)" };
  } catch (error) {
    if (context.signal?.aborted) throw error;
    return null;
  }
}

function recordSearchAnswer(
  lane: ProviderLane,
  sourceId: string,
  sourceName: string,
  fallback: boolean,
): void {
  if (lane === "youtube") return;
  const source = {
    capability: "search",
    lane: lane === "anime" ? "anime" : "movie-series",
    sourceId,
    sourceName,
  } satisfies CatalogAnswerSource;
  if (!fallback) {
    recordPrimaryCatalogAnswer(source);
    return;
  }
  // Anime: an earlier provider in the lane failed. Series: every TMDB route failed.
  recordFallbackCatalogAnswer(
    source,
    lane === "anime" ? "another anime source failed" : "TMDB unreachable",
  );
}

/**
 * Borrow native search from another anime provider when the lane's own catalog
 * route is unavailable. Registry order is priority order, so the first provider
 * that both advertises search and answers wins.
 */
async function searchAnimeViaSiblingProvider(
  query: string,
  excludeProviderId: string,
  context: SearchRoutingContext,
): Promise<{
  readonly results: SearchResult[];
  readonly providerId: string;
  readonly providerName: string;
} | null> {
  const siblings = context.providerRegistry
    .getAll()
    .filter(
      (candidate) =>
        candidate.metadata.id !== excludeProviderId &&
        candidate.metadata.isAnimeProvider === true &&
        typeof candidate.search === "function",
    );

  for (const sibling of siblings) {
    if (context.signal?.aborted === true) return null;
    try {
      const results = await sibling.search?.(
        query,
        {
          audioPreference: context.animeLanguageProfile.audio,
          subtitlePreference: context.animeLanguageProfile.subtitle,
        },
        context.signal,
      );
      const normalized = (results ?? []).map(normalizeProviderSearchResult);
      if (normalized.length > 0) {
        return {
          results: normalized,
          providerId: sibling.metadata.id,
          providerName: sibling.metadata.name,
        };
      }
    } catch {
      // Try the next sibling; the original failure is rethrown if none answer.
    }
  }
  return null;
}

function withResolvedSearchLane(
  results: readonly SearchResult[],
  resolvedLane: ProviderLane,
): SearchResult[] {
  return results.map((result) => ({ ...result, resolvedLane }));
}

function resolveSearchRouting(
  intent: SearchIntent,
  context: SearchRoutingContext,
): { readonly mode: ShellMode; readonly providerId: string } {
  if (intent.mode === "anime" && context.mode !== "anime") {
    return {
      mode: "anime",
      providerId: context.providerRegistry.getDefault(true).metadata.id,
    };
  }

  if (intent.mode === "youtube" && context.mode !== "youtube") {
    return {
      mode: "youtube",
      providerId: context.providerRegistry.getDefaultForMode("youtube").metadata.id,
    };
  }

  if ((intent.mode === "series" || intent.mode === "movie") && context.mode !== "series") {
    return {
      mode: "series",
      providerId: context.providerRegistry.getDefault(false).metadata.id,
    };
  }

  return coerceProviderToLane({ mode: context.mode, providerId: context.providerId }, context);
}

function coerceProviderToLane(
  routing: { readonly mode: ShellMode; readonly providerId: string },
  context: SearchRoutingContext,
): { readonly mode: ShellMode; readonly providerId: string } {
  const lane = shellModeToProviderLane(routing.mode);
  const provider = context.providerRegistry.get(routing.providerId);
  if (provider && providerMetadataMatchesLane(provider.metadata, lane)) {
    return routing;
  }
  return {
    mode: routing.mode,
    providerId: context.providerRegistry.getDefaultForMode(routing.mode).metadata.id,
  };
}

function normalizeSearchInput(query: string, mode: ShellMode): SearchIntent {
  return normalizeSearchIntent({
    query,
    mode,
    filters: {},
    sort: "relevance",
  });
}

function hasAdvancedSearchFilters(intent: SearchIntent): boolean {
  return (
    !intent.query.trim() || intent.mode === "movie" || requestedKeys(intent, intent.mode).length > 0
  );
}

function requestedKeys(intent: SearchIntent, sessionMode: SearchIntent["mode"]): FilterStateKey[] {
  const state = normalizeFilterState({
    ...intent.filters,
    sort: intent.sort,
    mode: intent.mode === sessionMode ? undefined : intent.mode,
  });
  return [...new Set(filterWordsFor(state).map((word) => word.key))];
}

function classifySearchEvidence(
  intent: SearchIntent,
  sourceId: string,
  sessionMode: ShellMode,
): SearchFilterEvidence {
  const keys = requestedKeys(intent, sessionMode);
  const upstream = new Set<FilterStateKey>(["mode"]);
  const local = new Set<FilterStateKey>();
  const unsupported = new Set<FilterStateKey>();
  const { filters, sort } = intent;
  const screenType = filters.type === "movie" || filters.type === "series";
  const sortable = sort === "popular" || sort === "rating" || sort === "recent";
  if (sourceId === "tmdb" && !intent.query.trim()) {
    const plan = buildTmdbDiscoverPlan(intent);
    for (const key of plan.evidence.upstream) upstream.add(key);
    for (const key of plan.evidence.unsupported) unsupported.add(key);
  } else if (sourceId === "anilist") {
    const genres = aniListGenres(intent);
    if (genres.genres.length || genres.withoutGenres.length) upstream.add("genres");
    if (genres.unsupported) unsupported.add("genres");
    if (screenType) upstream.add("type");
    upstream.add("status").add("year").add("minRating");
    if (sortable) upstream.add("sort");
  } else if (sourceId === "youtube") {
    if (intent.query.trim() && isResultKind(filters.type)) local.add("type");
  } else {
    if (screenType) local.add("type");
    local.add("year").add("minRating");
    if (sourceId === "tmdb") {
      local.add("origin");
      const genres = tmdbGenrePlan(intent);
      if (genres.applied || !genres.rules.length) local.add("genres");
      if (genres.unsupported) unsupported.add("genres");
      if (sortable) local.add("sort");
      if (intent.mode === "movie" && !screenType) local.add("mode");
    }
  }
  return {
    upstream: keys.filter((key) => upstream.has(key) && !local.has(key)),
    local: keys.filter((key) => local.has(key)),
    unsupported: keys.filter(
      (key) => unsupported.has(key) || (!upstream.has(key) && !local.has(key)),
    ),
  };
}

function applyLocalSearchFilters(
  results: SearchResult[],
  intent: SearchIntent,
  evidence: SearchFilterEvidence,
): SearchResult[] {
  if (!evidence.local.length) return results;
  const { filters, sort } = intent;
  const local = new Set(evidence.local);
  const rules = local.has("genres") ? tmdbGenrePlan(intent).rules : undefined;
  const today = new Date().toISOString().slice(0, 10);
  const filtered = results.filter((result) => {
    if (local.has("mode") && intent.mode === "movie" && result.type !== "movie") return false;
    if (
      local.has("type") &&
      (isResultKind(filters.type) ? result.resultKind : result.type) !== filters.type
    )
      return false;
    if (local.has("minRating") && (result.rating ?? -1) < (filters.minRating ?? 0)) return false;
    if (local.has("year") && !matchesYear(result.year, filters.year)) return false;
    if (local.has("origin") && result.originalLanguage !== filters.origin) return false;
    if (rules) {
      const rule = rules.find(({ type }) => type === result.type);
      const ids = result.tmdbGenreIds;
      if (
        !rule ||
        !rule.include.every((id) => ids?.includes(id)) ||
        rule.exclude.some((id) => !ids || ids.includes(id))
      )
        return false;
    }
    if (local.has("sort") && sort === "recent") {
      const date = result.release?.airDate;
      if (!date || date > today) return false;
    }
    return true;
  });
  if (local.has("sort")) filtered.sort((a, b) => compareTmdbResults(a, b, sort));
  return filtered;
}

function isResultKind(
  type: SearchIntent["filters"]["type"],
): type is "video" | "short" | "playlist" | "channel" {
  return type === "video" || type === "short" || type === "playlist" || type === "channel";
}

function matchesYear(year: string, filter: SearchIntentFilters["year"]): boolean {
  const parsed = Number.parseInt(year, 10);
  if (!Number.isFinite(parsed) || !filter) return false;
  if (typeof filter === "number") return parsed === filter;
  if (typeof filter.from === "number" && parsed < filter.from) return false;
  if (typeof filter.to === "number" && parsed > filter.to) return false;
  return true;
}

function normalizeProviderSearchResult(result: SearchResult): SearchResult {
  const candidate = result as SearchResult & {
    epCount?: number;
    year?: string;
    overview?: string;
    posterPath?: string | null;
  };
  const { epCount: legacyEpisodeCount, ...normalized } = candidate;

  return {
    ...normalized,
    year: normalized.year ?? "",
    overview: normalized.overview ?? "",
    posterPath: normalized.posterPath ?? null,
    rating: normalized.rating ?? null,
    popularity: normalized.popularity ?? null,
    episodeCount: normalized.episodeCount ?? legacyEpisodeCount,
  };
}
