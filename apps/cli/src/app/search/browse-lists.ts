import type { BrowseShellOption, BrowseShellSearchResponse } from "@/app-shell/types";
import { loadDiscoverResults } from "@/app/discover/discover-results";
import { describeTrending, loadDiscoverySection } from "@/app/discover/discovery-lists";
import { readSeenTitles } from "@/app/discover/seen-titles";
import type { Container } from "@/container";
import type { SearchResult } from "@/domain/types";
import { buildSearchDiagnosticEvent } from "@/services/diagnostics/diagnostic-event-helpers";
import {
  observeOnline,
  recordNetworkFailure,
  recordNetworkSuccess,
} from "@/services/network/network-observation";

import type { createBrowseSearchRequests } from "./browse-search-abort";
import { loadBrowseDisplayContext } from "./search-phase-browse-context";

type DisplayContext = Awaited<ReturnType<typeof loadBrowseDisplayContext>>;
type Response = BrowseShellSearchResponse<SearchResult>;

/** The lists browse can show without a search: what is popular, and picks for you. */
export function browseLists({
  container,
  requests,
  toOption,
}: {
  readonly container: Container;
  readonly requests: ReturnType<typeof createBrowseSearchRequests>;
  readonly toOption: (
    result: SearchResult,
    display: DisplayContext,
  ) => BrowseShellOption<SearchResult>;
}): {
  readonly onLoadDiscovery: (signal: AbortSignal) => Promise<Response>;
  readonly onLoadRecommendations: (isCurrent: () => boolean) => Promise<Response>;
} {
  const { stateManager, logger, diagnosticsService } = container;
  async function loadPopular(signal: AbortSignal): Promise<Response> {
    stateManager.dispatch({ type: "SET_SEARCH_QUERY", query: "" });
    stateManager.dispatch({ type: "SET_SEARCH_STATE", state: "loading" });
    const mode = stateManager.getState().mode;
    // Trending rejects when every source and the saved list failed,
    // which records the failure. A saved list served during an outage
    // is not evidence the network is up, so only a live answer records
    // success. Browse still degrades to the empty-state copy below.
    const section = await loadDiscoverySection(mode, signal).then(
      (loaded) => {
        signal.throwIfAborted();
        if (loaded.staleSince === undefined) recordNetworkSuccess(container, "search-error");
        return loaded;
      },
      (error: Error) => {
        // A cancelled navigation is not an empty tray. Swallowing it here
        // recorded a "succeeded / healthy" discovery event and pushed state
        // into a phase the user had already left.
        if (signal.aborted) throw error;
        recordNetworkFailure(container, error, "search-error");
        return { results: [], sourceId: "none", staleSince: undefined };
      },
    );
    signal.throwIfAborted();
    const results = section.results.filter(readSeenTitles(container).isOpen);
    const freshBrowseContext = await loadBrowseDisplayContext(container, results, { signal });
    signal.throwIfAborted();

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
    return {
      options: results.map((r) => toOption(r, freshBrowseContext)),
      subtitle: describeTrending(section),
      emptyMessage: "Could not load what is popular.",
    };
  }

  return {
    onLoadDiscovery: (request) => {
      const { signal, dispose } = requests.begin(request);
      return loadPopular(signal).finally(dispose);
    },
    // The service keeps each answer for a day and falls back to the last good
    // one, so a second visit opens at once and an outage still has picks.
    onLoadRecommendations: async (isCurrent) => {
      stateManager.dispatch({ type: "SET_SEARCH_QUERY", query: "" });
      stateManager.dispatch({ type: "SET_SEARCH_STATE", state: "loading" });
      const picks = await observeOnline(container, "search-error", () =>
        loadDiscoverResults(container),
      );
      const results = [...picks.results];
      const display = await loadBrowseDisplayContext(container, results);
      if (isCurrent()) stateManager.dispatch({ type: "SET_SEARCH_RESULTS", results });
      return {
        options: results.map((result) => toOption(result, display)),
        subtitle: picks.subtitle,
        emptyMessage: picks.emptyMessage,
      };
    },
  };
}
