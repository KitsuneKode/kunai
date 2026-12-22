import type { BrowseShellOption, BrowseShellSearchResponse } from "@/app-shell/types";
import { loadDiscoverResults } from "@/app/discover/discover-results";
import { describeTrendingSource, loadDiscoverySection } from "@/app/discover/discovery-lists";
import type { Container } from "@/container";
import type { SearchResult } from "@/domain/types";
import { buildSearchDiagnosticEvent } from "@/services/diagnostics/diagnostic-event-helpers";
import {
  observeOnline,
  recordNetworkFailure,
  recordNetworkSuccess,
} from "@/services/network/network-observation";

import { loadBrowseDisplayContext } from "./search-phase-browse-context";

type DisplayContext = Awaited<ReturnType<typeof loadBrowseDisplayContext>>;
type Response = BrowseShellSearchResponse<SearchResult>;

/** The lists browse can show without a search: what is popular, and picks for you. */
export function browseLists({
  container,
  signal,
  toOption,
  mountContext,
}: {
  readonly container: Container;
  readonly signal: AbortSignal;
  readonly toOption: (
    result: SearchResult,
    display: DisplayContext,
  ) => BrowseShellOption<SearchResult>;
  /** Facts about the rows on screen when browse opened. */
  readonly mountContext: DisplayContext;
}): {
  readonly onLoadDiscovery: () => Promise<Response>;
  readonly onLoadRecommendations: (isCurrent: () => boolean) => Promise<Response>;
} {
  const { stateManager, logger, diagnosticsService } = container;
  return {
    onLoadDiscovery: async () => {
      stateManager.dispatch({ type: "SET_SEARCH_QUERY", query: "" });
      stateManager.dispatch({ type: "SET_SEARCH_STATE", state: "loading" });
      const mode = stateManager.getState().mode;
      // Trending rejects when every source and the saved list failed,
      // which records the failure. A saved list served during an outage
      // is not evidence the network is up, so only a live answer records
      // success. Browse still degrades to the empty-state copy below.
      const section = await loadDiscoverySection(mode, signal).then(
        (loaded) => {
          if (loaded.staleSince === undefined) recordNetworkSuccess(container, "search-error");
          return loaded;
        },
        (error: Error) => {
          // A cancelled navigation is not an empty tray. Swallowing it here
          // recorded a "succeeded / healthy" discovery event and pushed state
          // into a phase the user had already left.
          if (signal.aborted) throw error;
          recordNetworkFailure(container, error, "search-error");
          return { results: [], sourceId: "none" };
        },
      );
      const results = [...section.results];

      logger.info("Discovery list loaded", {
        mode,
        count: results.length,
      });
      diagnosticsService.record(
        buildSearchDiagnosticEvent({
          operation: "search.discovery.loaded",
          status: "succeeded",
          severity: "healthy",
          recommendedAction: "none",
          message: "Discovery list loaded",
          context: {
            mode,
            count: results.length,
          },
        }),
      );

      stateManager.dispatch({ type: "SET_SEARCH_RESULTS", results });
      const freshBrowseContext = await loadBrowseDisplayContext(container, results);
      return {
        options: results.map((r) => toOption(r, freshBrowseContext)),
        subtitle: `${results.length} trending · ${describeTrendingSource(section)}`,
        emptyMessage: "Trending is unavailable right now. Search still works normally.",
      };
    },
    onLoadRecommendations: async (isCurrent) => {
      stateManager.dispatch({ type: "SET_SEARCH_QUERY", query: "" });
      stateManager.dispatch({ type: "SET_SEARCH_STATE", state: "loading" });
      const toBrowseResponse = async (
        discover: Awaited<ReturnType<typeof loadDiscoverResults>>,
      ) => {
        const results = [...discover.results];
        const freshBrowseContext = await loadBrowseDisplayContext(container, results);
        if (isCurrent()) stateManager.dispatch({ type: "SET_SEARCH_RESULTS", results });
        return {
          options: results.map((r) => toOption(r, freshBrowseContext)),
          subtitle: discover.subtitle,
          emptyMessage: discover.emptyMessage,
        };
      };

      // SWR: immediately return cached/in-memory discover list if present, then refresh in background.
      const currentResults = stateManager.getState().searchResults;
      const hasDiscoverLoaded = stateManager.getState().searchQuery.trim().length === 0;
      const warmResponse =
        hasDiscoverLoaded && currentResults.length > 0
          ? {
              options: currentResults.map((r) => toOption(r, mountContext)),
              subtitle: `${currentResults.length} recommendation picks · cached`,
              emptyMessage: "No recommendations available.",
            }
          : {
              options: [],
              subtitle: "Refreshing recommendation picks…",
              emptyMessage: "Recommendations are loading in the background.",
            };

      return {
        ...warmResponse,
        revalidate: (async () => {
          const discover = await observeOnline(container, "search-error", () =>
            loadDiscoverResults(container, { refresh: true }),
          );
          return toBrowseResponse(discover);
        })(),
      };
    },
  };
}
