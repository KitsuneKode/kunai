// Finding: which source is being asked, and how far it got
//
// The longest wait in the app. It names the source, shows the step, and only
// says more when something is slow or broken.

import { formatTimestamp } from "@/services/continuation/history-progress";
import { Box, Text } from "ink";
import React from "react";

import { plainModeEnabled } from "../plain-mode";
import { GlimmerLabel } from "../SakuraLoader";
import { measureColumns, padColumnsEnd, truncateLine } from "../shell-text";
import { palette } from "../shell-theme";
import type { LoadingShellState } from "../types";
import { sourceRows, type SourceRow } from "./playback-facts";
import { StageHead, stageHeadroom } from "./stage-head";
import { StageButton } from "./stage-parts";

const NARROW = 72;
const NAME_COLUMNS = { least: 16, most: 28 };

function SourceLine({
  row,
  width,
  nameWidth,
  moving,
  stalled,
  seconds,
}: {
  readonly row: SourceRow;
  readonly width: number;
  readonly nameWidth: number;
  readonly moving: boolean;
  readonly stalled: boolean;
  /** How long this has taken, once that is worth saying. */
  readonly seconds?: number;
}) {
  const time = seconds === undefined ? "" : `${plainModeEnabled() ? ", " : "  "}${seconds} s`;
  if (plainModeEnabled())
    return <Text>{truncateLine(`${row.name}: ${row.words}${time}`, width)}</Text>;
  const narrow = width < NARROW;
  const barWidth = narrow ? width - nameWidth : Math.min(40, width - nameWidth - 32);
  const wordsWidth = narrow ? width - nameWidth : width - nameWidth - barWidth - 2;
  const filled = Math.round(barWidth * row.share);
  const words = truncateLine(row.words, wordsWidth - measureColumns(time));
  const status = row.dead ? (
    <Text color={palette.muted}>{words}</Text>
  ) : (
    <Box>
      <GlimmerLabel label={words} active={moving} stalled={stalled} />
      <Text color={palette.muted}>{time}</Text>
    </Box>
  );
  return (
    <Box flexDirection="column" flexShrink={0}>
      <Box>
        <Text color={row.dead ? palette.muted : palette.text}>
          {padColumnsEnd(truncateLine(row.name, nameWidth - 2), nameWidth)}
        </Text>
        <Text>
          <Text color={palette.accent}>{"━".repeat(filled)}</Text>
          <Text color={palette.lineStrong}>{(row.dead ? " " : "─").repeat(barWidth - filled)}</Text>
        </Text>
        {narrow ? null : <Box marginLeft={2}>{status}</Box>}
      </Box>
      {narrow ? <Box marginLeft={nameWidth}>{status}</Box> : null}
    </Box>
  );
}

export function StageFinding({
  state,
  width,
  rows,
  elapsed,
  moving,
  notice,
  children,
}: {
  readonly state: LoadingShellState;
  readonly width: number;
  readonly rows: number;
  readonly elapsed: number;
  /** The wait may animate. */
  readonly moving: boolean;
  /** One line on what is wrong or slow, when something is. */
  readonly notice?: string | null;
  readonly children?: React.ReactNode;
}) {
  const roomy = rows >= 24;
  const all = sourceRows(state);
  // The ones still being asked are the news, so the oldest failures go first.
  const sources = all.slice(-Math.max(1, roomy ? 6 : 3));
  const firstLive = sources.find((row) => !row.dead);
  const nameWidth = Math.min(
    Math.min(NAME_COLUMNS.most, Math.max(NAME_COLUMNS.least, Math.floor(width / 4))),
    2 + Math.max(...sources.map((row) => measureColumns(row.name))),
  );
  const held = state.failover?.preservedSeconds;
  return (
    <Box flexDirection="column" flexGrow={1} paddingTop={stageHeadroom(rows)} overflow="hidden">
      <StageHead title={state.title} line={state.subtitle} width={width} size={2} />
      <Box
        flexDirection="column"
        marginTop={roomy ? 2 : 1}
        rowGap={roomy && sources.length < 3 ? 1 : 0}
        flexShrink={0}
      >
        {sources.map((row) => (
          <SourceLine
            key={row.name}
            row={row}
            width={width}
            nameWidth={nameWidth}
            moving={moving}
            stalled={Boolean(notice)}
            seconds={row === firstLive && elapsed >= 5 ? elapsed : undefined}
          />
        ))}
      </Box>
      {state.episodeNotes?.arrivedPast ? (
        <Text color={palette.textDim}>{state.episodeNotes.arrivedPast}</Text>
      ) : null}
      {held === null || held === undefined ? null : (
        <Text color={palette.textDim}>{`Starts again at ${formatTimestamp(held)}`}</Text>
      )}
      {notice ? (
        <Box marginTop={1} flexShrink={0}>
          <Text color={palette.warn}>
            {truncateLine(plainModeEnabled() ? `Warning: ${notice}` : notice, width)}
          </Text>
        </Box>
      ) : null}
      {children}
    </Box>
  );
}

/** Nothing is playing and nothing is being tried. */
export function StageBroken({
  state,
  headline,
  canRetry,
  width,
  rows,
  children,
}: {
  readonly state: LoadingShellState;
  readonly headline: string;
  readonly canRetry: boolean;
  readonly width: number;
  readonly rows: number;
  readonly children?: React.ReactNode;
}) {
  const { currentPosition } = state;
  const saved =
    currentPosition !== undefined && Number.isFinite(currentPosition) && currentPosition > 0
      ? `Your place is saved at ${formatTimestamp(currentPosition)}.`
      : "Not marked as watched.";
  return (
    <Box flexDirection="column" flexGrow={1} paddingTop={stageHeadroom(rows)} overflow="hidden">
      <StageHead
        above={[state.title, state.subtitle].filter(Boolean).join("  ")}
        title={headline}
        line={saved}
        width={width}
        size={2}
      />
      {canRetry ? (
        <Box marginTop={1}>
          <StageButton keyLabel="r" press="r" label="Try again" />
        </Box>
      ) : null}
      {children}
    </Box>
  );
}
