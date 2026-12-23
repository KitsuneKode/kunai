// Suggestions under the search box, while a title is being typed
//
// Pure render: scoring, order and visibility belong to the suggestion engine.

import type { ScoredSuggestion, SuggestionBandModel } from "@/domain/search/suggestion-engine";
import { Box, Text } from "ink";
import React from "react";

import { MouseTarget } from "./mouse/MouseRegions";
import { plainModeEnabled, selectionPrefix } from "./plain-mode";
import { measureColumns, sanitizeTerminalText, truncateLine } from "./shell-text";
import { palette } from "./shell-theme";

const GRAPHEMES = new Intl.Segmenter(undefined, { granularity: "grapheme" });
const MARKER_WIDTH = 2;
const SKELETON_WIDTHS = [18, 26, 12] as const;

type TitleSegment = {
  readonly text: string;
  readonly matched: boolean;
  /** Code-point offset where the run starts — stable React key material. */
  readonly start: number;
};

/**
 * Split `title` into matched/unmatched runs for the accent highlight, truncated
 * to `widthBudget` columns with an ellipsis. `matchIndices` are code-point
 * indices into the original title (the scorer maps normalized matches back).
 */
function titleSegments(
  title: string,
  matchIndices: readonly number[],
  widthBudget: number,
): readonly TitleSegment[] {
  // Truncate complete graphemes before painting scorer code-point matches.
  const clean = sanitizeTerminalText(title);
  const display = truncateLine(clean, widthBudget);
  const matched = clean === title ? new Set(matchIndices) : new Set<number>();
  const segments: { text: string; matched: boolean; start: number }[] = [];
  let offset = 0;
  for (const { segment: char } of GRAPHEMES.segment(display)) {
    const i = offset;
    offset += Array.from(char).length;
    const isMatch = Array.from(char).some((_, index) => matched.has(i + index));
    const last = segments[segments.length - 1];
    if (last && last.matched === isMatch) last.text += char;
    else segments.push({ text: char, matched: isMatch, start: i });
  }
  return segments;
}

function SuggestionRow<TValue>({
  item,
  selected,
  rowWidth,
}: {
  readonly item: ScoredSuggestion<TValue>;
  readonly selected: boolean;
  readonly rowWidth: number;
}) {
  const { suggestion } = item;
  const badge = suggestion.badge?.trim() ?? "";
  const meta = suggestion.meta?.trim() ?? "";
  const rightText = [meta, badge].filter(Boolean).join("  ");
  const plain = plainModeEnabled();
  if (plain) {
    const suffix = rightText ? ` — ${rightText}` : "";
    return (
      <Text color={selected ? palette.text : palette.textDim} bold={selected}>
        {truncateLine(
          `${selectionPrefix(selected, true)}${sanitizeTerminalText(suggestion.title)}${suffix}`,
          rowWidth,
        )}
      </Text>
    );
  }
  const rightWidth =
    rightText.length > 0 ? Math.min(measureColumns(rightText), Math.floor(rowWidth * 0.55)) : 0;
  const titleBudget = Math.max(1, rowWidth - MARKER_WIDTH - (rightWidth > 0 ? rightWidth + 2 : 0));

  return (
    <Box
      width={rowWidth}
      backgroundColor={selected ? palette.surfaceActive : undefined}
      flexDirection="row"
      overflow="hidden"
    >
      <Text color={selected ? palette.accent : palette.dim}>{selected ? "▌ " : "  "}</Text>
      <Box width={titleBudget} overflow="hidden">
        <Text wrap="truncate">
          {titleSegments(suggestion.title, item.matchIndices, titleBudget).map((segment) => (
            <Text
              key={segment.start}
              color={segment.matched ? palette.accent : palette.text}
              bold={selected}
            >
              {segment.text}
            </Text>
          ))}
        </Text>
      </Box>
      {rightWidth > 0 ? (
        <Box width={rightWidth + 2} justifyContent="flex-end">
          <Text wrap="truncate" color={palette.muted}>
            {truncateLine(rightText, rightWidth)}
          </Text>
        </Box>
      ) : null}
    </Box>
  );
}

/** Rows the band takes. Nothing to pick and nothing coming means no band. */
export function getSuggestionBandRowCount<TValue>(
  model: SuggestionBandModel<TValue>,
  maxRows = 9,
): number {
  return Math.min(model.rows.filter((row) => row.kind !== "hint").length, Math.max(1, maxRows));
}

/** The titles and past searches that match what is typed so far. */
export function SearchSuggestionBand<TValue>({
  model,
  selectedIndex = -1,
  width,
  maxRows = 9,
  active = true,
  onHover,
  onPick,
}: {
  readonly model: SuggestionBandModel<TValue>;
  readonly selectedIndex?: number;
  readonly width: number;
  readonly maxRows?: number;
  readonly active?: boolean;
  readonly onHover?: (index: number) => void;
  readonly onPick?: (item: ScoredSuggestion<TValue>) => void;
}) {
  const capacity = getSuggestionBandRowCount(model, maxRows);
  if (capacity === 0) return null;
  const rows = model.rows.filter((row) => row.kind !== "hint");
  const selected = model.items[selectedIndex]?.suggestion;
  const selectedRow = selected
    ? rows.findIndex((row) => row.kind === "item" && row.item.suggestion === selected)
    : -1;
  const start = Math.min(Math.max(0, selectedRow - capacity + 1), rows.length - capacity);
  const plain = plainModeEnabled();
  return (
    <Box flexDirection="column" flexShrink={0} height={plain ? undefined : capacity} width={width}>
      {rows.slice(start, start + capacity).map((row) => {
        switch (row.kind) {
          case "header":
            return (
              <Text key={`h:${row.label}`} color={palette.muted} wrap="truncate">
                {truncateLine(`  ${row.label}`, width)}
              </Text>
            );
          case "item":
            return (
              <MouseTarget
                key={`i:${row.item.suggestion.id}`}
                id={`suggestion:${row.item.suggestion.id}`}
                active={active && onPick !== undefined}
                onHover={() => onHover?.(model.items.indexOf(row.item))}
                onClick={() => onPick?.(row.item)}
              >
                <SuggestionRow
                  item={row.item}
                  selected={row.item.suggestion === selected}
                  rowWidth={width}
                />
              </MouseTarget>
            );
          case "skeleton":
            return (
              <Text key={`s:${row.skeletonIndex}`} color={palette.lineStrong} wrap="truncate">
                {plain
                  ? "  Loading suggestions..."
                  : `  ${"━".repeat(SKELETON_WIDTHS[row.skeletonIndex % SKELETON_WIDTHS.length] ?? 18)}`}
              </Text>
            );
        }
      })}
    </Box>
  );
}
