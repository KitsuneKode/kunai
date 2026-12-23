// The settings on one tab, each with what it is set to now

import { Box, Text } from "ink";
import React from "react";

import { MouseTarget } from "../mouse/MouseRegions";
import { palette } from "../shell-theme";
import { StageAside, type StagePageSpace } from "../stage/stage-page";
import { StageGroup, StageMore, StageRow } from "../stage/stage-row";
import { stageWindow } from "../stage/stage-window";
import type { SettingsPointerEvent } from "./pointer";
import type { BuiltSettingsPage, BuiltSettingsRow, SettingRowDef } from "./types";

/** Said only when a change waits for something. */
export function settingTiming(def: SettingRowDef): string | null {
  if (!("effectTiming" in def)) return null;
  if (def.effectTiming === "next-playback") return "Changes with the next video.";
  if (def.effectTiming === "next-launch") return "Changes the next time Kunai starts.";
  return null;
}

export function settingValue(row: BuiltSettingsRow): string {
  if (row.def.kind !== "boolean") return row.valueSummary;
  return row.valueSummary === "on" ? "On" : "Off";
}

/** What to say about the row in focus where there is no room beside it. */
export function settingLine(row: BuiltSettingsRow): string {
  const said = [row.disabledReason ?? row.detail, settingTiming(row.def)];
  return said.flatMap((part) => (part ? [part.replace(/\.$/, "")] : [])).join(". ");
}

function statusColor(def: Extract<SettingRowDef, { kind: "status" }>): string {
  if (def.tone === "success") return palette.ok;
  if (def.tone === "warning") return palette.warn;
  if (def.tone === "error") return palette.dangerText;
  return palette.textDim;
}

/** A tab names its section already, and a group right under it says more. */
function listed(page: BuiltSettingsPage, searching: boolean): readonly number[] {
  return page.rows.flatMap((row, index) =>
    row.def.kind === "section" && (!searching || page.rows[index + 1]?.def.kind === "subheading")
      ? []
      : [index],
  );
}

export function SettingsRows({
  page,
  selectedIndex,
  searching,
  space,
  beside,
  pointer,
}: {
  readonly page: BuiltSettingsPage;
  readonly selectedIndex: number;
  readonly searching: boolean;
  readonly space: StagePageSpace;
  readonly beside: boolean;
  readonly pointer?: (event: SettingsPointerEvent) => void;
}) {
  const at = listed(page, searching);
  const isGroup = (index: number) => {
    const kind = page.rows[index]?.def.kind;
    return kind === "section" || kind === "subheading";
  };
  const focus = Math.max(0, at.indexOf(selectedIndex));
  const { start, end } = stageWindow(
    at.map((index, order) => (isGroup(index) && order > 0 ? 2 : 1)),
    focus,
    Math.max(1, space.rows - 1),
  );
  const settings = (from: number, to: number) =>
    at.slice(from, to).filter((index) => !isGroup(index)).length;
  const selected = page.rows[selectedIndex];
  const width = beside ? space.listWidth : Math.min(space.width, 96);
  return (
    <Box justifyContent="space-between" overflow="hidden">
      <Box flexDirection="column" width={width} flexShrink={0}>
        {at.slice(start, end).map((index, order) => {
          const row = page.rows[index];
          if (!row) return null;
          if (isGroup(index)) {
            return <StageGroup key={row.def.id} name={row.def.label} first={order === 0} />;
          }
          if (row.def.kind === "status") {
            return (
              <StageRow
                key={row.def.id}
                selected={false}
                width={width}
                label={row.def.label}
                detail={row.detail}
                labelColor={statusColor(row.def)}
              />
            );
          }
          const value = settingValue(row);
          const danger = row.def.kind === "action" && row.def.tone === "danger";
          return (
            <MouseTarget
              key={row.def.id}
              id={`settings:row:${row.def.id}`}
              lift
              active={Boolean(pointer)}
              flexShrink={0}
              onClick={() => pointer?.({ type: "row", id: row.def.id })}
              onWheel={(direction) => pointer?.({ type: "scroll", direction })}
            >
              <StageRow
                selected={index === selectedIndex}
                width={width}
                label={row.def.label}
                end={value}
                labelColor={danger ? palette.dangerText : undefined}
                endColor={value === "Off" ? palette.muted : palette.text}
              />
            </MouseTarget>
          );
        })}
        <StageMore above={settings(0, start)} below={settings(end, at.length)} />
      </Box>
      {beside && selected && !isGroup(selectedIndex) ? (
        <StageAside
          title={selected.def.label}
          text={selected.detail}
          width={space.sideWidth}
          rows={space.rows}
        >
          <SettingFacts row={selected} />
        </StageAside>
      ) : null}
    </Box>
  );
}

function SettingFacts({ row }: { readonly row: BuiltSettingsRow }) {
  const timing = settingTiming(row.def);
  const steps =
    row.def.kind === "enum" && row.def.presentation === "segment" ? row.def.options : [];
  return (
    <>
      {steps.length > 0 ? (
        <Box marginTop={1} columnGap={3} flexWrap="wrap">
          {steps.map((step) => {
            const on = step.label === row.valueSummary;
            return (
              <Text
                key={step.value}
                bold={on}
                underline={on}
                color={on ? palette.text : palette.muted}
              >
                {step.label}
              </Text>
            );
          })}
        </Box>
      ) : null}
      {row.disabledReason ? (
        <Box marginTop={1}>
          <Text color={palette.warn}>{row.disabledReason}</Text>
        </Box>
      ) : timing ? (
        <Box marginTop={1}>
          <Text color={palette.muted}>{timing}</Text>
        </Box>
      ) : null}
    </>
  );
}
