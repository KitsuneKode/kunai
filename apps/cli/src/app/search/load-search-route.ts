import { loadDiscoverResults } from "@/app/discover/discover-results";
import { describeTrendingSource, loadDiscoverySection } from "@/app/discover/discovery-lists";
import { loadRandomResults, loadSurpriseResults } from "@/app/discover/random-results";
import type { PhaseContext } from "@/app/session/Phase";
import { buildSearchDiagnosticEvent } from "@/services/diagnostics/diagnostic-event-helpers";

import type { CalendarStartupRoute, SearchPhaseInput } from "./search-startup-policy";

export type LoadedSearchRoute = {
  readonly subtitle?: string;
  readonly emptyMessage?: string;
  readonly errorMessage?: string;
};

export async function loadSearchRoute(
  // The calendar deliberately does NOT route through here: it mounts first and
  // loads under its own surface (see `beginCalendarRoute`).
  route: Exclude<NonNullable<SearchPhaseInput["initialRoute"]>, "history" | CalendarStartupRoute>,
  context: PhaseContext,
): Promise<LoadedSearchRoute> {
  const { container } = context;
  const { stateManager, diagnosticsService, logger } = container;
  stateManager.dispatch({ type: "SET_SEARCH_QUERY", query: "" });
  stateManager.dispatch({ type: "SET_SEARCH_STATE", state: "loading" });

  const mode = stateManager.getState().mode;
  const bundle =
    route === "trending"
      ? {
          ...(await loadDiscoverySection(mode, context.signal).then(
            (section) => ({
              results: [...section.results],
              subtitle: `${describeTrendingSource(section)} trending`,
            }),
            (error: Error) => {
              if (context.signal.aborted) throw error;
              return { results: [], subtitle: "Trending unavailable" };
            },
          )),
        }
      : route === "surprise"
        ? await loadSurpriseResults(container, { signal: context.signal })
        : route === "random"
          ? await loadRandomResults(container, { signal: context.signal })
          : await loadDiscoverResults(container);

  const results = [...bundle.results];
  const errorMessage =
    results.length === 0 && "errorMessage" in bundle && typeof bundle.errorMessage === "string"
      ? bundle.errorMessage
      : undefined;
  const emptyMessage =
    results.length === 0 && "emptyMessage" in bundle && typeof bundle.emptyMessage === "string"
      ? bundle.emptyMessage
      : undefined;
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
    subtitle:
      "subtitle" in bundle && typeof bundle.subtitle === "string" ? bundle.subtitle : undefined,
    emptyMessage,
    errorMessage,
  };
}
