// TMDB Search Service Adapter
//
// Wraps the TMDB mirror-backed search helper into the SearchService interface.

import type { SearchResult, TitleInfo, SearchMetadata } from "@/domain/types";
import { discoverTmdbCatalog, searchTmdbCatalog } from "@/search";

import type { SearchPagePolicy } from "../search-pages";
import type { SearchService, SearchDeps } from "../SearchService";

export class TMDBSearchService implements SearchService {
  readonly metadata: SearchMetadata = {
    id: "tmdb",
    name: "TMDB catalog mirror",
    description: "TMDB-format catalog mirror — movies and series, no API key required",
  };

  readonly servesCatalog = "tmdb" as const;
  readonly compatibleProviders: string[] = [];

  constructor(private deps: SearchDeps) {}

  async search(
    query: string,
    signal?: AbortSignal,
    intent?: import("@/domain/search/SearchIntent").SearchIntent,
    policy?: SearchPagePolicy,
  ): Promise<SearchResult[]> {
    this.deps.logger.debug("TMDB search", { query });

    try {
      const results =
        intent || policy?.startPage !== undefined
          ? await discoverTmdbCatalog(
              intent ?? { query, mode: "series", filters: {}, sort: "relevance" },
              signal,
              policy,
            )
          : await searchTmdbCatalog(query, signal);
      this.deps.logger.info("TMDB search complete", { query, count: results.length });
      return results;
    } catch (e) {
      // Typing on, or leaving the page, cancels a search. That is not a failure.
      if (!signal?.aborted)
        this.deps.logger.error("TMDB search failed", { query, error: String(e) });
      throw e;
    }
  }

  async getTitleDetails(_id: string, _signal?: AbortSignal): Promise<TitleInfo | null> {
    // TMDB search results already contain full details
    // For now, return null - could be enhanced later
    return null;
  }
}

export function createTMDBSearchService(deps: SearchDeps): SearchService {
  return new TMDBSearchService(deps);
}
