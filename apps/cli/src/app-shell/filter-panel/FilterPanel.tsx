import { requestAppShutdown } from "@/app/session/shutdown-request";
import {
  filterChoiceState,
  filterWordsFor,
  type FilterChoice,
  type FilterChoiceState,
  type FilterGroup,
  type FilterWord,
} from "@/domain/search/filter-catalog";
import type { FilterState } from "@/domain/search/SearchIntent";
import { Box, Text, useInput } from "ink";
import React, { useCallback, useLayoutEffect, useMemo, useRef, useState } from "react";

import { useLineEditor } from "../line-editor";
import { MouseTarget } from "../mouse/MouseRegions";
import { plainModeEnabled } from "../plain-mode";
import { mountRootContent } from "../root-content-state";
import { useRootContentSuspended } from "../RootContentSuspension";
import { ResizeBlocker } from "../shell-primitives";
import { measureColumns, sanitizeTerminalText, truncateLine } from "../shell-text";
import { palette } from "../shell-theme";
import { StagePage, useStagePageSpace } from "../stage/stage-page";
import { StageMore, StageRow } from "../stage/stage-row";
import { stageWindow } from "../stage/stage-window";
import { useDebouncedViewportPolicy } from "../use-viewport-policy";
import {
  choiceDisplayLabel,
  choiceGridColumns,
  clampFilterPanelState,
  clearAllFilters,
  clearFocusedGroup,
  createFilterPanelState,
  filterPanelKeys,
  groupsForPanel,
  groupSummary,
  isWideFilterPanel,
  laneAsideLabel,
  moveChoiceIndex,
  moveGroupIndex,
  removeActiveWord,
  searchFilterMatches,
  toggleFilterPanelChoice,
  type FilterPanelContext,
  type FilterPanelOutcome,
  type FilterPanelState,
} from "./filter-panel-state";

export type FilterPanelProps = {
  readonly initial: FilterState;
  readonly context: FilterPanelContext;
  readonly canSave?: boolean;
  readonly onClose: (outcome: FilterPanelOutcome) => void;
};

function choiceMark(state: FilterChoiceState): { readonly glyph: string; readonly color?: string } {
  if (state === "on") return { glyph: "✓ ", color: palette.ok };
  if (state === "not") return { glyph: "✕ ", color: palette.dangerText };
  return { glyph: "  " };
}

function ChoiceCell({
  choice,
  state,
  selected,
  width,
  plain,
}: {
  readonly choice: FilterChoice;
  readonly state: FilterChoiceState;
  readonly selected: boolean;
  readonly width: number;
  readonly plain: boolean;
}) {
  const label = sanitizeTerminalText(choiceDisplayLabel(choice, state));
  const mark = choiceMark(state);
  if (plain) {
    const prefix = selected ? "> " : "  ";
    return (
      <Text bold={selected} wrap="truncate">
        {truncateLine(`${prefix}${mark.glyph}${label}`, width)}
      </Text>
    );
  }
  // 2 cols for focus marker + 2 cols for state mark + 1 trailing pad.
  const labelRoom = Math.max(1, width - 5);
  const cut = truncateLine(label, labelRoom);
  const pad = " ".repeat(Math.max(0, width - 4 - measureColumns(cut)));
  const labelColor = state === "not" ? palette.dangerText : palette.text;
  return (
    <Box
      width={width}
      flexShrink={0}
      backgroundColor={selected ? palette.surfaceActive : undefined}
    >
      <Text wrap="truncate">
        <Text color={palette.accent}>{selected ? "▌ " : "  "}</Text>
        <Text color={mark.color}>{mark.glyph}</Text>
        <Text bold={selected || state !== "off"} color={labelColor}>
          {cut}
        </Text>
        {pad}
      </Text>
    </Box>
  );
}

