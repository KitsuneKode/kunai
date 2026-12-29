// What browse says while a list loads, and when one comes back empty

import { filterWordsFor } from "@/domain/search/filter-catalog";
import { parseSearchIntentText } from "@/domain/search/SearchIntentParser";
import { truncateLine } from "@/domain/text-display";
import { Box } from "ink";
import React from "react";

import type { BrowseFocusZone } from "./browse-focus-zone";
import { companionMode } from "./companion-policy";
import { searchLoaderSublabel } from "./kanna-voice";
import { SakuraLoader } from "./SakuraLoader";

export const COLD_START_LABEL = "Finding something to watch…";

/** Plain-word loading label so raw filter tokens never flash during search or lane switch. */
export function formatSearchLoadingLabel(rawQuery: string): string {
  const trimmed = rawQuery.trim();
  if (!trimmed) return "Searching…";
  const parsed = parseSearchIntentText(trimmed);
  const text = parsed.query.trim();
  const words = filterWordsFor(parsed.filterState).map((word) => word.label);
  if (text && words.length > 0) {
    return `Searching ${truncateLine(text, 32)} (${truncateLine(words.join(", "), 36)})…`;
  }
  if (text) return `Searching ${truncateLine(text, 60)}…`;
  if (words.length > 0) return `Finding ${truncateLine(words.join(", "), 60)}…`;
  return "Finding matching titles…";
}

/**
 * Where focus lands when picks arrive. Picks the user asked for own the list;
 * picks that loaded on their own at startup never take the field.
 */
export function picksFocusZone(count: number, startup: boolean): BrowseFocusZone {
  return count > 0 && !startup ? "list" : "query";
}

function loaderSublabel(message: string): string {
  // Kanna speaks through the loader's sublabel when the companion is on; the
  // trending and recommendation lines stay as they are (kanna-voice owns both).
  return searchLoaderSublabel(message, companionMode());
}

/** The body of Browse while a list is loading. */
export function BrowseLoadingBlock({ message }: { readonly message: string }) {
  return (
    <Box marginTop={2} flexGrow={1} flexDirection="column">
      <SakuraLoader
        label={message.trim().length > 0 ? message.replace(/\.\.\.$/, "…") : "Loading…"}
        sublabel={loaderSublabel(message)}
        active
      />
    </Box>
  );
}

export const STARTUP_EMPTY_TITLE = "No picks to show right now";

/** What to do about an empty list that no search caused. */
export function browseEmptyDetail(message: string): string | undefined {
  if (message !== STARTUP_EMPTY_TITLE) return undefined;
  return "Type a title to search. If you are offline, reconnect and run /discover.";
}

export const NO_FILTER_MATCH = "No results matched those filters.";

export type NoMatchCopy = { readonly title: string; readonly detail?: string };

/** One statement of the miss: with no words typed, the title already names the filters. */
export function noMatchCopy(
  query: string,
  mode: keyof typeof LANE_NOUN,
  message: string,
): NoMatchCopy {
  if (query) return { title: noResultsTitle(query, mode), detail: message };
  return {
    title: "No titles match these filters",
    detail: message === NO_FILTER_MATCH ? undefined : message,
  };
}

const LANE_NOUN = { series: "series & films", anime: "anime", youtube: "YouTube" } as const;

/** Names the lane, which is the commonest reason for a miss. */
export function noResultsTitle(query: string, mode: keyof typeof LANE_NOUN): string {
  return `No match for “${query}” in ${LANE_NOUN[mode]}`;
}
