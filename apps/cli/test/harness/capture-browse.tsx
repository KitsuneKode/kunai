import { BrowseShell } from "@/app-shell/browse-shell";
import { SEARCH_BROWSE_COMMAND_IDS } from "@/app-shell/search-browse-command-ids";
import { fallbackCommandState } from "@/app-shell/shell-command-model";
import type { BrowseIdleContext, BrowseShellOption } from "@/app-shell/types";
import type { SearchResult } from "@/domain/types";
import { Box } from "ink";
import React from "react";

import { captureSurface } from "./render-capture";

export const HOME_CONTEXT: BrowseIdleContext = {
  continueWatching: {
    title: "Frieren: Beyond Journey's End",
    ep: "S01E09",
    titleId: "tmdb:209867",
    mediaKind: "series",
    remainingLabel: "9 min left",
    progress: 0.6,
  },
  savedNext: { title: "Andor", titleId: "tmdb:83867", total: 4 },
  todayReleaseCount: 2,
  todayReleaseTitleCount: 1,
};

function result(
  title: string,
  year: string,
  type: "movie" | "series",
  facts: readonly string[],
): BrowseShellOption<SearchResult> {
  return {
    label: title,
    previewTitle: title,
    previewMeta: [type === "movie" ? "Movie" : "Series", year, ...facts],
    previewBody: `${title} is here to show how a synopsis wraps beside the list of results.`,
    value: { id: title, type, title, year, overview: "", posterPath: null },
  };
}

export const RESULTS: readonly BrowseShellOption<SearchResult>[] = [
  result("Dune: Part Two", "2024", "movie", ["8.2"]),
  result("Dune", "2021", "movie", ["7.8"]),
  result("Dune: Prophecy", "2024", "series", ["7.1", "6 episodes"]),
  result("Jodorowsky's Dune", "2013", "movie", []),
  result("Dune", "1984", "movie", ["6.2"]),
];

const nothing = () => {};
const COMMANDS = fallbackCommandState(SEARCH_BROWSE_COMMAND_IDS);

export function BrowsePreview({ results }: { readonly results?: boolean }) {
  return (
    <Box flexDirection="column" flexGrow={1}>
      <BrowseShell
        mode="series"
        provider="vidking"
        placeholder="Type a title"
        commands={COMMANDS}
        initialQuery={results ? "dune" : undefined}
        initialResults={results ? RESULTS : undefined}
        initialResultSubtitle={results ? "5 results" : undefined}
        idleContext={HOME_CONTEXT}
        onSearch={async () => ({ options: [], subtitle: "" })}
        onWatchlistSelected={nothing}
        onQueueSelected={nothing}
        onResolve={nothing}
        onSubmit={nothing}
        onCancel={nothing}
      />
    </Box>
  );
}

if (import.meta.main) {
  await captureSurface("browse-home", <BrowsePreview />);
  await captureSurface("browse-results", <BrowsePreview results />);
  console.log("captured browse home and results");
  process.exit(0);
}
