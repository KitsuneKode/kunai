// One thing to choose, on one row
//
// The mark, the highlight and the order of the words are the same in every
// menu, so a row reads the same way on each page that has one.

import { Box, Text } from "ink";
import React from "react";

import { plainModeEnabled } from "../plain-mode";
import { measureColumns, sanitizeTerminalText, truncateLine } from "../shell-text";
import { palette } from "../shell-theme";

/** Past this a value at the end of the row is too far from its name to follow. */
export const STAGE_ROW_MAX = 96;

/** What fits where, once the end of the row has taken what it needs. */
export function layoutStageRow(input: {
  readonly width: number;
  readonly label: string;
  readonly detail?: string;
  readonly end?: string;
  readonly labelColumns?: number;
}): {
  readonly label: string;
  readonly detail: string;
  readonly gap: string;
  readonly end: string;
} {
  // Two for the mark, one so nothing touches the edge of the highlight.
  const inner = Math.max(1, input.width - 3);
  const end = truncateLine(sanitizeTerminalText(input.end ?? ""), Math.floor(inner * 0.6));
  const endColumns = end ? measureColumns(end) + 2 : 0;
  const room = Math.max(1, inner - endColumns);
  const name = sanitizeTerminalText(input.label);
  const column = input.labelColumns ? Math.min(input.labelColumns, room) : 0;
  const cut = truncateLine(name, column || room);
  const label = cut + " ".repeat(Math.max(0, column - measureColumns(cut)));
  const left = room - measureColumns(label) - 2;
  const said = sanitizeTerminalText(input.detail ?? "");
  const detail = said && left >= 6 ? truncateLine(said, left) : "";
  const used = measureColumns(label) + (detail ? measureColumns(detail) + 2 : 0);
  return { label, detail, gap: " ".repeat(Math.max(0, inner - used - measureColumns(end))), end };
}

/** The letters that were typed, picked out of the name they matched. */
function MarkedLabel({
  text,
  marks,
}: {
  readonly text: string;
  readonly marks: readonly (readonly [number, number])[];
}) {
  const parts: { readonly at: number; readonly text: string; readonly hit: boolean }[] = [];
  let at = 0;
  for (const [start, end] of marks) {
    const stop = Math.min(end, text.length);
    if (stop <= start) continue;
    if (start > at) parts.push({ at, text: text.slice(at, start), hit: false });
    parts.push({ at: start, text: text.slice(start, stop), hit: true });
    at = stop;
  }
  if (at < text.length) parts.push({ at, text: text.slice(at), hit: false });
  return (
    <>
      {parts.map((part) => (
        <Text key={part.at} color={part.hit ? palette.accent : undefined}>
          {part.text}
        </Text>
      ))}
    </>
  );
}

export const StageRow = React.memo(function StageRow({
  selected,
  width,
  label,
  detail,
  end,
  labelColumns,
  marks,
  chips,
  labelColor,
  endColor,
  quiet = false,
}: {
  readonly selected: boolean;
  readonly width: number;
  readonly label: string;
  readonly detail?: string;
  /** Kept whole, against the right edge. */
  readonly end?: string;
  /** Give every name on the page the same column, so the details line up. */
  readonly labelColumns?: number;
  readonly marks?: readonly (readonly [number, number])[];
  /** Colours to show at the end instead of words. */
  readonly chips?: readonly string[];
  readonly labelColor?: string;
  readonly endColor?: string;
  /** Cannot be used now. */
  readonly quiet?: boolean;
}) {
  if (plainModeEnabled()) {
    const rest = [detail, end].filter(Boolean).join(", ");
    return (
      <Text bold={selected}>
        {`${selected ? "> " : "  "}${sanitizeTerminalText(rest ? `${label}: ${rest}` : label)}`}
      </Text>
    );
  }
  const fit = layoutStageRow({
    width,
    label,
    detail,
    end: chips ? `${end ? `${end}  ` : ""}${"██".repeat(chips.length)}` : end,
    labelColumns,
  });
  return (
    <Box
      width={width}
      flexShrink={0}
      backgroundColor={selected ? palette.surfaceActive : undefined}
    >
      <Text wrap="truncate">
        <Text color={palette.accent}>{selected ? "▌ " : "  "}</Text>
        <Text
          bold={selected && !quiet}
          color={quiet ? palette.muted : (labelColor ?? palette.text)}
        >
          {marks?.length ? <MarkedLabel text={fit.label} marks={marks} /> : fit.label}
        </Text>
        {fit.detail ? <Text color={palette.muted}>{`  ${fit.detail}`}</Text> : null}
        {fit.gap}
        {chips ? (
          <>
            {end ? <Text color={endColor ?? palette.textDim}>{`${end}  `}</Text> : null}
            {chips.map((color) => (
              <Text key={color} color={color}>
                ██
              </Text>
            ))}
          </>
        ) : (
          <Text color={endColor ?? palette.textDim}>{fit.end}</Text>
        )}
      </Text>
    </Box>
  );
});

/** Names a run of rows. */
export function StageGroup({
  name,
  first = false,
}: {
  readonly name: string;
  readonly first?: boolean;
}) {
  return (
    <Box marginTop={first ? 0 : 1} flexShrink={0}>
      <Text color={palette.textDim}>{plainModeEnabled() ? name : `  ${name}`}</Text>
    </Box>
  );
}

/** How much is out of sight, in words. */
export function StageMore({ above, below }: { readonly above: number; readonly below: number }) {
  const text = [above > 0 ? `${above} above` : "", below > 0 ? `${below} more` : ""]
    .filter(Boolean)
    .join(", ");
  return text ? <Text color={palette.muted}>{plainModeEnabled() ? text : `  ${text}`}</Text> : null;
}
