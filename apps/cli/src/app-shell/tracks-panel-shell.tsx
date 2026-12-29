// Sources, quality, audio and subtitles of what is playing
//
// One row of tabs, one list. The tab says what kind of thing, the list what
// there is, and the marked row is what plays now.

import type {
  TrackCapability,
  TrackCapabilityGroup,
  TrackCapabilitySection,
} from "@/domain/playback/track-capabilities";
import { sanitizeTerminalText } from "@/domain/text-display";
import { Box, Text } from "ink";
import React from "react";

import { MouseTarget } from "./mouse/MouseRegions";
import { plainModeEnabled } from "./plain-mode";
import { getWindowStart, measureColumns, truncateLine } from "./shell-text";
import { palette } from "./shell-theme";
import { StageBackdrop } from "./stage/stage-backdrop";
import { StageHead, stageHeadroom } from "./stage/stage-head";
import {
  fitStageKeys,
  PRESS,
  StageKeyRow,
  stageMargin,
  StageTabs,
  type StageKey,
} from "./stage/stage-parts";
import { useStageMounted } from "./stage/stage-store";
import { useStageArtwork, type StageArtworkSubject } from "./stage/use-stage-artwork";
import {
  compactTrackDetail,
  compactTrackFailureReason,
  disambiguateSubtitleLabels,
} from "./tracks-panel-layout";
import {
  isFavoriteTrack,
  trackRows,
  type TracksMove,
  type TracksNavState,
} from "./tracks-panel-nav";

export type TracksPointerActions = {
  readonly section: (section: TrackCapabilitySection) => void;
  readonly option: (section: TrackCapabilitySection, value: string) => void;
  readonly move: (move: TracksMove) => void;
};

/** What the row says about itself, after its name. */
export function trackWords(row: TrackCapability): string {
  if (row.value === "subtitle:search") return row.detail ?? "";
  const facts = compactTrackDetail(row.detail);
  if (row.risk === "failed") {
    return [compactTrackFailureReason(row.reason), row.selected ? undefined : facts]
      .filter(Boolean)
      .join(", ");
  }
  if (row.selected) return [facts, "playing"].filter(Boolean).join(", ");
  if (row.risk === "unavailable") return "not available";
  return [facts, row.risk === "fallback" ? "not tried" : undefined].filter(Boolean).join(", ");
}

function TrackLine({
  row,
  label,
  selected,
  favorite,
  width,
}: {
  readonly row: TrackCapability;
  readonly label: string;
  readonly selected: boolean;
  readonly favorite: boolean;
  readonly width: number;
}) {
  const plain = plainModeEnabled();
  const mark = selected ? (plain ? "> " : "▌ ") : "  ";
  const words = [favorite ? (plain ? "favorite" : "♥") : "", trackWords(row)]
    .filter(Boolean)
    .join(" ");
  if (row.value === "subtitle:search")
    return (
      <Box
        width={width}
        flexDirection="column"
        backgroundColor={selected && !plain ? palette.surfaceActive : undefined}
      >
        <Text color={palette.accent} bold={selected}>
          {mark}
          {label}
        </Text>
        <Box paddingLeft={2}>
          <Text color={palette.muted}>{words}</Text>
        </Box>
      </Box>
    );
  const room = Math.floor(width * 0.45);
  const end = width >= 34 ? truncateLine(words, room) : favorite ? "♥" : "";
  const nameWidth = Math.max(8, width - 2 - (end ? measureColumns(end) + 2 : 0));
  const name = truncateLine(sanitizeTerminalText(label), nameWidth);
  const usable = row.enabled || row.selected;
  return (
    <Box width={width} backgroundColor={selected && !plain ? palette.surfaceActive : undefined}>
      <Text wrap="truncate" color={palette.muted}>
        <Text color={palette.accent}>{mark}</Text>
        <Text
          bold={selected || row.selected}
          color={
            row.selected && row.risk !== "failed"
              ? palette.ok
              : usable
                ? palette.text
                : palette.muted
          }
        >
          {name}
        </Text>
        {end ? " ".repeat(Math.max(0, nameWidth - measureColumns(name)) + 2) : ""}
        {end}
      </Text>
    </Box>
  );
}

