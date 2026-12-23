import { useLineEditor } from "@/app-shell/line-editor";
import { MouseTarget } from "@/app-shell/mouse/MouseRegions";
import { plainCheckboxText, plainModeEnabled } from "@/app-shell/plain-mode";
import { mountRootContent } from "@/app-shell/root-content-state";
import { ResizeBlocker } from "@/app-shell/shell-primitives";
import { getWindowStart, measureColumns } from "@/app-shell/shell-text";
import { palette } from "@/app-shell/shell-theme";
import { StagePage, useStagePageSpace } from "@/app-shell/stage/stage-page";
import { PRESS } from "@/app-shell/stage/stage-parts";
import { STAGE_ROW_MAX, StageMore, StageRow } from "@/app-shell/stage/stage-row";
import { useDebouncedViewportPolicy } from "@/app-shell/use-viewport-policy";
import { requestAppShutdown } from "@/app/session/shutdown-request";
import { Box, Text, useInput } from "ink";
import React, { useEffect, useMemo, useRef, useState } from "react";

export type ListOption<T> = {
  value: T;
  label: string;
  detail?: string;
};

/**
 * Toggle all currently visible options without losing selections outside the
 * active filter. If every visible option is already checked, uncheck those
 * visible options; otherwise check every visible option.
 */
export function toggleVisibleChecklistSelection<T>(
  selected: ReadonlySet<T>,
  visibleOptions: readonly ListOption<T>[],
): Set<T> {
  const next = new Set(selected);
  if (visibleOptions.length === 0) return next;
  const allVisibleSelected = visibleOptions.every((option) => next.has(option.value));
  for (const option of visibleOptions) {
    if (allVisibleSelected) next.delete(option.value);
    else next.add(option.value);
  }
  return next;
}

