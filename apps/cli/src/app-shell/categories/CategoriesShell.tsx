import {
  buildCategorySections,
  filterCategorySections,
  laneForMode,
  pickRandomCategory,
  type Category,
  type SavedFilter,
} from "@/domain/search/categories";
import type { FilterLane } from "@/domain/search/filter-catalog";
import type { ShellMode } from "@/domain/types";
import { Box, Text, useInput } from "ink";
import { useMemo, useRef, useState } from "react";

import { useFlashMessage } from "../hooks/use-flash-message";
import { useLineEditor } from "../line-editor";
import { MouseTarget } from "../mouse/MouseRegions";
import { useRowTap } from "../mouse/row-tap";
import { plainModeEnabled } from "../plain-mode";
import { sanitizeTerminalText, truncateLine } from "../shell-text";
import { palette } from "../shell-theme";
import { LANES } from "../stage/stage-browse-keys";
import { StagePage, useStagePageSpace } from "../stage/stage-page";
import { PRESS } from "../stage/stage-parts";
import { StageGroup, StageMore } from "../stage/stage-row";
import { stageWindow } from "../stage/stage-window";
import {
  buildCategoryGrid,
  CATEGORY_COLUMN_GAP,
  categoryColumnsFor,
  cellWidthFor,
  moveCategorySelection,
  type CategoryCell,
} from "./categories-model";

const LANE_MODES: readonly ShellMode[] = LANES.map((lane) => lane.id);

export type CategoriesShellProps = {
  readonly initialMode: ShellMode;
  readonly savedFilters: readonly SavedFilter[];
  readonly year?: number;
  readonly active?: boolean;
  readonly onOpenCategory: (category: Category) => void;
  readonly onRemoveSavedFilter: (
    id: string,
  ) => { readonly removed: SavedFilter; readonly index: number } | null;
  readonly onRestoreSavedFilter: (entry: SavedFilter, index: number) => void;
  readonly onUndo?: () => boolean;
  readonly onCancel: () => void;
};

function CategoryTile({
  cell,
  selected,
  width,
  plain,
}: {
  readonly cell: CategoryCell;
  readonly selected: boolean;
  readonly width: number;
  readonly plain: boolean;
}) {
  const isSurprise = cell.kind === "surprise";
  const prefix = selected ? (plain ? "> " : "▌ ") : "  ";
  const cleanLabel = sanitizeTerminalText(cell.label);
  const label = truncateLine(cleanLabel, Math.max(4, width - 3));
  const rawDetail =
    plain && cell.kind === "category" && cell.category.detail
      ? sanitizeTerminalText(cell.category.detail)
      : "";
  const detail =
    rawDetail && rawDetail.toLowerCase() !== cleanLabel.toLowerCase() ? `: ${rawDetail}` : "";
  if (plain) {
    return <Text bold={selected}>{`${prefix}${cleanLabel}${detail}`}</Text>;
  }
  return (
    <Box
      width={width}
      flexShrink={0}
      backgroundColor={selected ? palette.surfaceActive : undefined}
    >
      <Text wrap="truncate">
        <Text color={palette.accent}>{prefix}</Text>
        <Text
          bold={selected}
          color={isSurprise ? (selected ? palette.accent : palette.textDim) : palette.text}
        >
          {label}
        </Text>
      </Text>
    </Box>
  );
}

