// One row: what it is, then where you are with it

import { Box, Text } from "ink";
import React from "react";

import { plainModeEnabled } from "../plain-mode";
import { measureColumns, sanitizeTerminalText, truncateLine } from "../shell-text";
import { contentTintColor, palette } from "../shell-theme";
import type { ListRow, ListTone } from "./list-model";

const BAR_COLUMNS = 10;

export function toneColor(tone: ListTone | undefined): string {
  if (tone === "new") return palette.info;
  if (tone === "done") return palette.ok;
  if (tone === "warn") return palette.warn;
  if (tone === "danger") return palette.dangerText;
  return palette.textDim;
}

function Bar({ share, color }: { readonly share: number; readonly color: string }) {
  const filled = Math.max(0, Math.min(BAR_COLUMNS, Math.round(share * BAR_COLUMNS)));
  return (
    <>
      <Text color={color}>{"━".repeat(filled)}</Text>
      <Text color={palette.lineStrong}>{"─".repeat(BAR_COLUMNS - filled)}</Text>
    </>
  );
}

export function ListRowLine({
  row,
  selected,
  width,
  held = false,
}: {
  readonly row: ListRow;
  readonly selected: boolean;
  readonly width: number;
  /** Being dragged. */
  readonly held?: boolean;
}) {
  const plain = plainModeEnabled();
  const mark = selected ? (plain ? "> " : "▌ ") : "  ";
  const title = sanitizeTerminalText(row.title);
  const part = row.part ? `  ${row.part}` : "";
  // One column after it, so it does not touch the edge of the highlight.
  const end = row.end ? `  ${row.end} ` : "";
  const room = Math.max(4, width - 2 - measureColumns(part) - measureColumns(end));
  const name = truncateLine(title, room);
  const pad = " ".repeat(Math.max(0, room - measureColumns(name)));
  const share = row.progress;
  const bar = share !== undefined && !plain;
  const facts = sanitizeTerminalText(
    [row.facts, plain && share !== undefined ? `${Math.round(share * 100)}%` : ""]
      .filter(Boolean)
      .join(", "),
  );
  const kind = row.kind?.label ?? "";
  const tint = row.kind ? contentTintColor(row.kind.tint) : palette.accent;
  const factsRoom = width - 2 - (bar ? BAR_COLUMNS + 3 : 0);
  const kindWidth = kind ? measureColumns(kind) + 2 : 0;
  const shownFacts = facts ? truncateLine(facts, Math.max(4, factsRoom - kindWidth)) : "";
  const factsPad = bar
    ? " ".repeat(Math.max(0, factsRoom - kindWidth - measureColumns(shownFacts)))
    : "";
  const ground =
    selected && !plain ? (held ? palette.accentFill : palette.surfaceActive) : undefined;
  return (
    <>
      <Box width={width} backgroundColor={ground}>
        <Text wrap="truncate" color={palette.muted}>
          <Text color={tint}>{mark}</Text>
          <Text bold={!row.quiet || selected} color={row.quiet ? palette.textDim : palette.text}>
            {name}
          </Text>
          <Text color={row.quiet ? palette.muted : palette.textDim}>{part}</Text>
          {pad}
          {end}
        </Text>
      </Box>
      <Box width={width} backgroundColor={ground}>
        <Text wrap="truncate" color={row.quiet && !row.tone ? palette.muted : toneColor(row.tone)}>
          <Text color={tint}>{mark}</Text>
          {row.kind ? <Text color={row.quiet ? palette.muted : tint}>{kind}</Text> : null}
          {kind && shownFacts ? "  " : ""}
          {shownFacts}
          {factsPad}
          {bar ? "  " : ""}
          {bar ? <Bar share={share} color={tint} /> : null}
          {bar ? " " : ""}
        </Text>
      </Box>
    </>
  );
}
