import { loadDiscoverResults } from "@/app/discover/discover-results";
import { describeTrending, loadDiscoverySection } from "@/app/discover/discovery-lists";
import { loadRandomResults, loadSurpriseResults } from "@/app/discover/random-results";
import { readSeenTitles } from "@/app/discover/seen-titles";
import type { PhaseContext } from "@/app/session/Phase";
import type { SearchResult } from "@/domain/types";
import { buildSearchDiagnosticEvent } from "@/services/diagnostics/diagnostic-event-helpers";

export type SearchRouteKind = "recommendation" | "trending" | "random" | "surprise";

export type LoadedSearchRoute = {
  readonly subtitle?: string;
  readonly emptyMessage?: string;
  readonly errorMessage?: string;
};

export async function loadSearchRoute(
  // The calendar deliberately does NOT route through here: it mounts first and
  // loads under its own surface (see `beginCalendarRoute`).
  route: SearchRouteKind,
  context: PhaseContext,
): Promise<LoadedSearchRoute> {
  const { container } = context;
  const { stateManager, diagnosticsService, logger } = container;
  stateManager.dispatch({ type: "SET_SEARCH_QUERY", query: "" });
  stateManager.dispatch({ type: "SET_SEARCH_STATE", state: "loading" });

  const mode = stateManager.getState().mode;
  const bundle: LoadedSearchRoute & { readonly results: readonly SearchResult[] } =
    route === "trending"
      ? {
          ...(await loadDiscoverySection(mode, context.signal).then(
            (section) => ({
              results: section.results.filter(readSeenTitles(container).isOpen),
              subtitle: describeTrending(section),
            }),
            (error: Error) => {
              if (context.signal.aborted) throw error;
              return { results: [], subtitle: "Popular this week" };
            },
          )),
        }
      : route === "surprise"
        ? await loadSurpriseResults(container, { signal: context.signal })
        : route === "random"
          ? await loadRandomResults(container, { signal: context.signal })
          : await loadDiscoverResults(container).catch((error: Error) => {
              if (context.signal.aborted) throw error;
              const errorMessage = "Could not load your picks.";
              return { results: [], subtitle: "For you", errorMessage, emptyMessage: errorMessage };
            });

  const results = [...bundle.results];
  const errorMessage = results.length === 0 ? bundle.errorMessage : undefined;
  const emptyMessage = results.length === 0 ? bundle.emptyMessage : undefined;
  stateManager.dispatch({ type: "SET_SEARCH_RESULTS", results });
  stateManager.dispatch({ type: "SET_SEARCH_STATE", state: errorMessage ? "error" : "ready" });
  if (results.length > 0) {
    stateManager.dispatch({ type: "SELECT_RESULT", index: 0 });
  }

  logger.info("Search route loaded", {
    route,
    mode,
    count: results.length,
  });
  diagnosticsService.record(
    buildSearchDiagnosticEvent({
      operation: "search.route.loaded",
      status: errorMessage ? "failed" : "succeeded",
      severity: errorMessage ? "recoverable" : "healthy",
      recommendedAction: errorMessage ? "retry" : "none",
      message: errorMessage ?? "Search route loaded",
      context: {
        route,
        mode,
        count: results.length,
      },
    }),
  );

  return {
    subtitle: bundle.subtitle,
    emptyMessage,
    errorMessage,
  };
}