function ActiveFiltersStrip({
  words,
  width,
  plain,
  active,
  onRemove,
}: {
  readonly words: readonly FilterWord[];
  readonly width: number;
  readonly plain: boolean;
  readonly active: boolean;
  readonly onRemove: (word: FilterWord) => void;
}) {
  if (words.length === 0) {
    return (
      <Box height={1} flexShrink={0}>
        <Text color={palette.muted} wrap="truncate">
          {plain ? "Active filters: none" : "No filters"}
        </Text>
      </Box>
    );
  }
  if (plain) {
    return (
      <Box height={1} flexShrink={0}>
        <Text wrap="truncate">
          {truncateLine(`Active filters: ${words.map((word) => word.label).join(", ")}`, width)}
        </Text>
      </Box>
    );
  }
  let used = 0;
  const shown: { readonly word: FilterWord; readonly gap: string }[] = [];
  let hidden = 0;
  for (let index = 0; index < words.length; index++) {
    const word = words[index];
    if (!word) continue;
    const gap = index === 0 ? "" : "   ";
    const need = measureColumns(gap) + measureColumns(word.label);
    const reserve = index < words.length - 1 ? 10 : 0;
    if (used + need + reserve > width && shown.length > 0) {
      hidden = words.length - index;
      break;
    }
    shown.push({ word, gap });
    used += need;
  }

  return (
    <Box height={1} flexShrink={0} overflow="hidden">
      {shown.map(({ word, gap }) => {
        const excluded = word.label.startsWith("not ");
        return (
          <MouseTarget
            key={`${word.key}:${word.label}`}
            id={`filter-panel:active:${word.key}:${word.label}`}
            active={active}
            flexShrink={0}
            onClick={() => onRemove(word)}
            render={(hover) => (
              <Text>
                {gap}
                <Text
                  bold={hover !== "idle"}
                  underline={hover !== "idle"}
                  color={
                    hover !== "idle" ? palette.accent : excluded ? palette.dangerText : palette.ok
                  }
                >
                  {truncateLine(sanitizeTerminalText(word.label), Math.max(8, width))}
                </Text>
              </Text>
            )}
          />
        );
      })}
      {hidden > 0 ? <Text color={palette.muted}>{`   +${hidden} more`}</Text> : null}
    </Box>
  );
}

