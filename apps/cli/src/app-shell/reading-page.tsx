// Facts to read, under a few headings: About and Diagnostics

import { Box, Text } from "ink";
import type { ReactNode } from "react";

import { MouseTarget } from "./mouse/MouseRegions";
import { plainModeEnabled, VISUAL_SECTION_RULE } from "./plain-mode";
import { measureColumns, sanitizeTerminalText, truncateLine, wrapText } from "./shell-text";
import { palette, statusColor } from "./shell-theme";
import { StagePage, type StagePageSpace } from "./stage/stage-page";
import { PRESS, type StageKey } from "./stage/stage-parts";
import { StageGroup, StageMore } from "./stage/stage-row";
import type { ShellPanelLine } from "./types";

/** Past this a line of prose is hard to follow back. */
const READING_MAX = 104;
const LABEL_MAX = 24;

type ReadingRow = {
  readonly line: ShellPanelLine;
  readonly heading: string | null;
  readonly detail: readonly string[];
  readonly height: number;
};

function headingOf(line: ShellPanelLine): string | null {
  return !line.detail && line.label.startsWith(VISUAL_SECTION_RULE)
    ? line.label.slice(VISUAL_SECTION_RULE.length).trim()
    : null;
}

function layoutReading(lines: readonly ShellPanelLine[], space: StagePageSpace) {
  const width = Math.min(space.width, READING_MAX);
  const labels = lines.filter((line) => headingOf(line) === null);
  const widest = Math.max(...labels.map((line) => measureColumns(line.label)), 8);
  const labelColumns = Math.min(widest, LABEL_MAX, Math.floor(width * 0.4));
  const rows = lines.map((line): ReadingRow => {
    const heading = headingOf(line);
    if (heading !== null) return { line, heading, detail: [], height: 2 };
    const detail = line.detail
      ? wrapText(sanitizeTerminalText(line.detail), Math.max(8, width - labelColumns - 4), 6)
      : [];
    return { line, heading, detail, height: Math.max(1, detail.length) };
  });
  return { width, labelColumns, rows };
}

/** The furthest a page scrolls: its last line on the last row. */
export function readingEnd(lines: readonly ShellPanelLine[], space: StagePageSpace): number {
  const { rows } = layoutReading(lines, space);
  let start = rows.length;
  let used = 0;
  while (start > 0) {
    used += rows[start - 1]?.height ?? 1;
    if (used > space.rows - 1) break;
    start -= 1;
  }
  return start;
}

export function ReadingPage({
  name,
  lines,
  scroll,
  space,
  notice,
  keys,
  panel,
  onScroll,
}: {
  readonly name: string;
  readonly lines: readonly ShellPanelLine[];
  readonly scroll: number;
  readonly space: StagePageSpace;
  readonly notice?: string | null;
  /** What this page does besides being read. */
  readonly keys?: readonly StageKey[];
  readonly panel?: ReactNode;
  readonly onScroll: (direction: 1 | -1) => void;
}) {
  const plain = plainModeEnabled();
  const { width, labelColumns, rows } = layoutReading(lines, space);
  let end = scroll;
  let used = 0;
  while (end < rows.length) {
    // A heading that opens the page has no gap above it.
    used += end === scroll && rows[end]?.heading ? 1 : (rows[end]?.height ?? 1);
    if (used > space.rows - 1) break;
    end += 1;
  }
  return (
    <StagePage
      name={name}
      space={space}
      notice={notice}
      panel={panel}
      keys={[
        ...(keys ?? []),
        { key: "/", label: "commands", press: PRESS.slash },
        { key: "Esc", label: "back", press: PRESS.escape },
      ]}
    >
      <MouseTarget
        id="reading:rows"
        flexDirection="column"
        onWheel={(direction) => onScroll(direction === "up" ? -1 : 1)}
      >
        {rows.slice(scroll, end).map(({ line, heading, detail }, order) => {
          const key = `${scroll + order}:${line.label}`;
          if (heading !== null) return <StageGroup key={key} name={heading} first={order === 0} />;
          if (plain) return <Text key={key}>{`${line.label}: ${line.detail ?? ""}`}</Text>;
          return (
            <Box key={key} width={width} paddingLeft={2} columnGap={2} flexShrink={0}>
              <Box width={labelColumns} flexShrink={0}>
                <Text color={palette.muted}>{truncateLine(line.label, labelColumns)}</Text>
              </Box>
              <Box flexDirection="column">
                {detail.map((text) => (
                  <Text
                    key={text}
                    // Only a fault needs a colour; the rest is there to read.
                    color={
                      line.tone === "error" || line.tone === "warning"
                        ? statusColor(line.tone)
                        : palette.text
                    }
                  >
                    {text}
                  </Text>
                ))}
              </Box>
            </Box>
          );
        })}
        <StageMore above={scroll} below={rows.length - end} />
      </MouseTarget>
    </StagePage>
  );
}
