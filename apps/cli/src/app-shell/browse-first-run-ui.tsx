// Browse on a first launch: the field is live before the picks are
//
// A never-onboarded install lands on recommendation picks. They used to be
// awaited before Browse mounted, so a cold cache showed a static welcome
// screen that took no typing until the catalog answered, and when they did
// arrive the list took the keyboard from under the search field. Here the
// picks load beneath a field that already has focus, and keep it.
//
// Board: `.reference/design/cli/kunai-onboarding-v4.html`.

import { Box, Text } from "ink";
import React from "react";

import type { BrowseFocusZone } from "./browse-focus-zone";
import { companionMode } from "./companion-policy";
import { searchLoaderSublabel } from "./kanna-voice";
import { reducedMotionEnabled } from "./motion-policy";
import { plainModeEnabled } from "./plain-mode";
import { BLOOM_FRAMES, STATIC_PETAL, useFrameTick } from "./primitives/SakuraPetal";
import { SakuraLoader } from "./SakuraLoader";
import { palette } from "./shell-theme";

/** What to do while the picks load — each one a command the field accepts now. */
export const COLD_START_ACTIONS = [
  { command: "/trending", wide: "what is popular this week", narrow: "popular this week" },
  { command: "/calendar", wide: "what airs today", narrow: "airing today" },
  { command: "/random", wide: "pick something for me", narrow: "surprise me" },
] as const;

export const COLD_START_LABEL = "Finding something to watch…";

/**
 * Where focus lands when picks arrive. Picks the user asked for own the list;
 * picks that loaded on their own at startup never take the field.
 */
export function picksFocusZone(count: number, startup: boolean): BrowseFocusZone {
  return count > 0 && !startup ? "list" : "query";
}

function ColdStart({ width, rows }: { readonly width: number; readonly rows: number }) {
  const plain = plainModeEnabled();
  const compact = rows < 20;
  const tick = useFrameTick(!compact, 150);
  if (compact) {
    return (
      <Text color={palette.accent}>
        {COLD_START_ACTIONS.map((action) => action.command).join(" · ")}
      </Text>
    );
  }
  const petal = reducedMotionEnabled()
    ? STATIC_PETAL
    : (BLOOM_FRAMES[tick % BLOOM_FRAMES.length] ?? STATIC_PETAL);
  const narrow = width < 60;
  return (
    <Box flexDirection="column">
      <Box>
        {plain ? null : <Text color={palette.accent}>{`${petal}  `}</Text>}
        <Text color={palette.text}>{COLD_START_LABEL}</Text>
      </Box>
      <Box marginTop={1} flexDirection="column">
        <Text color={palette.muted}>Or start here</Text>
        {COLD_START_ACTIONS.map((action) => (
          <Box key={action.command} paddingLeft={2}>
            <Text color={palette.accent}>{action.command.padEnd(11)}</Text>
            <Text color={palette.muted}>{narrow ? action.narrow : action.wide}</Text>
          </Box>
        ))}
      </Box>
    </Box>
  );
}

function loaderSublabel(message: string): string {
  // Kanna speaks through the loader's sublabel when the companion is on; the
  // trending and recommendation lines stay as they are (kanna-voice owns both).
  return searchLoaderSublabel(message, companionMode());
}

/** The body of Browse while a list is loading. */
export function BrowseLoadingBlock({
  message,
  coldStart,
  width,
  rows,
}: {
  readonly message: string;
  /** Picks loading on their own at startup, not a search the user is waiting on. */
  readonly coldStart: boolean;
  readonly width: number;
  readonly rows: number;
}) {
  if (coldStart) {
    return (
      <Box marginTop={rows < 20 ? 0 : 1} flexGrow={1} flexDirection="column">
        <ColdStart width={width} rows={rows} />
      </Box>
    );
  }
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

const LANE_NOUN = { series: "series & films", anime: "anime", youtube: "YouTube" } as const;

/** Names the lane, which is the commonest reason for a miss. */
export function noResultsTitle(query: string, mode: keyof typeof LANE_NOUN): string {
  return `No match for “${query}” in ${LANE_NOUN[mode]}`;
}
