import { Box, Text } from "ink";
import React from "react";

import { plainModeEnabled, selectionPrefix } from "../plain-mode";
import { padColumnsEnd, padColumnsStart, truncateLine } from "../shell-text";
import { palette } from "../shell-theme";
import type { ListRowColumn } from "./ListRow.model";

const MARKER_WIDTH = 2;
const COLUMN_GAP = 1;

function listRowColumnWidths(
  columns: readonly ListRowColumn[],
  rowWidth: number,
  flexColumnIndex: number,
): readonly number[] {
  const flexIndex = flexColumnIndex >= 0 && flexColumnIndex < columns.length ? flexColumnIndex : 0;
  const gapBudget = Math.max(0, columns.length - 1) * COLUMN_GAP;
  const fixedSum = columns.reduce(
    (sum, col, index) => (index === flexIndex ? sum : sum + col.width),
    0,
  );
  const available = rowWidth - MARKER_WIDTH - gapBudget;
  const minFlex = Math.min(8, Math.max(1, available));
  let widths = columns.map((col, index) => (index === flexIndex ? 0 : col.width));

  // If fixed columns leave too little room for the flex column (e.g. narrow
  // 60-col overlays), trim the widest non-flex columns first so the row still
  // fits with a guaranteed one-column gutter between every pair of columns.
  if (available - fixedSum < minFlex) {
    let deficit = minFlex - (available - fixedSum);
    widths = [...widths];
    while (deficit > 0) {
      let widestIdx = -1;
      let widestVal = 4;
      for (let i = 0; i < widths.length; i += 1) {
        if (i !== flexIndex && (widths[i] ?? 0) > widestVal) {
          widestVal = widths[i] ?? 0;
          widestIdx = i;
        }
      }
      if (widestIdx === -1) break;
      widths[widestIdx] = (widths[widestIdx] ?? 0) - 1;
      deficit -= 1;
    }
  }

  const trimmedFixedSum = widths.reduce(
    (sum, w, index) => (index === flexIndex ? sum : sum + w),
    0,
  );
  widths[flexIndex] = Math.max(1, available - trimmedFixedSum);
  return widths;
}

export const ListRow = React.memo(function ListRow({
  selected,
  marker = "▌",
  columns,
  rowWidth,
  flexColumnIndex = 0,
}: {
  readonly selected: boolean;
  readonly marker?: string;
  readonly columns: readonly ListRowColumn[];
  readonly rowWidth: number;
  /** Which column absorbs the leftover row width. Defaults to the first column
   *  (the usual "title leads" layout); set to the title's index when a fixed
   *  column precedes it (e.g. the calendar's time column) so the others stay
   *  aligned and the title — not a fixed column — gets the slack. */
  readonly flexColumnIndex?: number;
}) {
  const plain = plainModeEnabled();
  if (plain) {
    const parts = columns
      .map((col) => col.text.trim())
      .filter((text) => text.length > 0)
      .join(" | ");
    const line = `${selectionPrefix(selected, true)}${parts}`;
    return (
      <Box>
        <Text color={selected ? palette.text : palette.textDim} bold={selected}>
          {truncateLine(line, Math.max(12, rowWidth))}
        </Text>
      </Box>
    );
  }

  const columnWidths = listRowColumnWidths(columns, rowWidth, flexColumnIndex);

  return (
    <Box
      width={rowWidth}
      backgroundColor={selected ? palette.accentFill : undefined}
      flexDirection="row"
      overflow="hidden"
    >
      <Text color={selected ? palette.accent : palette.dim}>{selected ? `${marker} ` : "  "}</Text>
      {columns.map((col, index) => {
        const width = columnWidths[index] ?? col.width;
        const clipped = truncateLine(col.text, width);
        const padded =
          col.align === "right" ? padColumnsStart(clipped, width) : padColumnsEnd(clipped, width);
        return (
          <Box
            key={`${col.align ?? "left"}:${col.width}:${col.text}`}
            width={width}
            marginRight={index < columns.length - 1 ? COLUMN_GAP : 0}
            flexShrink={0}
            overflow="hidden"
          >
            <Text
              wrap="truncate"
              color={col.color ?? (selected ? palette.text : palette.textDim)}
              bold={selected && index === flexColumnIndex}
              inverse={selected && palette.accentFill === ""}
              dimColor={col.dim ?? !selected}
            >
              {padded}
            </Text>
          </Box>
        );
      })}
    </Box>
  );
});
