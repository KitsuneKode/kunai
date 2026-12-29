import {
  filterChoiceState,
  type FilterChoice,
  type FilterChoiceState,
  type FilterGroup,
} from "@/domain/search/filter-catalog";
import type { FilterState } from "@/domain/search/SearchIntent";
import { Box, Text } from "ink";
import React from "react";

import { MouseTarget } from "../mouse/MouseRegions";
import { measureColumns, sanitizeTerminalText, truncateLine } from "../shell-text";
import { palette } from "../shell-theme";
import { StageMore, StageRow } from "../stage/stage-row";
import { stageWindow } from "../stage/stage-window";
import { choiceDisplayLabel, type FilterPanelMatch } from "./filter-panel-state";

type ChoiceMark = { readonly glyph: string; readonly color?: string };

function choiceMark(state: FilterChoiceState, plain: boolean): ChoiceMark {
  if (plain) return { glyph: "" };
  if (state === "on") return { glyph: "✓ ", color: palette.ok };
  if (state === "not") return { glyph: "✕ ", color: palette.dangerText };
  return { glyph: "  " };
}

function plainChoiceText(choice: FilterChoice, state: FilterChoiceState): string {
  const label = sanitizeTerminalText(choiceDisplayLabel(choice, state));
  return state === "on" ? `${label} (on)` : label;
}

export function ChoiceCell({
  choice,
  state,
  selected,
  width,
  plain,
}: {
  readonly choice: FilterChoice;
  readonly state: FilterChoiceState;
  readonly selected: boolean;
  readonly width: number;
  readonly plain: boolean;
}) {
  if (plain) {
    const prefix = selected ? "> " : "  ";
    return (
      <Text bold={selected} wrap="truncate">
        {truncateLine(`${prefix}${plainChoiceText(choice, state)}`, width)}
      </Text>
    );
  }
  const label = sanitizeTerminalText(choiceDisplayLabel(choice, state));
  const mark = choiceMark(state, false);
  // 2 cols for focus marker + 2 cols for state mark + 1 trailing pad.
  const labelRoom = Math.max(1, width - 5);
  const cut = truncateLine(label, labelRoom);
  const pad = " ".repeat(Math.max(0, width - 4 - measureColumns(cut)));
  const labelColor = state === "not" ? palette.dangerText : palette.text;
  return (
    <Box
      width={width}
      flexShrink={0}
      backgroundColor={selected ? palette.surfaceActive : undefined}
    >
      <Text wrap="truncate">
        <Text color={palette.accent}>{selected ? "▌ " : "  "}</Text>
        <Text color={mark.color}>{mark.glyph}</Text>
        <Text bold={selected || state !== "off"} color={labelColor}>
          {cut}
        </Text>
        {pad}
      </Text>
    </Box>
  );
}