export function CategoriesShell({
  initialMode,
  savedFilters,
  year = new Date().getFullYear(),
  active = true,
  onOpenCategory,
  onRemoveSavedFilter,
  onRestoreSavedFilter,
  onUndo,
  onCancel,
}: CategoriesShellProps) {
  const [mode, setMode] = useState<ShellMode>(initialMode);
  const [findQuery, setFindQuery] = useState("");
  const [selectedIndex, setSelectedIndexRaw] = useState(0);
  const selectedIndexRef = useRef(0);
  const setSelectedIndex = (updater: number | ((current: number) => number)) => {
    const next = typeof updater === "function" ? updater(selectedIndexRef.current) : updater;
    selectedIndexRef.current = next;
    setSelectedIndexRaw(next);
  };
  const [notice, flashNotice] = useFlashMessage();
  const lastRemovedRef = useRef<{ readonly entry: SavedFilter; readonly index: number } | null>(
    null,
  );
  const tapRow = useRowTap<string>();
  const plain = plainModeEnabled();
  const space = useStagePageSpace(true);

  const lane: FilterLane = laneForMode(mode);
  const isYoutube = lane === "youtube";

  const editor = useLineEditor({
    value: findQuery,
    onChange: (next) => {
      setFindQuery(next);
      setSelectedIndex(0);
    },
  });

  const allSections = useMemo(
    () => buildCategorySections({ lane, year, savedFilters }),
    [lane, year, savedFilters],
  );
  const filteredSections = useMemo(
    () => filterCategorySections(allSections, findQuery),
    [allSections, findQuery],
  );

  const includeSurprise =
    !isYoutube && findQuery.trim().length === 0 && filteredSections.length > 0;
  const grid = useMemo(
    () =>
      buildCategoryGrid({
        sections: filteredSections,
        width: space.width,
        plain,
        includeSurprise,
      }),
    [filteredSections, space.width, plain, includeSurprise],
  );

  const count = grid.items.length;
  const at = count === 0 ? 0 : Math.max(0, Math.min(selectedIndex, count - 1));
  selectedIndexRef.current = at;
  const selectedCell = grid.items[at];

  const switchMode = (nextMode: ShellMode) => {
    setMode(nextMode);
    setSelectedIndex(0);
  };

  const openSurprise = () => {
    const pick = pickRandomCategory(allSections);
    if (pick) onOpenCategory(pick);
  };

  const activateCell = (cell: CategoryCell | undefined) => {
    if (!cell) return;
    if (cell.kind === "surprise") {
      openSurprise();
      return;
    }
    onOpenCategory(cell.category);
  };

  const removeSelectedSaved = (cell: CategoryCell | undefined) => {
    if (cell?.kind !== "category" || !cell.category.savedId) return;
    const removed = onRemoveSavedFilter(cell.category.savedId);
    if (!removed) return;
    lastRemovedRef.current = { entry: removed.removed, index: removed.index };
    setSelectedIndex((current) => Math.max(0, Math.min(current, count - 2)));
    // When `onUndo` is wired, SessionUndoService owns the root transient notice.
    if (!onUndo) {
      flashNotice(`Removed "${sanitizeTerminalText(removed.removed.name)}". Ctrl+Z undoes it.`);
    }
  };

  const undoRemove = () => {
    if (onUndo?.()) {
      return;
    }
    const last = lastRemovedRef.current;
    if (!last) return;
    lastRemovedRef.current = null;
    onRestoreSavedFilter(last.entry, last.index);
    flashNotice(`Restored "${sanitizeTerminalText(last.entry.name)}".`);
  };

  useInput(
    (input, key) => {
      const liveFind = editor.getValue();
      const liveAt = count === 0 ? 0 : Math.max(0, Math.min(selectedIndexRef.current, count - 1));
      const liveCell = grid.items[liveAt];

      if (key.escape) {
        if (liveFind.length > 0) {
          editor.setValue("");
          return;
        }
        onCancel();
        return;
      }

      if (key.tab) {
        const index = LANE_MODES.indexOf(mode);
        const next =
          LANE_MODES[(index + (key.shift ? -1 : 1) + LANE_MODES.length) % LANE_MODES.length];
        if (next) switchMode(next);
        return;
      }

      if ((input === "r" && key.ctrl) || input === "\x12") {
        if (!isYoutube) openSurprise();
        return;
      }

      if ((input === "z" && key.ctrl) || input === "\x1a") {
        undoRemove();
        return;
      }

      if (key.delete && liveCell?.kind === "category" && liveCell.category.savedId) {
        removeSelectedSaved(liveCell);
        return;
      }

      if (key.upArrow) {
        setSelectedIndex((current) => moveCategorySelection(grid, current, "up"));
        return;
      }
      if (key.downArrow) {
        setSelectedIndex((current) => moveCategorySelection(grid, current, "down"));
        return;
      }
      if (key.leftArrow && liveFind.length === 0) {
        setSelectedIndex((current) => moveCategorySelection(grid, current, "left"));
        return;
      }
      if (key.rightArrow && liveFind.length === 0) {
        setSelectedIndex((current) => moveCategorySelection(grid, current, "right"));
        return;
      }

      if (key.return) {
        activateCell(liveCell);
        return;
      }

      if (!key.ctrl && !key.meta) {
        editor.handleInput(input, key);
      }
    },
    { isActive: active },
  );

  const selectedLine = grid.itemLineIndex[at] ?? 0;
  const reservedTop = isYoutube ? 2 : 0;
  const lineHeights = grid.lines.map((line, index) =>
    line.kind === "header" && index > 0 ? 2 : 1,
  );
  const totalHeight = lineHeights.reduce((sum, h) => sum + h, 0) + reservedTop;
  const bodyBudget = Math.max(1, space.rows - reservedTop - (totalHeight > space.rows ? 1 : 0));
  const { start, end: rawEnd } = stageWindow(lineHeights, selectedLine, bodyBudget);
  // Never leave a section header stranded at the bottom with none of its rows visible.
  let end = rawEnd;
  while (end > start && grid.lines[end - 1]?.kind === "header") end -= 1;
  const rowsIn = (from: number, to: number) =>
    grid.lines.slice(from, to).filter((line) => line.kind === "row").length;

  const isSavedSelected =
    selectedCell?.kind === "category" && Boolean(selectedCell.category.savedId);
  const defaultNotice = plain
    ? undefined
    : selectedCell?.kind === "surprise"
      ? "Pick one category at random"
      : selectedCell?.kind === "category" &&
          selectedCell.category.detail &&
          selectedCell.category.detail.toLowerCase() !== selectedCell.label.toLowerCase()
        ? selectedCell.category.detail
        : undefined;

  const nextLane = LANES[(LANE_MODES.indexOf(mode) + 1) % LANES.length]?.label ?? "";

  const keys = [
    ...(count > 0
      ? [
          {
            key: "Enter",
            label: selectedCell?.kind === "surprise" ? "surprise" : "open",
            press: PRESS.enter,
          },
        ]
      : []),
    ...(!isYoutube ? [{ key: "Ctrl+R", label: "surprise", press: "\x12" }] : []),
    ...(isSavedSelected ? [{ key: "Del", label: "remove" }] : []),
    { key: "Tab", label: nextLane, press: PRESS.tab },
    { key: "Esc", label: findQuery ? "clear" : "back", press: PRESS.escape },
  ];

  const handleWheel = (direction: "up" | "down") => {
    if (count === 0) return;
    setSelectedIndex((current) =>
      Math.max(0, Math.min(count - 1, current + (direction === "up" ? -1 : 1))),
    );
  };

  return (
    <StagePage
      name="Categories"
      find={{
        value: findQuery,
        cursor: editor.cursor,
        focused: active,
        placeholder: "Type to find",
      }}
      tabs={LANES}
      tab={mode}
      onTab={(id) => switchMode(id as ShellMode)}
      space={space}
      notice={notice ?? defaultNotice}
      noticeColor={notice ? palette.accent : undefined}
      keys={keys}
      active={active}
    >
      {isYoutube ? (
        <Box flexShrink={0} marginBottom={1}>
          <Text color={palette.muted}>Categories are for films, series and anime.</Text>
        </Box>
      ) : null}
      {grid.lines.length === 0 ? (
        <Text color={palette.muted}>
          {findQuery.trim()
            ? `No categories match "${sanitizeTerminalText(findQuery.trim())}".`
            : "No categories available."}
        </Text>
      ) : (
        <MouseTarget
          id="categories:grid"
          flexDirection="column"
          active={active}
          onWheel={handleWheel}
        >
          {grid.lines.slice(start, end).map((line, order) => {
            if (line.kind === "header") {
              return <StageGroup key={line.id} name={line.label} first={order === 0} />;
            }
            const columns = categoryColumnsFor(line.section, space.width, plain);
            const cellWidth = cellWidthFor(space.width, columns);
            return (
              <Box
                key={line.id}
                flexDirection={plain ? "column" : "row"}
                columnGap={plain ? 0 : CATEGORY_COLUMN_GAP}
                flexShrink={0}
              >
                {line.cells.map((cell) => {
                  const selected = cell.index === at;
                  return (
                    <MouseTarget
                      key={cell.id}
                      id={`categories:item:${cell.id}`}
                      lift
                      active={active}
                      flexShrink={0}
                      onClick={() => {
                        if (tapRow(cell.id, selected) === "activate") activateCell(cell);
                        else setSelectedIndex(cell.index);
                      }}
                    >
                      <CategoryTile
                        cell={cell}
                        selected={selected}
                        width={cellWidth}
                        plain={plain}
                      />
                    </MouseTarget>
                  );
                })}
              </Box>
            );
          })}
          <StageMore above={rowsIn(0, start)} below={rowsIn(end, grid.lines.length)} />
        </MouseTarget>
      )}
    </StagePage>
  );
}
