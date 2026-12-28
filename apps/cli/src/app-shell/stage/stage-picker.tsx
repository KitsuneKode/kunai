// Pick one thing from a list about the title in hand: an episode, a season,
// a subtitle track
//
// The same places browse uses: title on top, rows under it, what is selected
// beside them, keys at the bottom. Letters narrow the list.

import type { SessionState } from "@/domain/session/SessionState";
import { countLabel } from "@/domain/text-display";
import { Box, Text } from "ink";
import React from "react";

import { useSettledValue } from "../hooks/use-settled-value";
import { MouseTarget } from "../mouse/MouseRegions";
import { useRowTap, type RowTaps } from "../mouse/row-tap";
import { plainModeEnabled } from "../plain-mode";
import { suppressPosterWhileNavigating } from "../poster-types";
import {
  getWindowStart,
  measureColumns,
  sanitizeTerminalText,
  truncateLine,
  wrapText,
} from "../shell-text";
import { palette, semanticToneColor } from "../shell-theme";
import { PosterOutput } from "../SixelPosterPane";
import type { ShellPickerOption } from "../types";
import { usePosterPreview } from "../use-poster-preview";
import { StageBackdrop, supportsStageBackdrop } from "./stage-backdrop";
import { StageHead, stageHeadroom } from "./stage-head";
import { PRESS, StageKeyRow, stageMargin, type StageKey } from "./stage-parts";
import { useStageMounted } from "./stage-store";
import { useStageArtwork, type StageArtworkSubject } from "./use-stage-artwork";

export type PickerRow = {
  /** The episode number, when the label starts with one. */
  readonly number?: string;
  readonly name: string;
  readonly facts: string;
};

const NUMBERED = /^Episode (\d+)\s+·\s+(.+)$/u;

export function toPickerRow(option: ShellPickerOption<string>): PickerRow {
  const label = sanitizeTerminalText(option.label);
  const facts = sanitizeTerminalText(option.detail ?? "").replaceAll(/\s+·\s+/gu, ", ");
  const match = NUMBERED.exec(label);
  return match?.[2] ? { number: match[1], name: match[2], facts } : { name: label, facts };
}

const NOUNS = {
  episode_picker: "episode",
  season_picker: "season",
  subtitle_picker: "track",
  recommendation_picker: "title",
} as const;

export type StagePickerKind = keyof typeof NOUNS;

function PickerLine({
  row,
  badge,
  mark: word,
  tone,
  selected,
  numberWidth,
  width,
  showFacts,
}: {
  readonly row: PickerRow;
  readonly badge?: string;
  readonly mark?: string;
  readonly tone: ShellPickerOption<string>["tone"];
  readonly selected: boolean;
  readonly numberWidth: number;
  readonly width: number;
  readonly showFacts: boolean;
}) {
  const plain = plainModeEnabled();
  const mark = selected ? (plain ? "> " : "▌ ") : "  ";
  const lead = row.number ? `${row.number.padStart(numberWidth)}  ` : "";
  const facts = [word, showFacts ? row.facts : ""].filter(Boolean).join(", ");
  const end = [facts, badge ?? ""].filter(Boolean).join("  ");
  const endWidth = end ? measureColumns(end) + 2 : 0;
  const nameWidth = Math.max(8, width - 2 - lead.length - endWidth);
  const name = truncateLine(row.name, nameWidth);
  const pad = Math.max(0, nameWidth - measureColumns(name));
  return (
    <Box width={width} backgroundColor={selected && !plain ? palette.surfaceActive : undefined}>
      <Text wrap="truncate" color={palette.muted}>
        <Text color={palette.accent}>{mark}</Text>
        {lead}
        <Text bold={selected} color={tone === "success" ? palette.textDim : palette.text}>
          {name}
        </Text>
        {end ? " ".repeat(pad + 2) : ""}
        {facts}
        {badge ? (
          <Text color={semanticToneColor(tone)}>{`${facts ? "  " : ""}${badge}`}</Text>
        ) : null}
      </Text>
    </Box>
  );
}

