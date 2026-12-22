// A full-screen page that asks or tells one thing
//
// Title on top, a few lines under it, keys at the bottom: the same places
// browse uses, so nothing jumps when one of these takes over.

import { wrapText } from "@/domain/text-display";
import { Box, Text } from "ink";
import React from "react";

import { palette } from "../shell-theme";
import { useViewportPolicy } from "../use-viewport-policy";
import { StageKeyRow, stageMargin, type StageKey } from "./stage-parts";
import { useStageMounted } from "./stage-store";
import { StageTitle } from "./stage-title";

/** A paragraph as the rows it takes, so a page can count them before drawing. */
export function noteLines(text: string, width: number): readonly string[] {
  return wrapText(text, Math.max(1, width), 6);
}

export function StageNote({ text, width }: { readonly text: string; readonly width: number }) {
  return (
    <Box flexDirection="column" flexShrink={0}>
      {noteLines(text, width).map((line) => (
        <Text key={line} color={palette.muted}>
          {line}
        </Text>
      ))}
    </Box>
  );
}

export function StageScreen({
  title,
  keys,
  lines,
  children,
}: {
  readonly title: string;
  readonly keys: readonly StageKey[];
  /**
   * Rows the body takes at this width when it is not roomy. Space above and
   * between is only given out once every one of them fits: a page that is too
   * tall does not scroll, it drops rows.
   */
  readonly lines: (width: number) => number;
  /** Receives the columns between the side margins. */
  readonly children: (space: {
    readonly width: number;
    readonly roomy: boolean;
    /** The rows do not all fit even without space between them. */
    readonly tight: boolean;
  }) => React.ReactNode;
}) {
  const viewport = useViewportPolicy("browse");
  const margin = stageMargin(viewport.columns);
  const width = Math.max(20, viewport.columns - 2 - margin * 2);
  const spare = viewport.rows - lines(width) - 3;
  const roomy = spare >= 6;
  const above = roomy ? Math.min(spare - 5, Math.floor(viewport.rows / 6)) : 0;
  useStageMounted(true);
  return (
    <Box flexDirection="column" flexGrow={1} paddingX={margin} overflow="hidden">
      <Box height={above} flexShrink={0} />
      <StageTitle title={title} width={width} size={2} />
      <Box flexDirection="column" flexGrow={1} marginTop={roomy ? 1 : 0} overflow="hidden">
        {children({ width, roomy, tight: spare < 0 })}
      </Box>
      <StageKeyRow keys={keys} width={width} />
    </Box>
  );
}
