import { resolveContentKind, showsEpisodeLabel } from "@/domain/media/content-kind";
import type { ErrorScenario } from "@/domain/playback/playback-problem";
import type { SessionState } from "@/domain/session/SessionState";
import { measureColumns, truncateLine } from "@/domain/text-display";
import { Box, Text, useInput } from "ink";
import React from "react";

import { extractErrorDebugExcerpt } from "./error-debug-excerpt";
import { plainModeEnabled } from "./plain-mode";
import type { ErrorNextStep } from "./playback-error-next-step";
import { buildErrorRows, type ErrorRow, type ErrorRowTone } from "./playback-error-rows";
import type { PlaybackFailureWaterfallModel } from "./playback-failure-waterfall";
import { SakuraLoader } from "./SakuraLoader";
import { palette } from "./shell-theme";
import { StageBackdrop } from "./stage/stage-backdrop";
import { StageHead, stageHeadroom } from "./stage/stage-head";
import { PRESS, StageKeyRow, stageMargin, type StageKey } from "./stage/stage-parts";
import { useStageMounted } from "./stage/stage-store";
import { useViewportPolicy } from "./use-viewport-policy";

export type { ErrorScenario } from "@/domain/playback/playback-problem";

export function RootIdleShell({ state }: { state: SessionState }) {
  const currentTitle = state.currentTitle;

  // A bootstrap `-S` search runs before any browse shell exists, so this idle
  // surface is what is on screen while it resolves. Without this branch the
  // root chrome said "searching" over a welcome screen that gave no sign of
  // work in flight -- the loader lives in the browse shell, which is not
  // mounted yet. Reuses the shared loader rather than inventing a second one.
  if (state.searchState === "loading") {
    const query = state.searchQuery.trim();
    return (
      <Box flexDirection="column" flexGrow={1}>
        <SakuraLoader
          label={query.length > 0 ? `Searching ${truncateLine(query, 60)}…` : "Searching…"}
          sublabel="esc to cancel"
        />
      </Box>
    );
  }

  // A title was selected but playback has not started yet. `SELECT_TITLE` sets
  // `view: "details"` with `playbackStatus: "idle"`, and every playback path —
  // movie or series — later dispatches `SELECT_EPISODE`, which flips the view to
  // "playback"; so `view === "details"` is reached only during that resolve
  // window and never on a resting/paused session (which sits at "playback").
  // Without this branch the idle surface showed the static session view with no
  // sign of work in flight — the same gap the search branch above closes, one
  // step later in the flow.
  if (currentTitle && state.view === "details") {
    // SAFETY: provider names are unbounded — blank falls back, long truncates.
    const titleName = currentTitle.name?.trim()
      ? truncateLine(currentTitle.name.trim(), 60)
      : "Unknown title";
    return (
      <Box flexDirection="column" flexGrow={1}>
        <SakuraLoader
          label={`Preparing ${titleName}…`}
          sublabel="Resolving sources · esc to cancel"
        />
      </Box>
    );
  }
  // Between two pages, or before the first: a greeting here only flashes past.
  if (!currentTitle) return null;
  const currentEpisode =
    state.currentEpisode && showsEpisodeLabel(currentTitle)
      ? `S${String(state.currentEpisode.season).padStart(2, "0")}E${String(
          state.currentEpisode.episode,
        ).padStart(2, "0")}`
      : null;

  const plain = plainModeEnabled();
  return (
    <Box flexDirection="column" flexGrow={1}>
      <Box flexDirection="column" gap={0}>
        <Text color={palette.dim}>{resolveContentKind(currentTitle, state.mode)}</Text>
        <Box marginTop={1}>
          <Text color={palette.accent}>{plain ? "Paused: " : "⏸  "}</Text>
          <Text color={palette.text} bold>
            {currentTitle?.name?.trim()
              ? truncateLine(currentTitle.name.trim(), 60)
              : "Current session"}
          </Text>
          {currentEpisode ? <Text color={palette.muted}>{`  ${currentEpisode}`}</Text> : null}
        </Box>
        <Box marginTop={1}>
          <Text color={palette.dim}>
            {plain
              ? "/history to continue, /calendar for today, / for commands"
              : "/history to continue  ·  /calendar for today  ·  / for commands"}
          </Text>
        </Box>
      </Box>
    </Box>
  );
}

