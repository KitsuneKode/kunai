// The top of a playback screen: what this is about, large, with one line under it

import { Box, Text } from "ink";
import React from "react";

import { truncateLine } from "../shell-text";
import { palette } from "../shell-theme";
import { StageTitle } from "./stage-title";

/** Rows left empty above the title. */
export function stageHeadroom(rows: number, share = 0.12): number {
  return rows < 24 ? 0 : Math.floor(rows * share);
}

export function StageHead({
  above,
  title,
  line,
  width,
  size,
}: {
  /** The title this belongs to, when the large line is something else. */
  readonly above?: string;
  readonly title: string;
  readonly line?: string;
  readonly width: number;
  readonly size: 1 | 2 | 3;
}) {
  return (
    <Box flexDirection="column" flexShrink={0}>
      {above ? (
        <Text bold color={palette.textDim}>
          {truncateLine(above, width)}
        </Text>
      ) : null}
      <StageTitle title={title} width={width} size={size} />
      {line ? <Text color={palette.textDim}>{truncateLine(line, width)}</Text> : null}
    </Box>
  );
}
