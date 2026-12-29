import { getLineEditorViewport, splitCursor } from "@/app-shell/line-editor";
import type { LocalTitleEntry, LocalTitleMatch } from "@/domain/palette/local-title-index";
import { Box, Text } from "ink";
import React from "react";

import type { ResolvedAppCommand } from "./commands";
import { MouseTarget } from "./mouse/MouseRegions";
import { buildPaletteRows, type PaletteRankedRow } from "./palette-ranking";
import { plainModeEnabled } from "./plain-mode";
import {
  COMMAND_GROUP_LABELS,
  CONTEXT_COMMAND_IDS,
  getPlaybackCommandPaletteMaxVisible,
} from "./shell-command-model";
import { getWindowStart, measureColumns, truncateLine } from "./shell-text";
import { onAccent, palette } from "./shell-theme";
import { PRESS, StageKeyRow, type StageKey } from "./stage/stage-parts";
import { STAGE_ROW_MAX, StageGroup, StageMore, StageRow } from "./stage/stage-row";
import { useShellDimensions } from "./use-viewport-policy";

export function LineEditorText({
  value,
  cursor,
  focused,
  placeholder,
  maxWidth,
  ghostSuffix,
}: {
  value: string;
  cursor: number;
  focused: boolean;
  placeholder?: string;
  maxWidth?: number;
  /** Dim type-ahead completion rendered after the cursor at end-of-line. */
  ghostSuffix?: string;
}) {
  const atEndFocused = focused && !plainModeEnabled() && cursor >= value.length;
  const viewportWidth =
    maxWidth === undefined ? undefined : atEndFocused ? Math.max(1, maxWidth - 1) : maxWidth;
  const viewport = getLineEditorViewport(value, cursor, viewportWidth);
  const visiblePlaceholder =
    placeholder && maxWidth ? truncateLine(placeholder, Math.max(1, maxWidth - 1)) : placeholder;

  if (!focused) {
    const displayValue =
      value.length > 0 && maxWidth ? truncateLine(value, Math.max(1, maxWidth)) : value;
    return displayValue.length > 0 ? (
      <Text color={palette.text}>{displayValue}</Text>
    ) : (
      <Text color={palette.dim}>{visiblePlaceholder ?? ""}</Text>
    );
  }

  if (value.length === 0) {
    if (plainModeEnabled()) {
      return <Text color={palette.dim}>{visiblePlaceholder ?? ""}</Text>;
    }
    return (
      <>
        <Text {...onAccent()}> </Text>
        {visiblePlaceholder ? <Text color={palette.dim}>{visiblePlaceholder}</Text> : null}
      </>
    );
  }

  if (plainModeEnabled()) {
    return <Text color={palette.text}>{viewport.value}</Text>;
  }

  const { before, cursorChar, after } = splitCursor(viewport.value, viewport.cursor);
  const visibleCursor = cursorChar.length > 0 ? cursorChar : " ";
  // Ghost completion only trails an end-of-line cursor — never mid-text.
  const atEnd = after.length === 0 && cursorChar.length === 0;
  const ghostWidth =
    maxWidth === undefined ? undefined : Math.max(0, maxWidth - measureColumns(before) - 1);
  const ghost = atEnd && ghostSuffix ? ghostSuffix : "";
  const visibleGhost =
    ghostWidth === undefined ? ghost : truncateLine(ghost, Math.max(0, ghostWidth));

  return (
    <>
      <Text color={palette.text}>{before}</Text>
      <Text {...onAccent()}>{visibleCursor}</Text>
      <Text color={palette.text}>{after}</Text>
      {visibleGhost ? <Text color={palette.dim}>{visibleGhost}</Text> : null}
    </>
  );
}

/**
 * Overlay shells render CommandPalette through ~10 per-overlay call sites that
 * all share one useShellInput — this context hands titleMatches to every site
 * without threading a prop through each overlay component. An explicit prop
 * wins over the context value.
 */
const PaletteTitleMatchesContext = React.createContext<readonly LocalTitleMatch[] | null>(null);

export function PaletteTitleMatchesProvider({
  matches,
  children,
}: {
  readonly matches: readonly LocalTitleMatch[];
  readonly children: React.ReactNode;
}) {
  return (
    <PaletteTitleMatchesContext.Provider value={matches}>
      {children}
    </PaletteTitleMatchesContext.Provider>
  );
}

export type PalettePointerActions = {
  readonly select: (index: number) => void;
  readonly activate: (index: number) => void;
  readonly close: () => void;
};
export const PalettePointerContext = React.createContext<PalettePointerActions | null>(null);

function paletteTitleKind(entry: LocalTitleEntry): string {
  if (entry.mediaKind === "video") return "YouTube";
  if (entry.mediaKind === "anime") return "Anime";
  return entry.contentType === "movie" ? "Film" : "Series";
}

/** Names are short; the words after them get what is left. */
const PALETTE_NAME_COLUMNS = 22;