export function TracksPanelShell({
  title,
  line,
  status,
  groups,
  nav,
  favorites,
  artwork,
  online = false,
  columns,
  rows,
  covered = false,
  pointer,
}: {
  readonly title: string;
  readonly line?: string;
  /** Said in place of the line, after a key that could not do what it names. */
  readonly status?: string;
  readonly groups: readonly TrackCapabilityGroup[];
  readonly nav: TracksNavState;
  readonly favorites: readonly string[];
  readonly artwork?: StageArtworkSubject;
  readonly online?: boolean;
  readonly columns: number;
  readonly rows: number;
  readonly covered?: boolean;
  readonly pointer?: TracksPointerActions;
}) {
  useStageMounted(true);
  const plain = plainModeEnabled();
  const width = Math.max(20, columns - 2 - (plain ? 0 : stageMargin(columns) * 2));
  const space = Math.max(1, rows - 3);
  const above = stageHeadroom(space, 0.08);
  const url = useStageArtwork(artwork, { online });

  const group = groups[nav.sectionIndex];
  const listed = trackRows(group, favorites);
  const labels =
    group?.section === "subtitle" ? disambiguateSubtitleLabels(listed) : listed.map((r) => r.label);
  const listWidth = Math.min(width, 76);
  const disclosure = listed.find((row) => row.value === "subtitle:search")?.detail;
  const extra = disclosure ? Math.ceil(measureColumns(disclosure) / (listWidth - 2)) : 0;
  const visible = Math.max(1, space - above - 9 - extra);
  const first = getWindowStart(nav.optionIndex, listed.length, visible);
  const shown = listed.slice(first, first + visible);
  const below = listed.length - first - shown.length;
  const more = [first > 0 ? `${first} above` : "", below > 0 ? `${below} more` : ""]
    .filter(Boolean)
    .join(", ");
  const tabs = groups.map((item) => ({ id: item.section, label: item.title }));
  // On a narrow screen only the open tab is named; the arrows still reach the rest.
  const fits = fitStageKeys(
    tabs.map((tab) => ({ key: tab.label, label: "" })),
    width,
  );

  return (
    <Box flexDirection="column" flexGrow={1} paddingX={plain ? 0 : stageMargin(columns)}>
      <StageBackdrop url={url} look={covered ? "heavy" : "title"} columns={columns} rows={rows} />
      <Box flexDirection="column" flexGrow={1} paddingTop={above} overflow="hidden">
        <StageHead title={title} line={status || line} width={width} size={2} />
        {group ? (
          <>
            <Box marginTop={1}>
              {fits.length === tabs.length ? (
                <StageTabs
                  tabs={tabs}
                  selected={group.section}
                  active={Boolean(pointer)}
                  onSelect={(id) => {
                    const target = groups.find((item) => item.section === id);
                    if (target) pointer?.section(target.section);
                  }}
                />
              ) : (
                <Text bold underline color={palette.text}>
                  {group.title}
                </Text>
              )}
            </Box>
            <Box marginTop={1} flexDirection="column">
              {shown.map((row, offset) => {
                const index = first + offset;
                return (
                  <MouseTarget
                    key={`${row.value}-${index}`}
                    id={`tracks:option:${row.section}:${row.value}`}
                    lift
                    active={Boolean(pointer)}
                    flexShrink={0}
                    onClick={() => pointer?.option(row.section, row.value)}
                    onWheel={(direction) => pointer?.move(direction)}
                  >
                    <TrackLine
                      row={row}
                      label={labels[index] ?? row.label}
                      selected={index === nav.optionIndex}
                      favorite={isFavoriteTrack(row, favorites)}
                      width={listWidth}
                    />
                  </MouseTarget>
                );
              })}
              {more ? <Text color={palette.muted}>{`  ${more}`}</Text> : null}
              {group.emptyReason || listed.length === 0 ? (
                <Text color={palette.muted}>
                  {`  ${truncateLine(group.emptyReason ?? "Nothing to choose here.", width - 2)}`}
                </Text>
              ) : null}
            </Box>
          </>
        ) : (
          <Box marginTop={1}>
            <Text color={palette.muted}>These show up once something is playing.</Text>
          </Box>
        )}
      </Box>
      {covered ? null : (
        <Box marginTop={1} flexShrink={0}>
          <StageKeyRow keys={tracksKeys(groups, listed[nav.optionIndex])} width={width} />
        </Box>
      )}
    </Box>
  );
}

export function tracksKeys(
  groups: readonly TrackCapabilityGroup[],
  row: TrackCapability | undefined,
): readonly StageKey[] {
  return [
    ...(row?.enabled
      ? [{ key: "Enter", label: row.risk === "failed" ? "try again" : "use", press: PRESS.enter }]
      : []),
    ...(groups.length > 1 ? [{ key: "←→", label: "more settings" }] : []),
    ...(row?.section === "source" ? [{ key: "f", label: "favorite", press: "f" }] : []),
    { key: "Esc", label: "back", press: PRESS.escape },
  ];
}
