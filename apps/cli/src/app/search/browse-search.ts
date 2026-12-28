import { alignSessionToShareTarget } from "@/app/bootstrap/apply-resolved-share-target";
import { resolveShareTarget } from "@/app/bootstrap/resolve-share-target";
import { primeShareBootstrapStartSeconds } from "@/app/bootstrap/share-bootstrap-start";
import type { Container } from "@/container";
import { shellModeToProviderLane } from "@/domain/provider-lane";
import { parsePastedLink, type PastedLink } from "@/domain/search/pasted-link";
import type { FilterStateKey, SearchIntent } from "@/domain/search/SearchIntent";
import type { EpisodeInfo, SearchResult, ShellMode, TitleInfo } from "@/domain/types";
import { lookupTmdbTitle, lookupTmdbTitleByImdb } from "@/search";
import { lookupAnime } from "@/services/catalog/anime-lookup";
import { observeOnline } from "@/services/network/network-observation";
import type { searchTitles } from "@/services/search/SearchRoutingService";
import { lookupYoutubeLink } from "@/services/youtube/youtube-link";

import { libraryFilterFor, prepareOfflineSearch } from "./browse-initial-results";
import { loadLocalSuggestionCorpus } from "./search-suggestions";
import { searchWithRescue, type RescuedSearch } from "./search-with-rescue";

export type BrowseSearch = RescuedSearch & {
  /** Set when the search box held a link instead of words. */
  readonly link?: PastedLink;
  readonly offline?: Awaited<ReturnType<typeof prepareOfflineSearch>>["offline"];
};

type BrowseSearchInput = {
  readonly container: Container;
  readonly intent: SearchIntent;
  readonly warnings?: readonly string[];
  /** Exactly what was typed: a link must not go through the filter parser. */
  readonly typed: string;
  readonly mode: ShellMode;
  readonly signal: AbortSignal;
  readonly searchTitles: typeof searchTitles;
  /** Leaves browse and plays this exact title and episode. */
  readonly launch: (target: { readonly title: TitleInfo; readonly episode?: EpisodeInfo }) => void;
};

async function titlesBehind(link: PastedLink, signal: AbortSignal): Promise<SearchResult[]> {
  switch (link.kind) {
    case "tmdb":
      return lookupTmdbTitle(link.type, link.id, signal);
    case "imdb":
      return lookupTmdbTitleByImdb(link.id, signal);
    case "anilist":
    case "mal":
      return (await lookupAnime(link.kind, link.id, signal)).map((result) => ({
        ...result,
        resolvedLane: "anime",
      }));
    case "youtube":
      return lookupYoutubeLink(link, signal);
    case "share":
    case "unknown":
      return [];
  }
}

/** Opens a Kunai share link at its episode and minute. Returns a search to run when it names only words. */
async function openShareLink(
  link: Extract<PastedLink, { kind: "share" }>,
  { container, launch, signal }: BrowseSearchInput,
): Promise<string | null> {
  const resolved = await resolveShareTarget(link.ref, container);
  signal.throwIfAborted();
  alignSessionToShareTarget(container, resolved, link.ref);
  if (resolved.searchQuery) return resolved.searchQuery;
  primeShareBootstrapStartSeconds(resolved.startSeconds);
  launch({ title: resolved.title, episode: resolved.episode });
  return null;
}

/** Startup and Enter must make the same connectivity decision before opening links or catalogs. */
export async function searchBrowseSession(input: BrowseSearchInput): Promise<BrowseSearch> {
  const { container, signal } = input;
  signal.throwIfAborted();
  const search: BrowseSearch = container.connectivity.isOnline()
    ? await observeOnline(container, "search-error", async () => {
        try {
          const result = await runBrowseSearch(input);
          signal.throwIfAborted();
          return result;
        } catch (error) {
          signal.throwIfAborted();
          throw error;
        }
      })
    : await prepareOfflineSearch(container, input.typed, signal);
  return { ...search, warnings: [...(input.warnings ?? []), ...(search.warnings ?? [])] };
}

/** What Enter in the search box does: follow a link, or search and forgive a misspelling. */
export async function runBrowseSearch(input: BrowseSearchInput): Promise<BrowseSearch> {
  const { container, mode, signal } = input;
  let intent = input.intent;
  const link = parsePastedLink(input.typed);
  if (link) {
    const words = link.kind === "share" ? await openShareLink(link, input) : null;
    if (words === null) {
      return {
        results: await titlesBehind(link, signal),
        resolvedLane: shellModeToProviderLane(mode),
        sourceId: "link",
        sourceName: "Link",
        strategy: "registry",
        evidence: { upstream: [], local: [], unsupported: [] },
        link,
      };
    }
    intent = { ...intent, query: words };
  }
  const library = libraryFilterFor(container, intent.filters, signal);
  const checked = new Set<FilterStateKey>();
  const filterLibrary = library
    ? async (rows: SearchResult[]) => {
        const filtered = await library(rows);
        for (const key of filtered.localFilterBadges) checked.add(key);
        return filtered.options.map((row) => row.value);
      }
    : undefined;
  const answer = await searchWithRescue({
    intent,
    searchTitles: input.searchTitles,
    knownTitles: (lane) => loadLocalSuggestionCorpus(container, lane),
    context: {
      mode,
      providerId: container.stateManager.getState().provider,
      animeLanguageProfile: container.config.animeLanguageProfile,
      youtubeLanguageProfile: container.config.youtubeLanguageProfile,
      youtubeDearrow: container.config.youtubeMetadata.dearrow === true,
      signal,
      searchRegistry: container.searchRegistry,
      providerRegistry: container.providerRegistry,
      enrichAnimeMetadata: true,
      filterLibrary,
    },
  });
  if (!filterLibrary) return answer;
  const results = answer.results.length ? await filterLibrary(answer.results) : [];
  const applied = [...checked];
  return {
    ...answer,
    results,
    evidence: {
      upstream: answer.evidence.upstream,
      local: [...answer.evidence.local, ...applied],
      unsupported: answer.evidence.unsupported.filter((key) => !applied.includes(key)),
    },
  };
}
