// The few pieces every stage surface is built from
//
// One line of keys, one button, one progress bar, one row of tabs. A surface
// arranges these; it does not restyle them.

import type { ContentKind } from "@/domain/media/content-kind";
import { Box, Text } from "ink";
import React from "react";

import { MouseTarget, usePressKey } from "../mouse/MouseRegions";
import { plainModeEnabled } from "../plain-mode";
import { useShellCommandModeOpen } from "../shell-command-mode";
import { measureColumns, truncateLine } from "../shell-text";
import { contentTintColor, onAccent, palette } from "../shell-theme";

/** Side margin of the stage. The root already pads one column. */
export function stageMargin(columns: number): number {
  if (columns < 56) return 1;
  return columns < 90 ? 2 : 4;
}

export type StageKey = {
  readonly key: string;
  readonly label: string;
  /** Bytes a click on this hint sends, as if typed. Absent: the hint is not clickable. */
  readonly press?: string;
};

export const PRESS = {
  enter: "\r",
  escape: "\x1b",
  tab: "\t",
  down: "\x1b[B",
  slash: "/",
  space: " ",
  /** Ctrl+G */
  home: "\x07",
} as const;

const keyColumns = (item: StageKey) => measureColumns(item.key) + measureColumns(item.label) + 4;

/** Keep the hints that fit, in order. The first matters most, and the way out always stays. */
export function fitStageKeys(keys: readonly StageKey[], width: number): readonly StageKey[] {
  const total = keys.reduce((sum, item) => sum + keyColumns(item), -3);
  if (total <= width) return keys;
  const exit = keys.find(({ key }) => key === "Esc");
  let left = width + 3 - (exit ? keyColumns(exit) : 0);
  let full = false;
  return keys.filter((item) => {
    if (item === exit) return true;
    full ||= keyColumns(item) > left;
    left -= keyColumns(item);
    return !full;
  });
}

export function StageKeyRow({
  keys,
  width,
  active = true,
}: {
  readonly keys: readonly StageKey[];
  readonly width: number;
  readonly active?: boolean;
}) {
  const press = usePressKey();
  return (
    <Box flexShrink={0}>
      {fitStageKeys(keys, width).map((item, index) => (
        <MouseTarget
          key={item.key}
          id={`stage:key:${item.key}`}
          active={active && item.press !== undefined && press !== null}
          onClick={() => {
            if (item.press !== undefined) press?.(item.press);
          }}

          render={(state) => (
            <Text color={palette.muted}>
              {index > 0 ? "   " : ""}
              <Text bold color={state === "idle" ? palette.text : palette.accent}>
                {item.key}
              </Text>{" "}
              <Text
                color={state === "idle" ? palette.muted : palette.text}
                underline={state !== "idle"}
              >
                {item.label}
              </Text>
            </Text>
          )}
        />
      ))}
    </Box>
  );
}

/** The way out of everything, in the same corner of every page. */
export function StageHomeLink({ active = true }: { readonly active?: boolean }) {
  const press = usePressKey();
  if (plainModeEnabled()) return <Text>Home</Text>;
  return (
    <MouseTarget
      id="stage:home"
      active={active && press !== null}
      onClick={() => press?.(PRESS.home)}
      render={(state) => (
        <Text
          color={state === "idle" ? palette.muted : palette.accent}
          underline={state !== "idle"}
        >
          Home
        </Text>
      )}
    />
  );
}

export function StageButton({
  label,
  keyLabel = "Enter",
  press: bytes = PRESS.enter,
  active = true,
}: {
  readonly label: string;
  /** The key that does the same thing, and what a click sends. */
  readonly keyLabel?: string;
  readonly press?: string;
  readonly active?: boolean;
}) {
  const press = usePressKey();
  const covered = useShellCommandModeOpen();
  if (plainModeEnabled()) return <Text>{`${keyLabel}: ${label}`}</Text>;
  return (
    <Box flexShrink={0}>
      <MouseTarget
        id={`stage:button:${label}`}
        active={active && !covered}
        onClick={() => press?.(bytes)}

        render={(state) => (
          <Text
            bold
            {...onAccent(state === "hover" ? palette.accentSoft : palette.accent)}
            underline={state !== "idle"}
          >
            {` ${keyLabel}  ${label} `}
          </Text>
        )}
      />
    </Box>
  );
}

export function StageBar({
  share,
  width,
  tint,
}: {
  readonly share: number;
  readonly width: number;
  /** The kind of the title it measures. Time running out is rose. */
  readonly tint?: ContentKind;
}) {
  if (plainModeEnabled()) return <Text>{`${Math.round(share * 100)}%`}</Text>;
  const filled = Math.max(0, Math.min(width, Math.round(share * width)));
  return (
    <Text>
      <Text color={tint ? contentTintColor(tint) : palette.accent}>{"━".repeat(filled)}</Text>
      <Text color={palette.lineStrong}>{"─".repeat(width - filled)}</Text>
    </Text>
  );
}