/** Exported for tests; callers mount it through `openChecklistShell`. */
export function ChecklistShell<T>({
  title,
  subtitle,
  options,
  initialFilter,
  initialSelectedIndex,
  onSubmit,
  onCancel,
}: {
  title: string;
  subtitle: string;
  options: readonly ListOption<T>[];
  initialFilter?: string;
  initialSelectedIndex?: number;
  onSubmit: (values: T[]) => void;
  onCancel: () => void;
}) {
  const [index, setIndex] = useState(initialSelectedIndex ?? 0);
  const [confirmed, setConfirmed] = useState(false);
  const [filterQuery, setFilterQuery] = useState(initialFilter ?? "");
  const [selectedSet, setSelectedSet] = useState<Set<T>>(new Set());

  // The confirm flash defers onSubmit so the checkmark is visible. If the shell
  // unmounts inside that window (Ctrl-C, route change), the pending callback
  // must not fire into a torn-down tree.
  const confirmTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    return () => {
      if (confirmTimer.current) clearTimeout(confirmTimer.current);
    };
  }, []);

  const viewport = useDebouncedViewportPolicy("picker");
  const normalizedFilter = filterQuery.trim().toLowerCase();

  const filteredOptions = useMemo(() => {
    return options.filter((option) => {
      if (normalizedFilter.length === 0) return true;
      const haystack = `${option.label} ${option.detail ?? ""}`.toLowerCase();
      return haystack.includes(normalizedFilter);
    });
  }, [options, normalizedFilter]);

  useEffect(() => {
    if (filteredOptions.length === 0) {
      setIndex(0);
      return;
    }
    setIndex((current) => Math.min(current, filteredOptions.length - 1));
  }, [filteredOptions.length]);

  const { tooSmall, minColumns, minRows } = viewport;
  const space = useStagePageSpace();
  const filterEditor = useLineEditor({
    value: filterQuery,
    onChange: setFilterQuery,
  });

  const toggleOption = (option: ListOption<T>) =>
    setSelectedSet((current) => {
      const next = new Set(current);
      if (next.has(option.value)) next.delete(option.value);
      else next.add(option.value);
      return next;
    });
  // Enter and the footer's confirm tap: the checked set, or the cursor row.
  const confirmSelection = () => {
    if (confirmed) return;
    const valuesToSubmit =
      selectedSet.size > 0
        ? Array.from(selectedSet)
        : filteredOptions[index]
          ? [filteredOptions[index].value]
          : [];
    if (valuesToSubmit.length === 0) return;
    setConfirmed(true);
    confirmTimer.current = setTimeout(() => {
      onSubmit(valuesToSubmit);
    }, 150);
  };
  const toggleAllVisible = () =>
    setSelectedSet((current) => toggleVisibleChecklistSelection(current, filteredOptions));

  useInput((input, key) => {
    if ((input === "c" && key.ctrl) || input === "\x03") {
      requestAppShutdown({ reason: "SIGINT", exitCode: 130 });
      return;
    }
    if (key.escape) {
      if (filterQuery.length > 0) {
        setFilterQuery("");
        return;
      }
      onCancel();
      return;
    }
    if (key.upArrow && filteredOptions.length > 0) {
      setIndex((current) => (current - 1 + filteredOptions.length) % filteredOptions.length);
      return;
    }
    if (key.downArrow && filteredOptions.length > 0) {
      setIndex((current) => (current + 1) % filteredOptions.length);
      return;
    }
    if (input === "a" && key.ctrl) {
      toggleAllVisible();
      return;
    }
    if (input === " " && !filterQuery) {
      const selected = filteredOptions[index];
      if (selected) toggleOption(selected);
      return;
    }
    if (key.return) {
      confirmSelection();
      return;
    }
    filterEditor.handleInput(input, key);
  });

  if (tooSmall) {
    return (
      <ResizeBlocker
        columns={viewport.columns}
        rows={viewport.rows}
        minColumns={minColumns}
        minRows={minRows}
      />
    );
  }

  const plain = plainModeEnabled();
  const width = Math.min(space.width, STAGE_ROW_MAX);
  const visible = filteredOptions.length > space.rows ? Math.max(1, space.rows - 1) : space.rows;
  const first = getWindowStart(index, filteredOptions.length, visible);
  const shown = filteredOptions.slice(first, first + visible);
  const mark = (option: ListOption<T>) => plainCheckboxText(selectedSet.has(option.value), plain);
  const names = options.map((option) => measureColumns(`${mark(option)} ${option.label}`));
  const labelColumns = Math.max(1, ...names);
  const chosen = selectedSet.size;
  const typing = filterQuery.length > 0;

  return (
    <StagePage
      name={title}
      find={{ value: filterQuery, cursor: filterEditor.cursor }}
      aside={chosen > 0 ? `${chosen} chosen` : subtitle}
      space={space}
      keys={[
        ...(filteredOptions.length > 0
          ? [
              {
                key: "Enter",
                label: chosen > 1 ? `use these ${chosen}` : "use this one",
                press: PRESS.enter,
              },
              // Space is a letter while something is typed.
              ...(typing ? [] : [{ key: "Space", label: "tick", press: PRESS.space }]),
              { key: "Ctrl+A", label: typing ? "tick what is shown" : "tick all", press: "\x01" },
            ]
          : []),
        { key: "Esc", label: typing ? "clear" : "back", press: PRESS.escape },
      ]}
    >
      <Box flexDirection="column" width={width} flexShrink={0}>
        {shown.map((option, offset) => {
          const at = first + offset;
          // One click ticks and moves there: a tick is undone by another click,
          // and nothing runs until Enter.
          return (
            <MouseTarget
              key={`${option.label}-${option.detail ?? ""}`}
              id={`checklist:row:${at}`}
              active={!confirmed}
              flexShrink={0}
              onClick={() => {
                setIndex(at);
                toggleOption(option);
              }}
              onWheel={(direction) =>
                setIndex((current) =>
                  Math.max(
                    0,
                    Math.min(filteredOptions.length - 1, current + (direction === "up" ? -1 : 1)),
                  ),
                )
              }
            >
              <StageRow
                selected={at === index}
                width={width}
                label={`${mark(option)} ${option.label}`}
                detail={option.detail}
                labelColumns={labelColumns <= width * 0.6 ? labelColumns : undefined}
                labelColor={selectedSet.has(option.value) ? palette.accent : undefined}
              />
            </MouseTarget>
          );
        })}
        {filteredOptions.length === 0 ? (
          <Text color={palette.muted}>{`Nothing here called ${filterQuery.trim()}`}</Text>
        ) : null}
        <StageMore above={first} below={filteredOptions.length - first - shown.length} />
      </Box>
    </StagePage>
  );
}

export function openChecklistShell<T>({
  title,
  subtitle,
  options,
  initialFilter,
  initialSelectedIndex,
}: {
  title: string;
  subtitle: string;
  options: readonly ListOption<T>[];
  initialFilter?: string;
  initialSelectedIndex?: number;
}): Promise<T[] | null> {
  const session = mountRootContent<{ type: "selected"; values: T[] } | { type: "cancelled" }>({
    kind: "picker",
    renderContent: (
      finish: (res: { type: "selected"; values: T[] } | { type: "cancelled" }) => void,
    ) => (
      <ChecklistShell
        title={title}
        subtitle={subtitle}
        options={options}
        initialFilter={initialFilter}
        initialSelectedIndex={initialSelectedIndex}
        onSubmit={(values) => finish({ type: "selected", values })}
        onCancel={() => finish({ type: "cancelled" })}
      />
    ),
    fallbackValue: { type: "cancelled" },
  });

  return session.result.then((result) => (result.type === "selected" ? result.values : null));
}
