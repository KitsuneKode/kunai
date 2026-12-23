// A list of things to pick one of
//
// The pickers and the menus inside Settings are the same page, so they are
// the same rows.

import { hasCurrentLabel, stripCurrentLabel } from "@/domain/current-label";
import { Box } from "ink";
import React from "react";

import { MouseTarget } from "../mouse/MouseRegions";
import { getWindowStart, measureColumns } from "../shell-text";
import { palette } from "../shell-theme";
import { StageAside, type StagePageSpace } from "./stage-page";
import { layoutStageRow, STAGE_ROW_MAX, StageMore, StageRow } from "./stage-row";

export type StageChoice = {
  readonly label: string;
  readonly detail?: string;
  /** The detail names the group a row is in, so a run of rows says it once. */
  readonly grouped?: boolean;
  readonly previewImageUrl?: string;
  readonly chips?: readonly string[];
  readonly disabled?: boolean;
  readonly destructive?: boolean;
};

/** Names share a column when every one of them leaves room for its detail. */
export function choiceColumns(choices: readonly StageChoice[], width: number): number | undefined {
  if (!choices.some((choice) => choice.detail)) return undefined;
  const widest = Math.max(
    ...choices.map((choice) => measureColumns(stripCurrentLabel(choice.label))),
  );
  return widest <= Math.floor(width * 0.45) ? widest : undefined;
}

/** A panel beside the rows, only when a row cannot say it all itself. */
export function choicesNeedAside(choices: readonly StageChoice[], space: StagePageSpace): boolean {
  if (!space.split) return false;
  const width = Math.min(space.width, STAGE_ROW_MAX);
  const labelColumns = choiceColumns(choices, width);
  return choices.some(
    (choice) =>
      choice.previewImageUrl !== undefined ||
      (choice.detail !== undefined &&
        layoutStageRow({
          width,
          label: stripCurrentLabel(choice.label),
          detail: choice.detail,
          end: choice.chips ? "██".repeat(choice.chips.length) : undefined,
          labelColumns,
        }).detail !== choice.detail),
  );
}

export function StageChoices<T extends StageChoice>({
  choices,
  index,
  space,
  rows,
  beside = false,
  ends,
  endColorOf,
  id,
  keyOf,
  active = true,
  onPick,
  onMove,
  children,
}: {
  readonly choices: readonly T[];
  readonly index: number;
  readonly space: Pick<StagePageSpace, "width" | "listWidth" | "sideWidth" | "rows">;
  /** Rows the list may take, its "more" line included. */
  readonly rows: number;
  readonly beside?: boolean;
  /** What stands at the end of a row, such as the number that picks it. */
  readonly ends?: (index: number, choice: T) => string | undefined;
  readonly endColorOf?: (choice: T) => string | undefined;
  readonly id: string;
  readonly keyOf: (choice: T, index: number) => string;
  readonly active?: boolean;
  /** A click: the first brings a row into focus, the second runs it. */
  readonly onPick?: (index: number) => void;
  readonly onMove?: (index: number) => void;
  /** Goes under the words in the side panel. */
  readonly children?: React.ReactNode;
}) {
  const width = Math.min(beside ? space.listWidth : space.width, STAGE_ROW_MAX);
  const labelColumns = beside ? undefined : choiceColumns(choices, width);
  const visible = choices.length > rows ? Math.max(1, rows - 1) : rows;
  const first = getWindowStart(index, choices.length, visible);
  const shown = choices.slice(first, first + visible);
  const focused = choices[index];
  return (
    <Box justifyContent="space-between" overflow="hidden" flexShrink={0}>
      <Box flexDirection="column" width={width} flexShrink={0}>
        {shown.map((choice, offset) => {
          const at = first + offset;
          const current = hasCurrentLabel(choice.label);
          const said = ends?.(at, choice);
          const above = shown[offset - 1];
          const repeats = choice.grouped === true && above?.detail === choice.detail;
          const inUse = current && (endColorOf === undefined || !said);
          return (
            <MouseTarget
              key={keyOf(choice, at)}
              id={`${id}:${keyOf(choice, at)}`}
              lift
              active={active && onPick !== undefined}
              flexShrink={0}
              onClick={() => onPick?.(at)}
              onWheel={(direction) =>
                onMove?.(
                  Math.max(0, Math.min(choices.length - 1, index + (direction === "up" ? -1 : 1))),
                )
              }
            >
              <StageRow
                selected={at === index}
                width={width}
                label={stripCurrentLabel(choice.label)}
                labelColor={
                  choice.destructive ? palette.warn : current && !inUse ? palette.accent : undefined
                }
                // The panel says it in full, right beside the row.
                detail={beside || repeats ? undefined : choice.detail}
                end={inUse ? "In use" : said}
                chips={choice.chips}
                labelColumns={labelColumns}
                quiet={choice.disabled}
                endColor={inUse ? palette.accent : endColorOf?.(choice)}
              />
            </MouseTarget>
          );
        })}
        <StageMore above={first} below={choices.length - first - shown.length} />
      </Box>
      {beside && focused ? (
        <StageAside
          title={stripCurrentLabel(focused.label)}
          text={focused.detail}
          width={space.sideWidth}
          rows={space.rows}
        >
          {children}
        </StageAside>
      ) : null}
    </Box>
  );
}
