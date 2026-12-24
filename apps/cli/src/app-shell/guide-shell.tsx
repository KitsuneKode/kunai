import { Box, useInput } from "ink";
import { useMemo, useState, type ReactNode } from "react";

import { type GuideRow, type GuideSectionRows } from "./guide-model";
import { useUnveil } from "./hooks/use-unveil";
import { MouseTarget } from "./mouse/MouseRegions";
import { useRowTap } from "./mouse/row-tap";
import { measureColumns } from "./shell-text";
import { palette } from "./shell-theme";
import { StagePage, useStagePageSpace } from "./stage/stage-page";
import { PRESS } from "./stage/stage-parts";
import { STAGE_ROW_MAX, StageGroup, StageMore, StageRow } from "./stage/stage-row";
import { stageWindow } from "./stage/stage-window";

type GuideLine =
  | { readonly kind: "header"; readonly title: string }
  | { readonly kind: "entry"; readonly row: GuideRow; readonly entryIndex: number };

function flattenGuideLines(sections: readonly GuideSectionRows[]): readonly GuideLine[] {
  const lines: GuideLine[] = [];
  let entryIndex = 0;
  for (const section of sections) {
    lines.push({ kind: "header", title: section.title });
    for (const row of section.rows) {
      lines.push({ kind: "entry", row, entryIndex });
      entryIndex += 1;
    }
  }
  return lines;
}

/**
 * The `/guide` surface: a browsable directory of what Kunai can do. Enter on
 * a row does one of three things, decided by the caller: run it here, hand it
 * to the search screen underneath, or name the surface it lives on.
 */
export function GuideShell({
  name,
  aside,
  unveil = false,
  sections,
  commandMode,
  panel,
  statusNote,
  onActivate,
}: {
  readonly name: string;
  readonly aside: string;
  /** Bring the rows in one after another as the page opens. */
  readonly unveil?: boolean;
  readonly sections: readonly GuideSectionRows[];
  readonly commandMode: boolean;
  /** The command list, while it is open. */
  readonly panel?: ReactNode;
  readonly statusNote: string | null;
  readonly onActivate: (row: GuideRow) => void;
}) {
  const lines = useMemo(() => flattenGuideLines(sections), [sections]);
  const entries = useMemo(() => sections.flatMap((section) => section.rows), [sections]);
  const [selectedIndex, setSelectedIndex] = useState(0);
  const at = Math.min(selectedIndex, Math.max(0, entries.length - 1));
  const selected = entries[at];
  const tapRow = useRowTap<number>();
  const space = useStagePageSpace();
  const width = Math.min(space.width, STAGE_ROW_MAX);

  const selectedLine = lines.findIndex((line) => line.kind === "entry" && line.entryIndex === at);
  const { start, end } = stageWindow(
    lines.map((line, index) => (line.kind === "header" && index > 0 ? 2 : 1)),
    selectedLine,
    Math.max(1, space.rows - 1),
  );
  const shown = useUnveil(end - start, unveil);

  useInput(
    (_input, key) => {
      if (entries.length === 0) return;
      if (key.upArrow || key.downArrow) {
        setSelectedIndex((at + (key.upArrow ? -1 : 1) + entries.length) % entries.length);
        return;
      }
      // Enter answers only for a row that has been drawn.
      if (key.return && selected && selectedLine - start < shown) onActivate(selected);
    },
    { isActive: !commandMode },
  );

  const rowsIn = (from: number, to: number) =>
    lines.slice(from, to).filter((line) => line.kind === "entry").length;
  const labelColumns = Math.max(...entries.map((row) => measureColumns(row.invocation)), 1);

  return (
    <StagePage
      name={name}
      aside={aside}
      space={space}
      notice={statusNote ?? (selected?.enabled ? selected.note : selected?.reason)}
      noticeColor={statusNote ? palette.accent : undefined}
      panel={panel}
      keys={[
        { key: "Enter", label: "run", press: PRESS.enter },
        { key: "?", label: "keys", press: "?" },
        { key: "/", label: "commands", press: PRESS.slash },
        { key: "Esc", label: "back", press: PRESS.escape },
      ]}
    >
      {lines.slice(start, end).map((line, order) => {
        if (order >= shown) {
          const id = line.kind === "header" ? line.title : line.row.command;
          return <Box key={id} height={line.kind === "header" && order > 0 ? 2 : 1} />;
        }
        if (line.kind === "header") {
          return <StageGroup key={line.title} name={line.title} first={order === 0} />;
        }
        const on = line.entryIndex === at;
        return (
          <MouseTarget
            key={line.row.command}
            id={`guide:row:${line.row.command}`}
            lift
            flexDirection="column"
            flexShrink={0}
            active={!commandMode}
            onClick={() => {
              if (tapRow(line.entryIndex, on) === "activate") onActivate(line.row);
              else setSelectedIndex(line.entryIndex);
            }}
            // Arrows wrap; the wheel stops at either end.
            onWheel={(direction) =>
              setSelectedIndex((current) =>
                Math.max(0, Math.min(entries.length - 1, current + (direction === "up" ? -1 : 1))),
              )
            }
          >
            <StageRow
              selected={on}
              width={width}
              label={line.row.invocation}
              detail={line.row.description}
              end={line.row.tag}
              endColor={palette.muted}
              labelColumns={labelColumns}
              quiet={!line.row.enabled}
            />
          </MouseTarget>
        );
      })}
      <StageMore above={rowsIn(0, start)} below={rowsIn(end, lines.length)} />
    </StagePage>
  );
}
