import { formatRelativeAge } from "@/domain/relative-age";
import type { SearchResult, ShellMode } from "@/domain/types";
import {
  createCatalogDiscoveryService,
  type CatalogDiscoveryLoaders,
  type CatalogTrendingSection,
} from "@/services/catalog/CatalogDiscoveryService";

const discoveryService = createCatalogDiscoveryService();

export function clearDiscoveryListCache(): void {
  discoveryService.clearTrendingCache();
}

export async function loadDiscoveryList(
  mode: ShellMode,
  signal?: AbortSignal,
): Promise<SearchResult[]> {
  return discoveryService.loadTrending(mode, signal);
}

/** What a list of popular titles is, and how old when it is a saved copy. */
export function describeTrending(
  section: Pick<CatalogTrendingSection, "staleSince">,
  now: number = Date.now(),
  what = "",
): string {
  const name = what ? `Popular ${what} this week` : "Popular this week";
  const age = section.staleSince === undefined ? "" : formatRelativeAge(section.staleSince, now);
  return age ? `${name}, saved ${age}` : name;
}

/** Trending plus its source and, when every live source failed, its age. */
export async function loadDiscoverySection(
  mode: ShellMode,
  signal?: AbortSignal,
): Promise<CatalogTrendingSection> {
  return discoveryService.loadTrendingSection(mode, signal);
}

export async function loadSurpriseList(
  mode: ShellMode,
  signal?: AbortSignal,
  testLoaders?: {
    readonly random?: () => number;
    readonly anime?: CatalogDiscoveryLoaders["animeSurprise"];
    readonly tmdb?: CatalogDiscoveryLoaders["tmdbSurprise"];
  },
): Promise<SearchResult[]> {
  if (testLoaders) {
    const service = createCatalogDiscoveryService({
      anime: async () => [],
      tmdb: async () => [],
      animeSurprise: testLoaders.anime,
      tmdbSurprise: testLoaders.tmdb,
    });
    return service.loadSurprise(mode, signal, { random: testLoaders.random ?? Math.random });
  }
  return discoveryService.loadSurprise(mode, signal);
}