export function StagePicker({
  kind,
  title,
  season,
  artwork,
  online,
  options,
  total,
  emptyMessage,
  selectedIndex,
  filter,
  keys,
  columns,
  rows,
  covered,
  taps,
}: {
  readonly kind: StagePickerKind;
  /** The show this is about. */
  readonly title: string;
  readonly season?: number;
  readonly artwork?: StageArtworkSubject;
  readonly online: boolean;
  readonly options: readonly ShellPickerOption<string>[];
  /** Before the filter. */
  readonly total: number;
  readonly emptyMessage?: string;
  readonly selectedIndex: number;
  readonly filter: string;
  readonly keys: readonly StageKey[];
  readonly columns: number;
  readonly rows: number;
  /** The command palette is open over the rows. */
  readonly covered: boolean;
  readonly taps?: RowTaps | null;
}) {
  useStageMounted(true);
  const plain = plainModeEnabled();
  const tapRow = useRowTap<number>();
  const width = Math.max(20, columns - 2 - (plain ? 0 : stageMargin(columns) * 2));
  const space = Math.max(1, rows - 3);
  const url = useStageArtwork(artwork, { online });
  const above = stageHeadroom(space, 0.08);

  const picked = options[selectedIndex];
  const settled = useSettledValue(picked?.previewImageUrl);
  const moving = settled !== picked?.previewImageUrl;
  const split =
    !plain && width >= 84 && options.some((row) => row.previewImageUrl || row.previewBody);
  const sideWidth = split ? Math.min(44, Math.floor(width * 0.38)) : 0;
  const listWidth = split ? width - sideWidth - 4 : width;
  const stillRows = Math.min(Math.round((sideWidth * 9) / 32), space - 14);
  const { poster } = usePosterPreview(settled, {
    rows: stillRows,
    cols: sideWidth,
    enabled: split && !covered && stillRows >= 5 && Boolean(settled),
    debounceMs: 16,
    placementSlot: "overlay-picker",
  });
  const still =
    poster.kind !== "none" && !(moving && suppressPosterWhileNavigating(poster))
      ? poster
      : undefined;

  const listRows = Math.max(3, space - above - 7);
  const first = getWindowStart(selectedIndex, options.length, listRows);
  const shown = options.slice(first, first + listRows);
  const parsed = shown.map(toPickerRow);
  const numberWidth = Math.max(0, ...options.map((row) => toPickerRow(row).number?.length ?? 0));
  const below = options.length - first - shown.length;
  const more = [first > 0 ? `${first} above` : "", below > 0 ? `${below} more` : ""]
    .filter(Boolean)
    .join(", ");
  const count = countLabel(total, NOUNS[kind]);
  const line = season === undefined ? count : `Season ${season}, ${count}`;
  const row = picked ? toPickerRow(picked) : undefined;

  return (
    <Box flexDirection="column" flexGrow={1} paddingX={plain ? 0 : stageMargin(columns)}>
      {supportsStageBackdrop() ? (
        <StageBackdrop url={url} look={covered ? "heavy" : "title"} columns={columns} rows={rows} />
      ) : null}
      <Box flexDirection="column" flexGrow={1} paddingTop={above} overflow="hidden">
        <StageHead title={title} width={width} size={2} />
        <Text color={palette.textDim}>
          {filter ? (
            <>
              <Text color={palette.text}>{truncateLine(filter, width - 24)}</Text>
              <Text color={palette.accent}>{plain ? "_" : "▏"}</Text>
              {options.length > 0
                ? ` ${options.length} of ${total}`
                : ` no ${NOUNS[kind]} by that name`}
            </>
          ) : (
            truncateLine(total > 0 ? line : (emptyMessage ?? line), width)
          )}
        </Text>
        <Box marginTop={1} justifyContent="space-between" overflow="hidden">
          <Box flexDirection="column" width={listWidth} flexShrink={0}>
            {shown.map((option, offset) => {
              const index = first + offset;
              const selected = index === selectedIndex;
              const current = parsed[offset];
              return current ? (
                <MouseTarget
                  key={option.value}
                  id={`picker:row:${index}`}
                  lift
                  active={Boolean(taps) && !covered}
                  flexShrink={0}
                  onClick={() =>
                    tapRow(index, selected) === "activate"
                      ? taps?.activate(index)
                      : taps?.select(index)
                  }
                  onWheel={(direction) =>
                    taps?.select(
                      Math.max(
                        0,
                        Math.min(options.length - 1, selectedIndex + (direction === "up" ? -1 : 1)),
                      ),
                    )
                  }
                >
                  <PickerLine
                    row={current}
                    badge={option.badge}
                    mark={option.mark}
                    tone={option.tone}
                    selected={selected}
                    numberWidth={numberWidth}
                    width={listWidth}
                    showFacts={!split && width >= 56}
                  />
                </MouseTarget>
              ) : null;
            })}
            {more ? <Text color={palette.muted}>{`  ${more}`}</Text> : null}
          </Box>
          {split && picked && row ? (
            <Box flexDirection="column" width={sideWidth} flexShrink={0}>
              {picked.previewImageUrl && stillRows >= 5 ? (
                // Held open so the words under it stay put while a still loads.
                <Box height={stillRows} marginBottom={1} overflow="hidden">
                  {still ? <PosterOutput poster={still} /> : null}
                </Box>
              ) : null}
              <Text bold color={palette.text}>
                {truncateLine(row.name, sideWidth)}
              </Text>
              {picked.mark || row.facts ? (
                <Text color={palette.textDim}>
                  {truncateLine([picked.mark, row.facts].filter(Boolean).join(", "), sideWidth)}
                </Text>
              ) : null}
              {picked.previewBody
                ? wrapText(sanitizeTerminalText(picked.previewBody), sideWidth, 5).map((text) => (
                    <Text key={text} color={palette.text}>
                      {text}
                    </Text>
                  ))
                : null}
            </Box>
          ) : null}
        </Box>
      </Box>
      {covered ? null : (
        <Box marginTop={1} flexShrink={0}>
          <StageKeyRow keys={keys} width={width} />
        </Box>
      )}
    </Box>
  );
}