export function FilterMatchList({
  matches,
  matchIndex,
  typed,
  draft,
  width,
  bodyRows,
  plain,
  pointerActive,
  onPickNarrow,
  onToggleChoice,
  onWheel,
}: {
  readonly matches: readonly FilterPanelMatch[];
  readonly matchIndex: number;
  readonly typed: string;
  readonly draft: FilterState;
  readonly width: number;
  readonly bodyRows: number;
  readonly plain: boolean;
  readonly pointerActive: boolean;
  readonly onPickNarrow: (text: string) => void;
  readonly onToggleChoice: (index: number, group: FilterGroup, choiceId: string) => void;
  readonly onWheel: (direction: "up" | "down") => void;
}) {
  if (matches.length === 0) {
    return (
      <Text color={palette.muted} wrap="truncate">
        {truncateLine(`No filter matches "${typed.trim()}"`, width)}
      </Text>
    );
  }
  const listBudget = matches.length > bodyRows ? Math.max(1, bodyRows - 1) : bodyRows;
  const focusRow = Math.max(0, matchIndex);
  const { start, end } = stageWindow(
    matches.map(() => 1),
    focusRow,
    listBudget,
  );

  return (
    <Box flexDirection="column" flexGrow={1}>
      {matches.slice(start, end).map((match, offset) => {
        const at = start + offset;
        const selected = at === matchIndex;
        if (match.kind === "narrow") {
          return (
            <MouseTarget
              key="narrow"
              id="filter-panel:match:narrow"
              lift
              active={pointerActive}
              flexShrink={0}
              onClick={() => onPickNarrow(match.text)}
              onWheel={onWheel}
            >
              <StageRow
                selected={selected}
                width={width}
                label={match.label}
                end="this list"
                endColor={palette.muted}
              />
            </MouseTarget>
          );
        }

        const choiceState = filterChoiceState(draft, match.group.key, match.choice.id);
        const displayLabel = plain
          ? plainChoiceText(match.choice, choiceState)
          : choiceDisplayLabel(match.choice, choiceState);
        const mark = choiceMark(choiceState, plain);
        const shift = choiceState === "not" ? 4 : 0;
        const markOffset = plain ? 0 : 2;
        const shiftedMarks = match.marks?.map(
          ([from, to]) => [from + shift + markOffset, to + shift + markOffset] as const,
        );
        return (
          <MouseTarget
            key={`${match.group.key}:${match.choice.id}`}
            id={`filter-panel:match:${match.group.key}:${match.choice.id}`}
            lift
            active={pointerActive}
            flexShrink={0}
            onClick={() => onToggleChoice(at, match.group, match.choice.id)}
            onWheel={onWheel}
          >
            <StageRow
              selected={selected}
              width={width}
              label={`${mark.glyph}${displayLabel}`}
              labelColor={
                choiceState === "not"
                  ? palette.dangerText
                  : choiceState === "on"
                    ? palette.ok
                    : undefined
              }
              marks={choiceState === "off" ? shiftedMarks : undefined}
              end={match.group.label}
              endColor={palette.muted}
            />
          </MouseTarget>
        );
      })}
      <StageMore above={start} below={matches.length - end} />
    </Box>
  );
}

export function FilterChoiceGrid({
  group,
  draft,
  paneFocused,
  choiceIndex,
  paneWidth,
  gridCols,
  maxRows,
  wide,
  plain,
  pointerActive,
  onClickChoice,
  onWheel,
}: {
  readonly group: FilterGroup;
  readonly draft: FilterState;
  readonly paneFocused: boolean;
  readonly choiceIndex: number;
  readonly paneWidth: number;
  readonly gridCols: number;
  readonly maxRows: number;
  readonly wide: boolean;
  readonly plain: boolean;
  readonly pointerActive: boolean;
  readonly onClickChoice: (index: number, choiceId: string) => void;
  readonly onWheel: (direction: "up" | "down") => void;
}) {
  const totalRows = Math.ceil(group.choices.length / gridCols);
  const selectedRow = Math.floor(choiceIndex / gridCols);
  const listBudget = totalRows > maxRows ? Math.max(1, maxRows - 1) : maxRows;
  const { start, end } = stageWindow(
    Array.from({ length: totalRows }, () => 1),
    selectedRow,
    listBudget,
  );
  const cellWidth =
    gridCols > 1
      ? Math.max(12, Math.floor((paneWidth - (gridCols - 1) * 2) / gridCols))
      : wide
        ? Math.min(paneWidth, 44)
        : paneWidth;

  return (
    <Box flexDirection="column" width={paneWidth} flexShrink={0}>
      {Array.from({ length: end - start }, (_row, rowOffset) => {
        const rowIndex = start + rowOffset;
        return (
          <Box key={rowIndex} flexDirection="row" flexShrink={0}>
            {Array.from({ length: gridCols }, (_col, colIndex) => {
              const index = rowIndex * gridCols + colIndex;
              const choice = group.choices[index];
              if (!choice) return null;
              const choiceState = filterChoiceState(draft, group.key, choice.id);
              const selected = paneFocused && index === choiceIndex;
              return (
                <Box key={choice.id} marginLeft={colIndex > 0 ? 2 : 0} flexShrink={0}>
                  <MouseTarget
                    id={`filter-panel:choice:${group.key}:${choice.id}`}
                    lift
                    active={pointerActive}
                    flexShrink={0}
                    onClick={() => onClickChoice(index, choice.id)}
                    onWheel={onWheel}
                  >
                    <ChoiceCell
                      choice={choice}
                      state={choiceState}
                      selected={selected}
                      width={cellWidth}
                      plain={plain}
                    />
                  </MouseTarget>
                </Box>
              );
            })}
          </Box>
        );
      })}
      <StageMore
        above={start * gridCols}
        below={Math.max(0, group.choices.length - end * gridCols)}
      />
    </Box>
  );
}