/** One selected button among quiet ones. Arrows move, Enter runs, a click does both. */
export function StageActions({
  id,
  labels,
  selected,
  active,
  onRun,
}: {
  readonly id: string;
  readonly labels: readonly string[];
  readonly selected: number;
  readonly active: boolean;
  readonly onRun: (index: number) => void;
}) {
  const plain = plainModeEnabled();
  return (
    <Box flexWrap="wrap" columnGap={1} flexShrink={0}>
      {labels.map((label, index) => {
        const on = index === selected;
        return (
          <MouseTarget
            key={label}
            id={`${id}:${index}`}
            active={active}
            flexShrink={0}
            onClick={() => onRun(index)}

            render={(state) =>
              plain ? (
                <Text>{on ? `[${label}]` : ` ${label} `}</Text>
              ) : (
                <Text
                  bold={on}
                  {...(on
                    ? onAccent()
                    : {
                        color: state === "idle" ? palette.text : palette.accent,
                        backgroundColor: palette.surfaceActive,
                      })}
                  underline={state !== "idle"}
                >
                  {on ? ` Enter  ${label} ` : ` ${label} `}
                </Text>
              )
            }
          />
        );
      })}
    </Box>
  );
}

const FACT_LABEL_COLUMNS = 11;

export function StageFact({
  label,
  value,
  width,
  onPress,
}: {
  readonly label: string;
  readonly value: string | null | undefined;
  readonly width: number;
  /** Set when the fact is also a way to the page behind it. */
  readonly onPress?: () => void;
}) {
  if (!value) return null;
  if (plainModeEnabled()) return <Text>{truncateLine(`${label}: ${value}`, width)}</Text>;
  return (
    <Box flexShrink={0}>
      <Box width={FACT_LABEL_COLUMNS} flexShrink={0}>
        <Text color={palette.muted}>{label}</Text>
      </Box>
      <MouseTarget
        id={`stage:fact:${label}`}
        active={onPress !== undefined}
        onClick={() => onPress?.()}
        render={(state) => (
          <Text
            color={state === "idle" ? palette.text : palette.accent}
            underline={state !== "idle"}
          >
            {truncateLine(value, Math.max(8, width - FACT_LABEL_COLUMNS))}
          </Text>
        )}
      />
    </Box>
  );
}

export type StageTab<Id extends string = string> = {
  readonly id: Id;
  readonly label: string;
  /** Set when the tab holds one kind of title. */
  readonly tint?: ContentKind;
};

/** The names that fit, always with the one you are on among them. */
export function fitStageTabs(
  tabs: readonly StageTab[],
  selected: string,
  width: number,
  gap: number,
): { readonly start: number; readonly end: number } {
  const at = Math.max(
    0,
    tabs.findIndex((tab) => tab.id === selected),
  );
  const size = (index: number) => measureColumns(tabs[index]?.label ?? "") + gap;
  let start = at;
  let end = at + 1;
  // A cut end is marked, and the mark takes a gap and a column.
  let left = width - size(at) + gap - (tabs.length > 1 ? (gap + 1) * 2 : 0);
  for (;;) {
    if (start > 0 && size(start - 1) <= left) left -= size((start -= 1));
    else if (end < tabs.length && size(end) <= left) left -= size((end += 1) - 1);
    else return { start, end };
  }
}

export function StageTabs<Id extends string>({
  tabs,
  selected,
  active = true,
  width,
  onSelect,
}: {
  readonly tabs: readonly StageTab<Id>[];
  readonly selected: string;
  readonly active?: boolean;
  /** Columns to stay inside; names move closer before one is lost. */
  readonly width?: number;
  readonly onSelect: (id: Id) => void;
}) {
  const names = tabs.reduce((sum, tab) => sum + measureColumns(tab.label), 0);
  const fits = (gap: number) => width === undefined || names + (tabs.length - 1) * gap <= width;
  const gap = fits(4) ? "    " : "  ";
  const { start, end } =
    width === undefined || fits(gap.length)
      ? { start: 0, end: tabs.length }
      : fitStageTabs(tabs, selected, width, gap.length);
  return (
    <Box flexShrink={0}>
      {start > 0 ? <Text color={palette.muted}>{`…${gap}`}</Text> : null}
      {tabs.slice(start, end).map((tab, index) => {
        const on = tab.id === selected;
        const label = plainModeEnabled() && on ? `[${tab.label}]` : tab.label;
        return (
          <MouseTarget
            key={tab.id}
            id={`stage:tab:${tab.id}`}
            active={active}
            onClick={() => onSelect(tab.id)}
            render={(state) => {
              const lit = on || state !== "idle";
              const tint = tab.tint ? contentTintColor(tab.tint) : palette.text;
              return (
                <Text>
                  {index > 0 ? gap : ""}
                  <Text bold={on} underline={lit} color={lit ? tint : palette.muted}>
                    {label}
                  </Text>
                </Text>
              );
            }}
          />
        );
      })}
      {end < tabs.length ? <Text color={palette.muted}>{`${gap}…`}</Text> : null}
    </Box>
  );
}

/** Keep the result count beside the tabs when it fits, otherwise give it its own row. */
export function StageTabRow({
  width,
  rows,
  status,
  children,
}: {
  readonly width: number;
  readonly rows: number;
  readonly status: string;
  readonly children: React.ReactNode;
}) {
  const wide = width >= 72;
  const count = status ? (
    <Text color={palette.muted} wrap="truncate">
      {truncateLine(status, wide ? width - 44 : width)}
    </Text>
  ) : null;
  return (
    <Box marginTop={rows >= 20 ? 1 : 0} flexDirection="column" flexShrink={0}>
      <Box justifyContent="space-between" flexShrink={0}>
        {children}
        {wide ? count : null}
      </Box>
      {wide ? null : count}
    </Box>
  );
}