/** The picture behind the list: the show it is about. */
export function pickerArtwork(
  state: Pick<SessionState, "currentTitle" | "mode">,
): StageArtworkSubject | undefined {
  const title = state.currentTitle;
  return title
    ? {
        titleId: title.id,
        titleType: title.type,
        posterUrl: title.posterUrl,
        externalIds: title.externalIds,
        isAnime: state.mode === "anime",
      }
    : undefined;
}

/** What the keys do right now: Esc clears a filter before it leaves. */
export function pickerKeys(input: {
  readonly kind: StagePickerKind;
  readonly filtering: boolean;
  readonly hasRows: boolean;
  readonly canSwitchSeason: boolean;
  readonly canMark: boolean;
  readonly watched: boolean;
}): readonly StageKey[] {
  const run = input.kind === "episode_picker" ? "play" : "choose";
  return [
    ...(input.hasRows ? [{ key: "Enter", label: run, press: PRESS.enter }] : []),
    ...(input.canSwitchSeason ? [{ key: "Tab", label: "season", press: PRESS.tab }] : []),
    ...(input.canMark && input.hasRows && !input.filtering
      ? [
          {
            key: "Space",
            label: input.watched ? "not watched" : "watched",
            press: PRESS.space,
          },
        ]
      : []),
    { key: "Esc", label: input.filtering ? "clear" : "back", press: PRESS.escape },
    ...(input.filtering ? [] : [{ key: "type", label: "to find" }]),
  ];
}
