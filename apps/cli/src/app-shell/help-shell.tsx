import { Box, useInput } from "ink";
import { useMemo, useState, type ReactNode } from "react";

import { helpSections, type HelpSection } from "./keybindings";
import { MouseTarget } from "./mouse/MouseRegions";
import { plainModeEnabled } from "./plain-mode";
import { measureColumns } from "./shell-text";
import { StagePage, useStagePageSpace } from "./stage/stage-page";
import { PRESS } from "./stage/stage-parts";
import { STAGE_ROW_MAX, StageMore, StageRow } from "./stage/stage-row";

const HELP_SECTION_BY_GROUP = new Map<string, HelpSection>(
  helpSections().map((section) => [section.group, section]),
);

/** Render rows for a given help tab, direct from the keybinding registry. */
export function helpTabRows(tab: string): readonly { key: string; desc: string }[] {
  return (HELP_SECTION_BY_GROUP.get(tab)?.items ?? []).map((hint) => ({
    key: hint.keys,
    desc: hint.label,
  }));
}

/** Ordered help tab groups captured once so render does not re-derive them. */
export const HELP_TABS: readonly string[] = [...HELP_SECTION_BY_GROUP.keys()];

/** Test seam over the same registry rows the live overlay renders. */
export function buildHelpTabRows(tab: string): readonly { key: string; desc: string }[] {
  return helpTabRows(tab);
}

export function HelpShell({
  sections,
  scopeLabel,
  commandMode,
  hasCommands = true,
  panel,
  onClose,
}: {
  /** Scope-filtered help sections for the surface beneath the overlay. */
  sections: readonly HelpSection[];
  /** Human label for the active scope, shown in the header (e.g. "playing"). */
  scopeLabel: string;
  commandMode: boolean;
  /** `/` opens the command list from here. */
  hasCommands?: boolean;
  /** The command list, while it is open. */
  panel?: ReactNode;
  onClose: () => void;
}) {
  const tabs = sections.length > 0 ? sections.map((section) => section.group) : HELP_TABS;
  const sectionByGroup = useMemo(
    () => new Map(sections.map((section) => [section.group, section])),
    [sections],
  );
  const [wantedTab, setWantedTab] = useState<string>(tabs[0] ?? "Global");
  const [scroll, setScroll] = useState(0);
  // Scope can change while the overlay is open (playback starts/ends); keep the
  // active tab valid instead of rendering an empty body.
  const tab = tabs.includes(wantedTab) ? wantedTab : (tabs[0] ?? "Global");
  const items = sectionByGroup.get(tab)?.items ?? [];

  const space = useStagePageSpace(tabs.length > 1);
  // Two columns while both have room to be read. A screen reader hears one.
  const width = Math.min(space.width, STAGE_ROW_MAX + 32);
  const keyColumns = Math.max(...items.map((item) => measureColumns(item.keys)), 1);
  const longest = Math.max(...items.map((item) => measureColumns(item.label)), 1);
  const half = Math.floor((width - 2) / 2);
  const paired = !plainModeEnabled() && items.length > 6 && keyColumns + longest + 5 <= half;
  const lines = paired ? Math.ceil(items.length / 2) : items.length;
  const budget = lines > space.rows ? space.rows - 1 : space.rows;
  const first = Math.max(0, Math.min(scroll, lines - budget));
  const step = (direction: 1 | -1) =>
    setScroll(Math.max(0, Math.min(Math.max(0, lines - budget), first + direction)));
  const open = (next: string) => {
    setWantedTab(next);
    setScroll(0);
  };

  useInput(
    (input, key) => {
      if (key.tab) {
        const next = tabs[(tabs.indexOf(tab) + (key.shift ? -1 : 1) + tabs.length) % tabs.length];
        if (next) open(next);
        return;
      }
      if (key.upArrow || key.downArrow) {
        step(key.upArrow ? -1 : 1);
        return;
      }
      // The global `?` binding only opens help. At the top, the same key
      // closes it, so there is one key to remember.
      if (input === "?") onClose();
    },
    { isActive: !commandMode },
  );

  const column = (from: number, columnWidth: number) => (
    <Box flexDirection="column" width={columnWidth} flexShrink={0}>
      {items.slice(from + first, Math.min(from + first + budget, from + lines)).map((item) => (
        <StageRow
          key={`${item.keys}:${item.label}`}
          selected={false}
          width={columnWidth}
          label={item.keys}
          detail={item.label}
          labelColumns={keyColumns}
        />
      ))}
    </Box>
  );

  return (
    <StagePage
      name="Help"
      aside={scopeLabel}
      tabs={tabs.map((group) => ({ id: group, label: group }))}
      tab={tab}
      onTab={open}
      space={space}
      panel={panel}
      keys={[
        ...(tabs.length > 1 ? [{ key: "Tab", label: "next page", press: PRESS.tab }] : []),
        ...(hasCommands ? [{ key: "/", label: "commands", press: PRESS.slash }] : []),
        { key: "Esc", label: "back", press: PRESS.escape },
      ]}
    >
      <MouseTarget
        id="help:rows"
        flexDirection="column"
        onWheel={(direction) => step(direction === "up" ? -1 : 1)}
      >
        {paired ? (
          <Box columnGap={2}>
            {column(0, half)}
            {column(lines, half)}
          </Box>
        ) : (
          column(0, Math.min(width, STAGE_ROW_MAX))
        )}
        <StageMore above={first} below={Math.max(0, lines - first - budget)} />
      </MouseTarget>
    </StagePage>
  );
}
