// Where the video is, and a way to be somewhere else in it

import { formatTimestamp } from "@/services/continuation/history-progress";
import { Box, Text } from "ink";
import React from "react";

import { MouseRail } from "../mouse/MouseRail";
import { plainModeEnabled } from "../plain-mode";
import { useShellCommandModeOpen } from "../shell-command-mode";
import { contentTintColor, palette } from "../shell-theme";
import type { LoadingShellState } from "../types";
import { buildTimeline } from "./playback-facts";

const LINE = { played: "━", part: "━", rest: "─" } as const;

type TimeRow = { readonly left: string; readonly mark: string; readonly right: string };

/** The time under the pointer takes the place of whatever it would cover. */
export function timeRow(
  width: number,
  left: string,
  right: string,
  pointed: { readonly column: number; readonly text: string } | null,
): TimeRow {
  if (!pointed) return { left, mark: "", right: right.padStart(width - left.length) };
  const { text } = pointed;
  const at = Math.max(
    0,
    Math.min(width - text.length, pointed.column - Math.floor(text.length / 2)),
  );
  const end = at + text.length;
  return {
    left: left.length + 1 <= at ? left.padEnd(at) : " ".repeat(at),
    mark: text,
    right: (width - right.length > end ? right : "").padStart(width - end),
  };
}

export function StageTimeline({
  state,
  position,
  width,
  onGo,
}: {
  readonly state: LoadingShellState;
  readonly position: number;
  readonly width: number;
  /** Seconds. Without it the line is only a line. */
  readonly onGo?: (seconds: number) => void;
}) {
  const covered = useShellCommandModeOpen();
  const duration = state.duration ?? 0;
  const left = `${formatTimestamp(Math.max(0, duration - position))} left`;
  if (plainModeEnabled()) {
    const share = Math.round((position / duration) * 100);
    return <Text>{`${formatTimestamp(position)}, ${share}%, ${left}`}</Text>;
  }
  const line = buildTimeline({ position, duration, timing: state.skipTiming, width });
  const colors = {
    played: state.contentKind ? contentTintColor(state.contentKind) : palette.accent,
    part: palette.muted,
    rest: palette.lineStrong,
  };
  const draw = (pointed: number | null) => {
    const column = pointed === null ? null : Math.round(pointed * (width - 1));
    const row = timeRow(
      width,
      formatTimestamp(position),
      left,
      column === null || pointed === null
        ? null
        : { column, text: formatTimestamp(pointed * duration) },
    );
    let at = 0;
    return (
      <>
        <Text wrap="truncate">
          <Text bold color={palette.text}>
            {row.left}
          </Text>
          <Text bold color={palette.accent}>
            {row.mark}
          </Text>
          <Text color={palette.muted}>{row.right}</Text>
        </Text>
        <Text wrap="truncate">
          {line.runs.map((run) => {
            const from = at;
            at += run.columns;
            const cells = LINE[run.kind].repeat(run.columns);
            const mark = column !== null && column >= from && column < at ? column - from : null;
            if (mark === null)
              return (
                <Text key={from} color={colors[run.kind]}>
                  {cells}
                </Text>
              );
            return (
              <Text key={from} color={colors[run.kind]}>
                {cells.slice(0, mark)}
                <Text bold color={palette.accent}>
                  ┃
                </Text>
                {cells.slice(mark + 1)}
              </Text>
            );
          })}
        </Text>
      </>
    );
  };
  return (
    <Box flexDirection="column" flexShrink={0}>
      <MouseRail
        id="playback:timeline"
        active={Boolean(onGo) && !covered}
        onPick={(share) => onGo?.(share * duration)}
        render={draw}
      />
      {line.labels && width >= 50 ? <Text color={palette.muted}>{line.labels}</Text> : null}
    </Box>
  );
}