export function FilterPanel({ initial, context, canSave = false, onClose }: FilterPanelProps) {
  const rootContentSuspended = useRootContentSuspended();
  const viewport = useDebouncedViewportPolicy("browse");
  const space = useStagePageSpace(false);
  const plain = plainModeEnabled();
  const wide = isWideFilterPanel(viewport.columns, plain);

  const [state, setStateRaw] = useState<FilterPanelState>(() =>
    createFilterPanelState(initial, context, wide),
  );
  const stateRef = useRef(state);
  const setState = useCallback(
    (updater: FilterPanelState | ((prev: FilterPanelState) => FilterPanelState)) => {
      const next = typeof updater === "function" ? updater(stateRef.current) : updater;
      stateRef.current = next;
      setStateRaw(next);
    },
    [],
  );

  // Clamp synchronously when terminal width flips between wide and narrow.
  const clamped = useMemo(
    () => clampFilterPanelState(state, context, wide),
    [state, context, wide],
  );
  useLayoutEffect(() => {
    stateRef.current = clamped;
  });

  const groups = useMemo(() => groupsForPanel(clamped.draft, context), [clamped.draft, context]);
  const activeGroup: FilterGroup | undefined =
    groups[Math.min(clamped.groupIndex, Math.max(0, groups.length - 1))];
  const matches = useMemo(
    () => searchFilterMatches(clamped.typed, clamped.draft, context),
    [clamped.typed, clamped.draft, context],
  );
  const activeWords = useMemo(() => filterWordsFor(clamped.draft), [clamped.draft]);

  const leftWidth = wide ? Math.min(38, Math.max(26, Math.floor(space.width * 0.36))) : space.width;
  const rightWidth = wide ? Math.max(20, space.width - leftWidth - 3) : space.width;
  const cols = activeGroup ? choiceGridColumns(activeGroup, rightWidth, wide, plain) : 1;

  const updateTyped = useCallback(
    (nextTyped: string) => {
      setState((prev) => ({
        ...prev,
        typed: nextTyped,
        matchIndex: 0,
        notice: null,
      }));
    },
    [setState],
  );

  const editor = useLineEditor({
    value: clamped.typed,
    onChange: updateTyped,
  });

  const toggleChoice = useCallback(
    (group: FilterGroup, choiceId: string) => {
      setState((prev) => {
        const result = toggleFilterPanelChoice(prev.draft, group, choiceId, context);
        return clampFilterPanelState(
          { ...prev, draft: result.draft, notice: result.notice },
          context,
          wide,
        );
      });
    },
    [context, setState, wide],
  );

  const handleRemoveWord = useCallback(
    (word: FilterWord) => {
      setState((prev) => {
        const result = removeActiveWord(prev.draft, word, context);
        return clampFilterPanelState(
          { ...prev, draft: result.draft, notice: result.notice },
          context,
          wide,
        );
      });
    },
    [context, setState, wide],
  );

  useInput(
    (input, key) => {
      if ((input === "c" && key.ctrl) || input === "\x03") {
        requestAppShutdown({ reason: "SIGINT", exitCode: 130 });
        return;
      }

      const liveTyped = editor.getValue();
      const liveState = clampFilterPanelState(stateRef.current, context, wide);
      const liveGroups = groupsForPanel(liveState.draft, context);
      const liveGroup =
        liveGroups[Math.min(liveState.groupIndex, Math.max(0, liveGroups.length - 1))];
      const liveCols = liveGroup ? choiceGridColumns(liveGroup, rightWidth, wide, plain) : 1;
      const typing = liveTyped.length > 0;

      if (key.escape) {
        if (typing) {
          editor.setValue("");
          return;
        }
        onClose({ kind: "cancel" });
        return;
      }

      if ((key.ctrl && input.toLowerCase() === "s") || input === "\x13") {
        if (!canSave) return;
        if (filterWordsFor(liveState.draft).length === 0) {
          setState((prev) => ({ ...prev, notice: "Turn on a filter first to save it" }));
          return;
        }
        onClose({ kind: "save", filterState: liveState.draft });
        return;
      }

      if ((key.ctrl && input.toLowerCase() === "u") || input === "\x15") {
        if (typing) {
          editor.handleInput(input, key);
          return;
        }
        setState((prev) => clearAllFilters(prev, context, wide));
        return;
      }

      if (key.backspace && !typing) {
        setState((prev) => clearFocusedGroup(prev, context, wide));
        return;
      }

      if (typing) {
        const liveMatches = searchFilterMatches(liveTyped, liveState.draft, context);
        const focused = liveMatches[liveState.matchIndex];

        if (key.upArrow && liveMatches.length > 0) {
          setState((prev) => ({
            ...prev,
            matchIndex: (prev.matchIndex - 1 + liveMatches.length) % liveMatches.length,
          }));
          return;
        }
        if (key.downArrow && liveMatches.length > 0) {
          setState((prev) => ({
            ...prev,
            matchIndex: (prev.matchIndex + 1) % liveMatches.length,
          }));
          return;
        }
        if (key.return) {
          if (focused?.kind === "narrow") {
            onClose({ kind: "narrow", text: focused.text });
            return;
          }
          onClose({ kind: "apply", filterState: liveState.draft });
          return;
        }
        if (input === " " && !key.ctrl && !key.meta) {
          if (focused?.kind === "choice") {
            toggleChoice(focused.group, focused.choice.id);
            return;
          }
          // On the narrow row (or no matches), Space stays part of the text.
          editor.handleInput(input, key);
          return;
        }
        if (!key.tab) {
          editor.handleInput(input, key);
        }
        return;
      }

      // ── Browse mode (no typed text) ──────────────────────────────────────
      if (key.return) {
        if (!wide && liveState.pane === "groups" && liveState.groupIndex < liveGroups.length) {
          setState((prev) => ({ ...prev, pane: "choices", choiceIndex: 0 }));
          return;
        }
        onClose({ kind: "apply", filterState: liveState.draft });
        return;
      }

      if (key.tab && wide && liveGroups.length > 1) {
        setState((prev) => ({
          ...prev,
          pane: prev.pane === "groups" ? "choices" : "groups",
        }));
        return;
      }

      if (input === " " && !key.ctrl && !key.meta) {
        if (liveState.pane === "choices" && liveGroup) {
          const choice = liveGroup.choices[liveState.choiceIndex];
          if (choice) toggleChoice(liveGroup, choice.id);
          return;
        }
        if (liveState.pane === "groups" && liveGroup && liveState.groupIndex < liveGroups.length) {
          if (liveGroup.choices.length === 1 && liveGroup.choices[0]) {
            toggleChoice(liveGroup, liveGroup.choices[0].id);
          } else {
            setState((prev) => ({ ...prev, pane: "choices", choiceIndex: 0 }));
          }
        }
        return;
      }

      if (key.upArrow || key.downArrow) {
        const direction = key.upArrow ? "up" : "down";
        if (liveState.pane === "groups") {
          const rowCount = wide ? liveGroups.length : liveGroups.length + 1;
          setState((prev) => ({
            ...prev,
            groupIndex: moveGroupIndex(prev.groupIndex, rowCount, direction),
            choiceIndex: 0,
          }));
          return;
        }
        if (liveGroup) {
          const moved = moveChoiceIndex(
            liveState.choiceIndex,
            liveGroup.choices.length,
            liveCols,
            direction,
          );
          setState((prev) => ({ ...prev, choiceIndex: moved.index }));
        }
        return;
      }

      if (key.rightArrow) {
        if (liveState.pane === "groups" && liveState.groupIndex < liveGroups.length) {
          setState((prev) => ({ ...prev, pane: "choices", choiceIndex: 0 }));
          return;
        }
        if (liveState.pane === "choices" && liveGroup) {
          const moved = moveChoiceIndex(
            liveState.choiceIndex,
            liveGroup.choices.length,
            liveCols,
            "right",
          );
          setState((prev) => ({ ...prev, choiceIndex: moved.index }));
        }
        return;
      }

      if (key.leftArrow) {
        if (liveState.pane === "choices" && liveGroup) {
          const moved = moveChoiceIndex(
            liveState.choiceIndex,
            liveGroup.choices.length,
            liveCols,
            "left",
          );
          if (moved.exitLeft && (!wide || liveGroups.length > 1)) {
            setState((prev) => ({ ...prev, pane: "groups" }));
          } else {
            setState((prev) => ({ ...prev, choiceIndex: moved.index }));
          }
        }
        return;
      }

      // Any other printable character starts finding across all groups.
      if (input && !key.ctrl && !key.meta && !key.tab && !/\p{Cc}/u.test(input)) {
        editor.handleInput(input, key);
      }
    },
    { isActive: !rootContentSuspended },
  );

  if (viewport.breakpoint === "blocked") {
    return (
      <ResizeBlocker
        columns={viewport.columns}
        rows={viewport.rows}
        minColumns={viewport.minColumns}
        minRows={viewport.minRows}
      />
    );
  }

  const pointerActive = !rootContentSuspended;
  const spacer = space.rows >= 14 ? 1 : 0;
  const bodyRows = Math.max(2, space.rows - 1 - spacer);
  const keys = filterPanelKeys({
    state: clamped,
    context,
    wide,
    matches,
    canSave,
  });

  const renderMatches = () => {
    if (matches.length === 0) {
      return (
        <Text color={palette.muted} wrap="truncate">
          {truncateLine(`No filter matches "${clamped.typed.trim()}"`, space.width)}
        </Text>
      );
    }
    const listBudget = matches.length > bodyRows ? Math.max(1, bodyRows - 1) : bodyRows;
    const { start, end } = stageWindow(
      matches.map(() => 1),
      clamped.matchIndex,
      listBudget,
    );
    return (
      <Box flexDirection="column" flexGrow={1}>
        {matches.slice(start, end).map((match, offset) => {
          const at = start + offset;
          const selected = at === clamped.matchIndex;
          if (match.kind === "narrow") {
            return (
              <MouseTarget
                key="narrow"
                id="filter-panel:match:narrow"
                lift
                active={pointerActive}
                flexShrink={0}
                onClick={() => onClose({ kind: "narrow", text: match.text })}
                onWheel={(direction) =>
                  setState((prev) => ({
                    ...prev,
                    matchIndex: Math.max(
                      0,
                      Math.min(matches.length - 1, prev.matchIndex + (direction === "up" ? -1 : 1)),
                    ),
                  }))
                }
              >
                <StageRow
                  selected={selected}
                  width={space.width}
                  label={match.label}
                  end="this list"
                  endColor={palette.muted}
                />
              </MouseTarget>
            );
          }

          const choiceState = filterChoiceState(clamped.draft, match.group.key, match.choice.id);
          const displayLabel = choiceDisplayLabel(match.choice, choiceState);
          const mark = choiceMark(choiceState);
          const shift = choiceState === "not" ? 4 : 0;
          const shiftedMarks = match.marks?.map(
            ([from, to]) => [from + shift + 2, to + shift + 2] as const,
          );
          return (
            <MouseTarget
              key={`${match.group.key}:${match.choice.id}`}
              id={`filter-panel:match:${match.group.key}:${match.choice.id}`}
              lift
              active={pointerActive}
              flexShrink={0}
              onClick={() => {
                setState((prev) => ({ ...prev, matchIndex: at }));
                toggleChoice(match.group, match.choice.id);
              }}
              onWheel={(direction) =>
                setState((prev) => ({
                  ...prev,
                  matchIndex: Math.max(
                    0,
                    Math.min(matches.length - 1, prev.matchIndex + (direction === "up" ? -1 : 1)),
                  ),
                }))
              }
            >
              <StageRow
                selected={selected}
                width={space.width}
                label={`${mark.glyph}${displayLabel}`}
                labelColor={
                  choiceState === "not"
                    ? palette.dangerText
                    : choiceState === "on"
                      ? palette.ok
                      : undefined
                }
                marks={choiceState === "off" ? shiftedMarks : undefined}
                end={match.group.label}
                endColor={palette.muted}
              />
            </MouseTarget>
          );
        })}
        <StageMore above={start} below={matches.length - end} />
      </Box>
    );
  };

  const renderChoiceGrid = (
    group: FilterGroup,
    paneWidth: number,
    gridCols: number,
    maxRows: number,
  ) => {
    const totalRows = Math.ceil(group.choices.length / gridCols);
    const selectedRow = Math.floor(clamped.choiceIndex / gridCols);
    const listBudget = totalRows > maxRows ? Math.max(1, maxRows - 1) : maxRows;
    const { start, end } = stageWindow(
      Array.from({ length: totalRows }, () => 1),
      selectedRow,
      listBudget,
    );
    const cellWidth =
      gridCols > 1
        ? Math.max(12, Math.floor((paneWidth - (gridCols - 1) * 2) / gridCols))
        : wide
          ? Math.min(paneWidth, 44)
          : paneWidth;

    return (
      <Box flexDirection="column" width={paneWidth} flexShrink={0}>
        {Array.from({ length: end - start }, (_row, rowOffset) => {
          const rowIndex = start + rowOffset;
          return (
            <Box key={rowIndex} flexDirection="row" flexShrink={0}>
              {Array.from({ length: gridCols }, (_col, colIndex) => {
                const index = rowIndex * gridCols + colIndex;
                const choice = group.choices[index];
                if (!choice) return null;
                const choiceState = filterChoiceState(clamped.draft, group.key, choice.id);
                const selected = clamped.pane === "choices" && index === clamped.choiceIndex;
                return (
                  <Box key={choice.id} marginLeft={colIndex > 0 ? 2 : 0} flexShrink={0}>
                    <MouseTarget
                      id={`filter-panel:choice:${group.key}:${choice.id}`}
                      lift
                      active={pointerActive}
                      flexShrink={0}
                      onClick={() => {
                        setState((prev) => ({
                          ...prev,
                          pane: "choices",
                          choiceIndex: index,
                        }));
                        toggleChoice(group, choice.id);
                      }}
                      onWheel={(direction) => {
                        const moved = moveChoiceIndex(
                          clamped.choiceIndex,
                          group.choices.length,
                          gridCols,
                          direction,
                        );
                        setState((prev) => ({
                          ...prev,
                          pane: "choices",
                          choiceIndex: moved.index,
                        }));
                      }}
                    >
                      <ChoiceCell
                        choice={choice}
                        state={choiceState}
                        selected={selected}
                        width={cellWidth}
                        plain={plain}
                      />
                    </MouseTarget>
                  </Box>
                );
              })}
            </Box>
          );
        })}
        <StageMore
          above={start * gridCols}
          below={Math.max(0, group.choices.length - end * gridCols)}
        />
      </Box>
    );
  };

  const renderWide = () => {
    const groupBudget = groups.length > bodyRows ? Math.max(1, bodyRows - 1) : bodyRows;
    const { start: gStart, end: gEnd } = stageWindow(
      groups.map(() => 1),
      clamped.groupIndex,
      groupBudget,
    );
    const showGroupHeading = activeGroup && bodyRows >= 12;
    const choiceRowsBudget = Math.max(1, bodyRows - (showGroupHeading ? 2 : 0));
    const rightRowCount =
      Math.ceil((activeGroup?.choices.length ?? 0) / cols) + (showGroupHeading ? 2 : 0);
    const dividerRows = Math.min(bodyRows, Math.max(gEnd - gStart, rightRowCount, 6));

    return (
      <Box flexDirection="row" flexGrow={1} overflow="hidden">
        <Box flexDirection="column" width={leftWidth} flexShrink={0}>
          {groups.slice(gStart, gEnd).map((group, offset) => {
            const at = gStart + offset;
            const focused = clamped.pane === "groups" && at === clamped.groupIndex;
            const current = at === clamped.groupIndex;
            const summary = groupSummary(clamped.draft, group);
            const allExcluded =
              summary.length > 0 && summary.split(", ").every((part) => part.startsWith("not "));
            return (
              <MouseTarget
                key={group.key}
                id={`filter-panel:group:${group.key}`}
                lift
                active={pointerActive}
                flexShrink={0}
                onClick={() =>
                  setState((prev) => ({
                    ...prev,
                    groupIndex: at,
                    choiceIndex: 0,
                    pane: "choices",
                  }))
                }
                onWheel={(direction) =>
                  setState((prev) => ({
                    ...prev,
                    pane: "groups",
                    groupIndex: Math.max(
                      0,
                      Math.min(groups.length - 1, prev.groupIndex + (direction === "up" ? -1 : 1)),
                    ),
                    choiceIndex: 0,
                  }))
                }
              >
                <StageRow
                  selected={focused}
                  width={leftWidth}
                  label={group.label}
                  labelColor={current && !focused ? palette.accent : undefined}
                  end={summary || undefined}
                  endColor={allExcluded ? palette.dangerText : summary ? palette.ok : undefined}
                />
              </MouseTarget>
            );
          })}
          <StageMore above={gStart} below={groups.length - gEnd} />
        </Box>
        <Box width={3} flexDirection="column" flexShrink={0} alignItems="center">
          {Array.from({ length: dividerRows }, (_, row) => (
            <Text key={row} color={palette.line}>
              │
            </Text>
          ))}
        </Box>
        <Box flexDirection="column" width={rightWidth} flexShrink={0}>
          {showGroupHeading ? (
            <Box marginBottom={1} flexShrink={0}>
              <Text bold={clamped.pane === "choices"} color={palette.textDim}>
                {`  ${activeGroup.label}`}
              </Text>
            </Box>
          ) : null}
          {activeGroup ? renderChoiceGrid(activeGroup, rightWidth, cols, choiceRowsBudget) : null}
        </Box>
      </Box>
    );
  };

  const renderNarrow = () => {
    if (clamped.pane === "choices" && activeGroup) {
      const choiceBudget = Math.max(1, bodyRows - 1);
      return (
        <Box flexDirection="column" flexGrow={1}>
          <MouseTarget
            id="filter-panel:narrow:back"
            active={pointerActive}
            flexShrink={0}
            onClick={() => setState((prev) => ({ ...prev, pane: "groups" }))}
            render={(hover) => (
              <Text
                bold
                color={hover === "idle" ? palette.textDim : palette.accent}
                underline={hover !== "idle"}
              >
                {plain ? activeGroup.label : `← ${activeGroup.label}`}
              </Text>
            )}
          />
          {renderChoiceGrid(activeGroup, space.width, 1, choiceBudget)}
        </Box>
      );
    }

    const totalNarrowRows = groups.length + 1;
    const listBudget = totalNarrowRows > bodyRows ? Math.max(1, bodyRows - 1) : bodyRows;
    const { start, end } = stageWindow(
      Array.from({ length: totalNarrowRows }, () => 1),
      clamped.groupIndex,
      listBudget,
    );

    return (
      <Box flexDirection="column" flexGrow={1}>
        {Array.from({ length: end - start }, (_, offset) => {
          const at = start + offset;
          const selected = at === clamped.groupIndex;
          const group = groups[at];
          if (!group) {
            const countText =
              activeWords.length > 0
                ? `${activeWords.length} ${activeWords.length === 1 ? "filter" : "filters"}`
                : undefined;
            return (
              <MouseTarget
                key="show-results"
                id="filter-panel:narrow:apply"
                lift
                active={pointerActive}
                flexShrink={0}
                onClick={() => onClose({ kind: "apply", filterState: clamped.draft })}
              >
                <StageRow
                  selected={selected}
                  width={space.width}
                  label="Show results"
                  labelColor={palette.accent}
                  end={countText}
                  endColor={palette.muted}
                />
              </MouseTarget>
            );
          }

          const summary = groupSummary(clamped.draft, group);
          const allExcluded =
            summary.length > 0 && summary.split(", ").every((part) => part.startsWith("not "));
          return (
            <MouseTarget
              key={group.key}
              id={`filter-panel:group:${group.key}`}
              lift
              active={pointerActive}
              flexShrink={0}
              onClick={() =>
                setState((prev) => ({
                  ...prev,
                  groupIndex: at,
                  choiceIndex: 0,
                  pane: "choices",
                }))
              }
              onWheel={(direction) =>
                setState((prev) => ({
                  ...prev,
                  groupIndex: Math.max(
                    0,
                    Math.min(totalNarrowRows - 1, prev.groupIndex + (direction === "up" ? -1 : 1)),
                  ),
                }))
              }
            >
              <StageRow
                selected={selected}
                width={space.width}
                label={group.label}
                end={summary || undefined}
                endColor={allExcluded ? palette.dangerText : summary ? palette.ok : undefined}
              />
            </MouseTarget>
          );
        })}
        <StageMore above={start} below={totalNarrowRows - end} />
      </Box>
    );
  };

  return (
    <StagePage
      name="Filters"
      find={{
        value: clamped.typed,
        cursor: editor.cursor,
        focused: pointerActive,
        placeholder: space.width >= 60 ? "Type to find a filter" : "Type to find",
      }}
      aside={space.width >= 56 ? laneAsideLabel(context.lane) : undefined}
      space={space}
      notice={clamped.notice}
      noticeColor={clamped.notice ? palette.warn : undefined}
      keys={keys}
      active={pointerActive}
    >
      <ActiveFiltersStrip
        words={activeWords}
        width={space.width}
        plain={plain}
        active={pointerActive}
        onRemove={handleRemoveWord}
      />
      {spacer > 0 ? <Box height={1} flexShrink={0} /> : null}
      {clamped.typed.trim().length > 0 ? renderMatches() : wide ? renderWide() : renderNarrow()}
    </StagePage>
  );
}

export function openFilterPanel(input: {
  readonly initial: FilterState;
  readonly context: FilterPanelContext;
}): Promise<FilterPanelOutcome> {
  const session = mountRootContent<FilterPanelOutcome>({
    kind: "picker",
    headerLabel: "Filters",
    renderContent: (finish) => (
      <FilterPanel initial={input.initial} context={input.context} onClose={finish} />
    ),
    fallbackValue: { kind: "cancel" },
  });
  return session.result;
}