export function CommandPalette({
  input,
  pointer: pointerProp,
  cursor = input.length,
  commands,
  titleMatches: titleMatchesProp,
  highlightedIndex,
  maxVisible: maxVisibleProp,
  width: widthProp,
  catalogSearch = false,
  catalogSearchOffline = false,
}: {
  input: string;
  pointer?: PalettePointerActions;
  cursor?: number;
  commands: readonly ResolvedAppCommand[];
  /** Local title matches — ranked with commands as JUMP TO rows. */
  titleMatches?: readonly LocalTitleMatch[];
  highlightedIndex: number;
  maxVisible?: number;
  width?: number;
  /** Append the catalog-search escape hatch when no prefix match exists. */
  catalogSearch?: boolean;
  /** Show the escape hatch but explain that catalog search is offline-disabled. */
  catalogSearchOffline?: boolean;
}) {
  const pointerContext = React.useContext(PalettePointerContext);
  const pointer = pointerProp ?? pointerContext;
  const contextTitleMatches = React.useContext(PaletteTitleMatchesContext);
  const titleMatches = titleMatchesProp ?? contextTitleMatches ?? [];
  const { cols: shellColumns, rows: terminalRows } = useShellDimensions();
  const shellWidth = Math.max(28, widthProp ?? shellColumns);
  const maxVisible = maxVisibleProp ?? getPlaybackCommandPaletteMaxVisible(terminalRows);
  const rows = buildPaletteRows(input, commands, titleMatches, {
    catalogSearch,
    offline: catalogSearchOffline,
  });
  const plain = plainModeEnabled();
  const grouped = input.trim().length === 0;
  const width = Math.min(STAGE_ROW_MAX, shellWidth);
  const first = getWindowStart(highlightedIndex, rows.length, maxVisible);
  const shown = rows.slice(first, first + maxVisible);
  const selectedRow = rows[highlightedIndex];

  const step = (direction: "up" | "down") =>
    pointer?.select(
      Math.max(0, Math.min(rows.length - 1, highlightedIndex + (direction === "up" ? -1 : 1))),
    );

  const renderRow = (row: PaletteRankedRow, index: number) => {
    const selected = index === highlightedIndex;
    const view = paletteRowView(row, selected);
    return (
      <MouseTarget
        key={view.id}
        id={view.id}
        lift
        flexShrink={0}
        active={Boolean(pointer)}
        onHover={row.kind === "command" ? undefined : () => pointer?.select(index)}
        onClick={() =>
          selected && view.usable ? pointer?.activate(index) : pointer?.select(index)
        }
        onWheel={step}
      >
        <StageRow
          selected={selected}
          width={width}
          label={view.name}
          labelColumns={row.kind === "command" ? PALETTE_NAME_COLUMNS : undefined}
          marks={row.kind === "title" ? row.match.ranges : undefined}
          detail={view.detail}
          end={view.end}
          quiet={!view.usable}
        />
      </MouseTarget>
    );
  };

  const body: React.ReactNode[] = [];
  let group: string | null = null;
  for (const [offset, row] of shown.entries()) {
    const index = first + offset;
    const name = paletteGroupOf(row, grouped);
    if (name !== group && (grouped || rows.some((other) => other.kind === "title"))) {
      body.push(
        <StageGroup key={`group:${name}:${index}`} name={name} first={body.length === 0} />,
      );
    }
    group = name;
    body.push(renderRow(row, index));
  }
  if (body.length === 0) {
    body.push(
      <Text key="none" color={palette.muted}>
        {`No command called ${input.trim()}`}
      </Text>,
    );
  }

  const verb =
    selectedRow?.kind === "title" ? "open" : selectedRow?.kind === "search" ? "search" : "run";
  const keys: readonly StageKey[] = [
    ...(selectedRow ? [{ key: "Enter", label: verb, press: PRESS.enter }] : []),
    ...(selectedRow?.kind === "command"
      ? [{ key: "Tab", label: "fill in", press: PRESS.tab }]
      : []),
    { key: "Esc", label: "back", press: PRESS.escape },
  ];

  return (
    <Box flexDirection="column" width={shellWidth} flexGrow={1} flexShrink={0}>
      {plain ? (
        <Text bold>{`Commands (focused): /${input}`}</Text>
      ) : (
        <Box flexShrink={0}>
          <Text bold color={palette.accent}>
            /
          </Text>
          <LineEditorText
            value={input}
            cursor={cursor}
            focused
            placeholder="Type a command"
            maxWidth={Math.max(8, width - 2)}
          />
        </Box>
      )}
      <Box flexDirection="column" marginTop={plain ? 0 : 1} flexShrink={0}>
        {body}
        <StageMore above={first} below={rows.length - first - shown.length} />
      </Box>
      <Box flexGrow={1} />
      <Box marginTop={1} flexShrink={0}>
        <StageKeyRow keys={keys} width={width} active={Boolean(pointer)} />
      </Box>
    </Box>
  );
}

function paletteGroupOf(row: PaletteRankedRow, grouped: boolean): string {
  if (row.kind === "title") return "Your titles";
  if (row.kind === "search") return "Search";
  if (!grouped) return "Commands";
  return CONTEXT_COMMAND_IDS.has(row.command.id)
    ? COMMAND_GROUP_LABELS.context
    : COMMAND_GROUP_LABELS.global;
}

function paletteRowView(
  row: PaletteRankedRow,
  selected: boolean,
): {
  readonly id: string;
  readonly name: string;
  readonly detail?: string;
  readonly end?: string;
  readonly usable: boolean;
} {
  if (row.kind === "title") {
    const { entry } = row.match;
    return {
      id: `palette:title:${entry.source}:${entry.titleId}`,
      name: entry.title,
      detail: entry.detail,
      end: paletteTitleKind(entry),
      usable: true,
    };
  }
  if (row.kind === "search") {
    return {
      id: "palette:search-catalog",
      name: `Search for "${row.query}"`,
      detail: selected ? row.disabledReason : undefined,
      usable: !row.disabledReason,
    };
  }
  const { command } = row;
  return {
    id: `palette:command:${command.id}`,
    name: `/${command.aliases[0] ?? command.id}`,
    // Why not matters more than what it does, once it cannot be done.
    detail: command.enabled ? command.description : (command.reason ?? "Not available here"),
    usable: command.enabled,
  };
}
