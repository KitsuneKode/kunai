// A page of things to choose or read
//
// The name and what you type sit on the top row, groups under it, the keys on
// the last one: where the lists put them, so moving between a list, Settings
// and Help never moves the furniture.

import { Box, Text } from "ink";
import React from "react";

import { plainModeEnabled } from "../plain-mode";
import { LineEditorText } from "../shell-command-ui";
import { truncateLine, wrapText } from "../shell-text";
import { palette } from "../shell-theme";
import { useViewportPolicy } from "../use-viewport-policy";
import {
  StageHomeLink,
  StageKeyRow,
  stageMargin,
  StageTabs,
  type StageKey,
  type StageTab,
} from "./stage-parts";
import { STAGE_ROW_MAX } from "./stage-row";
import { useStageMounted } from "./stage-store";
import { StageTitle } from "./stage-title";

/** Beside each other from here up; one above the other below it. */
const SPLIT_FROM = 76;
/** Narrower than this, the row is for the name and what you type. */
const HOME_LINK_FROM = 60;

export type StagePageSpace = {
  /** Columns between the margins. */
  readonly width: number;
  /** Rows between the top line and the notice. */
  readonly rows: number;
  readonly roomy: boolean;
  /** There is room for a panel beside the rows. */
  readonly split: boolean;
  readonly listWidth: number;
  readonly sideWidth: number;
};

export function stagePageSpace(
  viewport: { readonly columns: number; readonly rows: number; readonly zen?: boolean },
  tabs: boolean,
): StagePageSpace {
  const plain = plainModeEnabled();
  const width = Math.max(
    24,
    viewport.columns - 2 - (plain ? 0 : stageMargin(viewport.columns)) * 2,
  );
  // The root keeps one row for a notice and one of air above every page.
  const surface = viewport.rows - 2;
  const roomy = surface >= 20;
  const rows = Math.max(2, surface - 1 - (tabs ? (roomy ? 2 : 1) : 0) - 1 - 2);
  const split = !plain && !viewport.zen && width >= SPLIT_FROM;
  const listWidth = split ? Math.min(STAGE_ROW_MAX, Math.floor(width * 0.56)) : width;
  return {
    width,
    rows,
    roomy,
    split,
    listWidth,
    sideWidth: Math.max(20, Math.min(60, width - listWidth - 4)),
  };
}

export function useStagePageSpace(tabs = false): StagePageSpace {
  return stagePageSpace(useViewportPolicy("browse"), tabs);
}

export type StageFind = {
  readonly value: string;
  readonly cursor: number;
  readonly focused?: boolean;
  readonly placeholder?: string;
};

export function StagePage({
  name,
  find,
  aside,
  tabs,
  tab,
  onTab,
  space,
  notice,
  noticeColor,
  keys,
  panel,
  active = true,
  children,
}: {
  readonly name: string;
  readonly find?: StageFind;
  /** One fact about the page, against the right edge. */
  readonly aside?: string;
  readonly tabs?: readonly StageTab[];
  readonly tab?: string;
  readonly onTab?: (id: string) => void;
  readonly space: StagePageSpace;
  readonly notice?: string | null;
  readonly noticeColor?: string;
  readonly keys: readonly StageKey[];
  /** The command list, while it is open. It brings its own keys. */
  readonly panel?: React.ReactNode;
  readonly active?: boolean;
  readonly children: React.ReactNode;
}) {
  useStageMounted(true);
  const viewport = useViewportPolicy("browse");
  const { width, roomy } = space;
  const plain = plainModeEnabled();
  const margin = plain ? 0 : stageMargin(viewport.columns);
  if (panel) {
    return (
      <Box flexDirection="column" flexGrow={1} paddingX={margin} overflow="hidden">
        {panel}
      </Box>
    );
  }
  return (
    <Box flexDirection="column" flexGrow={1} paddingX={margin} overflow="hidden">
      <Box justifyContent="space-between" flexShrink={0}>
        <Box flexShrink={0}>
          {width >= HOME_LINK_FROM ? (
            <>
              <StageHomeLink active={active} />
              <Text color={palette.muted}>{"  /  "}</Text>
            </>
          ) : null}
          <Text bold color={palette.text}>{`${name}   `}</Text>
          {find ? (
            <LineEditorText
              value={find.value}
              cursor={find.cursor}
              focused={active && find.focused !== false}
              placeholder={find.placeholder ?? "Type to find"}
              maxWidth={Math.max(8, Math.floor(width / 2))}
            />
          ) : null}
        </Box>
        {aside ? (
          <Text wrap="truncate" color={palette.muted}>
            {aside}
          </Text>
        ) : null}
      </Box>
      {tabs && tabs.length > 1 ? (
        <Box marginTop={roomy ? 1 : 0} flexShrink={0} overflow="hidden">
          <StageTabs
            tabs={tabs}
            selected={tab ?? ""}
            active={active && onTab !== undefined}
            width={width}
            onSelect={(id) => onTab?.(id)}
          />
        </Box>
      ) : null}
      <Box marginTop={1} flexDirection="column" flexGrow={1} flexShrink={1} overflow="hidden">
        {children}
      </Box>
      <Box height={1} flexShrink={0}>
        {notice ? (
          <Text wrap="truncate" color={noticeColor ?? palette.textDim}>
            {truncateLine(notice, width)}
          </Text>
        ) : null}
      </Box>
      <StageKeyRow keys={keys} width={width} active={active} />
    </Box>
  );
}

/** The row in focus, in full. */
export function StageAside({
  title,
  text,
  width,
  rows,
  children,
}: {
  readonly title: string;
  readonly text?: string;
  readonly width: number;
  readonly rows: number;
  readonly children?: React.ReactNode;
}) {
  const lines = text ? wrapText(text, width, Math.max(1, Math.min(8, rows - 4))) : [];
  return (
    <Box flexDirection="column" width={width} flexShrink={0}>
      <StageTitle title={title} width={width} />
      {lines.map((line) => (
        <Text key={line} color={palette.textDim}>
          {line}
        </Text>
      ))}
      {children}
    </Box>
  );
}