const MAX_TEXT_COLUMNS = 76;

const ROW_COLORS = {
  danger: () => palette.dangerText,
  accent: () => palette.accent,
  text: () => palette.text,
  ok: () => palette.ok,
  muted: () => palette.muted,
  dim: () => palette.textDim,
} as const satisfies Record<ErrorRowTone, () => string>;

function ErrorRowLine({ row, width }: { readonly row: ErrorRow; readonly width: number }) {
  if (row.segments.length === 0) return <Text> </Text>;
  let remaining = width;
  return (
    <Text>
      {row.segments.map((segment, index) => {
        const text = truncateLine(segment.text, Math.max(0, remaining));
        remaining -= measureColumns(text);
        return (
          // eslint-disable-next-line react/no-array-index-key -- error segments are positional
          <Text key={index} color={ROW_COLORS[segment.tone]()}>
            {text}
          </Text>
        );
      })}
    </Text>
  );
}

export function ErrorShell({
  title,
  artworkUrl,
  message,
  scenario,
  nextStep,
  waterfall,
  debugEnabled = false,
  debugError,
  onResolve,
  onRetry,
  onProviders,
  onOpenTracks,
  recoveryAffordance = false,
}: {
  /** What was being played. */
  title?: string;
  artworkUrl?: string;
  message: string;
  scenario?: ErrorScenario;
  nextStep?: ErrorNextStep;
  waterfall?: PlaybackFailureWaterfallModel | null;
  debugEnabled?: boolean;
  debugError?: unknown;
  onResolve: () => void;
  onRetry?: () => void;
  onProviders?: () => void;
  onOpenTracks?: () => void;
  recoveryAffordance?: boolean;
}) {
  // Memoized on its inputs, not recomputed per render: it is a dependency of
  // the row model below, and a fresh object each render would defeat that memo.
  const debugExcerpt = React.useMemo(
    () => (debugEnabled ? extractErrorDebugExcerpt(debugError) : null),
    [debugEnabled, debugError],
  );

  useInput((input, key) => {
    if (key.return || key.escape) {
      onResolve();
      return;
    }
    if (input.toLowerCase() === "r" && onRetry) onRetry();
    if (input.toLowerCase() === "p" && onProviders) onProviders();
    if (input.toLowerCase() === "o" && onOpenTracks) onOpenTracks();
  });

  useStageMounted(true);
  const { columns, rows } = useViewportPolicy("playback");
  const margin = plainModeEnabled() ? 0 : stageMargin(columns);
  const width = Math.max(20, columns - 2 - margin * 2);
  const textWidth = Math.min(width, MAX_TEXT_COLUMNS);
  const content = React.useMemo(
    () =>
      buildErrorRows({
        message,
        scenario,
        nextStep,
        waterfall,
        debugExcerpt,
        textWidth,
        recoveryAffordance,
      }),
    [message, scenario, nextStep, waterfall, debugExcerpt, recoveryAffordance, textWidth],
  );
  const keys: readonly StageKey[] = [
    ...(onRetry ? [{ key: "r", label: "try again", press: "r" }] : []),
    ...(onProviders ? [{ key: "p", label: "another source", press: "p" }] : []),
    ...(onOpenTracks ? [{ key: "o", label: "tracks", press: "o" }] : []),
    { key: "Esc", label: "back", press: PRESS.escape },
  ];

  return (
    <Box flexDirection="column" flexGrow={1} paddingX={margin} overflow="hidden">
      <StageBackdrop url={artworkUrl} look="after" columns={columns} rows={rows} />
      <Box
        flexDirection="column"
        flexGrow={1}
        paddingTop={stageHeadroom(rows - 3)}
        overflow="hidden"
      >
        <StageHead above={title} title="Playback failed" width={width} size={2} />
        {content.map((row, index) => (
          // eslint-disable-next-line react/no-array-index-key -- rows are positional by construction
          <ErrorRowLine key={`row-${index}`} row={row} width={textWidth} />
        ))}
      </Box>
      <Box marginTop={1} flexShrink={0}>
        <StageKeyRow keys={keys} width={width} />
      </Box>
    </Box>
  );
}
