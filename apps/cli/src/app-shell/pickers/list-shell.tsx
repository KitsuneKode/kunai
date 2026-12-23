import { useLineEditor } from "@/app-shell/line-editor";
import { defaultPaletteSelectionIndex } from "@/app-shell/palette-ranking";
import {
  listShellOptionKey,
  resolveArmedListOption,
  resolveCompactListShortcut,
  shouldShowListFilter,
} from "@/app-shell/pickers/list-shell-filter";
import type {
  ListShellActionContext,
  ListShellFilterPreference,
  ShellOption,
} from "@/app-shell/pickers/list-shell-types";
import { requestAppShutdown } from "@/app/session/shutdown-request";
import { matchLocalTitles, type LocalTitleEntry } from "@/domain/palette/local-title-index";
import { Box, Text, useInput } from "ink";
import { useEffect, useMemo, useRef, useState } from "react";

import { resolveEscStack, type EscLayer } from "../esc-stack";
import { useSettledValue } from "../hooks/use-settled-value";
import { MouseTarget } from "../mouse/MouseRegions";
import { suppressPosterWhileNavigating } from "../poster-types";
import { confirmLine } from "../primitives/ConfirmStrip";
import { confirmStripKeyDecision, confirmStripOwnsInput } from "../primitives/ConfirmStrip.model";
import { useConfirmStripController } from "../primitives/use-confirm-strip";
import { mountRootContent } from "../root-content-state";
import {
  getCommandAutocompleteTarget,
  getCommandMatches,
  movePaletteSelection,
  paletteSelectableCount,
  resolveHighlightedPaletteRow,
} from "../shell-command-model";
import { CommandPalette } from "../shell-command-ui";
import { ResizeBlocker } from "../shell-primitives";
import { getWindowStart, wrapText } from "../shell-text";
import { palette } from "../shell-theme";
import { PosterOutput } from "../SixelPosterPane";
import { StageAside, StagePage, useStagePageSpace } from "../stage/stage-page";
import { PRESS, type StageKey } from "../stage/stage-parts";
import { layoutStageRow, STAGE_ROW_MAX, StageMore, StageRow } from "../stage/stage-row";
import { StageScreen } from "../stage/stage-screen";
import { toShellAction, type ShellAction } from "../types";
import { usePosterPreview } from "../use-poster-preview";
import { useDebouncedViewportPolicy } from "../use-viewport-policy";

type ListShellActionResult = {
  type: "action";
  action: ShellAction;
  filterQuery: string;
  selectedIndex: number;
};

export type ListShellSubmitResult<T> =
  | { type: "selected"; value: T }
  | { type: "cancelled" }
  | ListShellActionResult;

const EMPTY_TITLE_ENTRIES: readonly LocalTitleEntry[] = [];

function normalizeReservedCommandInput(nextValue: string) {
  if (!nextValue.includes("/")) {
    return { value: nextValue, openCommandPalette: false };
  }

  return {
    value: nextValue.replaceAll("/", ""),
    openCommandPalette: true,
  };
}

export function ListShell<T>({
  title,
  subtitle,
  options,
  initialFilter,
  initialSelectedIndex,
  actionContext,
  filter = "auto",
  onSubmit,
  onCancel,
  onAction,
  onHighlight,
}: {
  title: string;
  subtitle: string;
  options: readonly ShellOption<T>[];
  initialFilter?: string;
  initialSelectedIndex?: number;
  actionContext?: ListShellActionContext;
  filter?: ListShellFilterPreference;
  onSubmit: (value: T) => void;
  onCancel: () => void;
  onAction?: (result: ListShellActionResult) => void;
  /** The row in focus changed, for a page that shows what a choice looks like. */
  onHighlight?: (value: T) => void;
}) {
  const [index, setIndex] = useState(initialSelectedIndex ?? 0);
  const [confirmed, setConfirmed] = useState(false);
  const submitTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const clearPendingSubmit = () => {
    if (submitTimer.current !== null) {
      clearTimeout(submitTimer.current);
      submitTimer.current = null;
    }
  };
  const scheduleSubmit = (value: T) => {
    clearPendingSubmit();
    setConfirmed(true);
    submitTimer.current = setTimeout(() => {
      submitTimer.current = null;
      onSubmit(value);
    }, 150);
  };
  useEffect(
    () => () => {
      if (submitTimer.current !== null) {
        clearTimeout(submitTimer.current);
        submitTimer.current = null;
      }
    },
    [],
  );
  const confirm = useConfirmStripController();
  const [filterQuery, setFilterQuery] = useState(initialFilter ?? "");
  const [commandMode, setCommandMode] = useState(false);
  const [commandInput, setCommandInput] = useState("");
  const [highlightedCommandIndex, setHighlightedCommandIndex] = useState(0);
  const [titleEntries, setTitleEntries] = useState<readonly LocalTitleEntry[]>([]);
  const titleMatches = useMemo(
    () => matchLocalTitles(titleEntries, commandInput),
    [titleEntries, commandInput],
  );
  const viewport = useDebouncedViewportPolicy("picker");
  const filterVisible = shouldShowListFilter(filter, options.length);
  const normalizedFilter = filterVisible ? filterQuery.trim().toLowerCase() : "";
  const filteredOptions = useMemo(() => {
    return options.filter((option) => {
      if (normalizedFilter.length === 0) return true;
      const haystack = `${option.label} ${option.detail ?? ""}`.toLowerCase();
      return haystack.includes(normalizedFilter);
    });
  }, [options, normalizedFilter]);

  const visibleConfirmationIds = useMemo(
    () =>
      filteredOptions.flatMap((option) => {
        const key = listShellOptionKey(option);
        return key === null ? [] : [key];
      }),
    [filteredOptions],
  );

  useEffect(() => {
    confirm.transition({ type: "reconcile", visibleIds: visibleConfirmationIds });
  }, [confirm, visibleConfirmationIds]);

  useEffect(() => {
    if (filteredOptions.length === 0) {
      setIndex(0);
      return;
    }
    setIndex((current) => Math.min(current, filteredOptions.length - 1));
  }, [filteredOptions.length]);

  const selectedOption = filteredOptions[index];
  // Label/detail stay live (cheap text) so the highlight reads instantly; only the
  // heavy poster pipeline is gated on the settled selection so a run of ↑/↓ never
  // spawns a chafa/Kitty subprocess mid-navigation.
  const settledOption = useSettledValue(selectedOption);
  const navigating = selectedOption !== settledOption;

  const highlight = useRef(onHighlight);
  highlight.current = onHighlight;
  useEffect(() => {
    if (selectedOption) highlight.current?.(selectedOption.value);
  }, [selectedOption]);

  const { tooSmall, minColumns, minRows } = viewport;
  const space = useStagePageSpace();
  // A panel only where a row cannot say it all itself.
  const beside =
    space.split &&
    filterVisible &&
    options.some(
      (option) =>
        option.previewImageUrl !== undefined ||
        (option.detail !== undefined &&
          layoutStageRow({ width: Math.min(space.width, STAGE_ROW_MAX), ...rowText(option) })
            .detail !== option.detail),
    );
  const rowWidth = Math.min(beside ? space.listWidth : space.width, STAGE_ROW_MAX);
  // A fact goes on the top row; anything longer is a line of its own.
  const asideFits = subtitle.length <= Math.max(24, Math.floor(space.width / 3));
  const intro =
    asideFits || subtitle.length === 0
      ? []
      : wrapText(subtitle, Math.min(space.width, STAGE_ROW_MAX), 4);
  const maxVisible = Math.max(1, space.rows - 1 - (intro.length > 0 ? intro.length + 1 : 0));

  const { poster } = usePosterPreview(settledOption?.previewImageUrl, {
    rows: 9,
    cols: Math.max(18, Math.min(30, space.sideWidth - 4)),
    enabled: beside && Boolean(settledOption?.previewImageUrl),
    // `settledOption` already absorbs the rapid-navigation burst; the hook only
    // needs a tiny guard on top rather than re-debouncing.
    debounceMs: 16,
    placementSlot: "browse-preview",
  });
  // Sixel must be unregistered while the selection is moving; otherwise each
  // Ink commit repaints the previous title through ConPTY. Kitty owns an
  // independent placement and can remain until the settled selection replaces it.
  const showHeavyPoster =
    poster.kind !== "none" && !(navigating && suppressPosterWhileNavigating(poster));

  // Snapshot title entries once per open — the matcher is a pure in-memory
  // index against this list, so a keystroke never hits storage.
  const openPalette = () => {
    setTitleEntries(actionContext?.localTitles?.() ?? EMPTY_TITLE_ENTRIES);
    setCommandMode(true);
    setHighlightedCommandIndex(0);
    // commandInput deliberately survives close/reopen — `/` keeps the draft.
  };

  const updateFilterQuery = (nextValue: string) => {
    const normalized = normalizeReservedCommandInput(nextValue);
    setFilterQuery(normalized.value);
    if (normalized.openCommandPalette && actionContext) {
      openPalette();
    }
  };
  const filterEditor = useLineEditor({ value: filterQuery, onChange: updateFilterQuery });
  const commandEditor = useLineEditor({
    value: commandInput,
    onChange: (nextValue) => {
      setCommandInput(nextValue);
      setHighlightedCommandIndex(
        defaultPaletteSelectionIndex(
          nextValue,
          actionContext?.commands ?? [],
          matchLocalTitles(titleEntries, nextValue),
        ),
      );
    },
  });

  function activateListPalette(selectionIndex: number) {
    const row = resolveHighlightedPaletteRow(
      commandInput,
      actionContext?.commands ?? [],
      titleMatches,
      selectionIndex,
    );
    if (row?.kind === "command" && row.command.enabled) {
      setCommandMode(false);
      setCommandInput("");
      onAction?.({
        type: "action",
        action: toShellAction(row.command.id),
        filterQuery,
        selectedIndex: index,
      });
    }
    if (row?.kind === "title") {
      setCommandMode(false);
      setCommandInput("");
      setHighlightedCommandIndex(0);
      actionContext?.onTitlePick?.(row.match.entry);
    }
  }

  /** Enter, a number key or a second click. */
  function choose(option: ShellOption<T> | undefined) {
    if (!option || confirmed) return;
    if (!option.destructive) {
      scheduleSubmit(option.value);
      return;
    }
    const targetId = listShellOptionKey(option);
    const armed = targetId ? resolveArmedListOption(filteredOptions, targetId) : null;
    if (!targetId || armed?.kind !== "one") return;
    confirm.transition({
      type: "arm",
      targetId,
      label: option.label,
      verb: option.confirmVerb ?? "confirm",
      executingLabel: `Applying ${option.label}`,
      visibleIds: visibleConfirmationIds,
    });
  }

  useInput((input, key) => {
    const confirmState = confirm.getState();
    if ((input === "c" && key.ctrl) || input === "\x03") {
      requestAppShutdown({ reason: "SIGINT", exitCode: 130 });
    }

    if (key.escape) {
      const layers: EscLayer[] = [
        ...(confirmState.kind !== "idle" ? [{ kind: "confirm" } as const] : []),
        ...(commandMode
          ? [{ kind: "prompt" } as const]
          : [{ kind: "filter", query: filterQuery } as const, { kind: "picker" } as const]),
      ];
      const action = resolveEscStack(layers);
      if (action === "cancel-confirmation") confirm.transition({ type: "cancel" });
      if (action === "cancel-prompt") {
        // Close only — the draft survives so a `/` reopen resumes the query.
        setCommandMode(false);
        setHighlightedCommandIndex(0);
      }
      if (action === "clear-filter") setFilterQuery("");
      if (action === "cancel-picker") {
        clearPendingSubmit();
        onCancel();
      }
      return;
    }

    const confirmDecision = confirmStripKeyDecision(confirmState.kind, input, key, {
      continueOnVerticalArrows: true,
    });
    if (confirmDecision === "execute") {
      const confirmation = confirm.transition({ type: "confirm" });
      const resolved = resolveArmedListOption(filteredOptions, confirmation.effect?.targetId);
      if (resolved.kind === "one") {
        scheduleSubmit(resolved.option.value);
      } else {
        confirm.transition({
          type: "fail",
          message:
            resolved.kind === "ambiguous"
              ? "That confirmation matches more than one row"
              : "That row is no longer visible",
        });
      }
      return;
    }
    if (confirmDecision === "cancel") {
      confirm.transition({ type: "cancel" });
      return;
    }
    if (confirmDecision === "cancel-and-continue") confirm.transition({ type: "cancel" });
    if (confirmDecision === "hold") return;

    if (commandMode) {
      const matches = getCommandMatches(commandInput, actionContext?.commands ?? []);

      if (key.return) {
        activateListPalette(highlightedCommandIndex);
        return;
      }
      if (key.tab) {
        const target = getCommandAutocompleteTarget(
          commandInput,
          actionContext?.commands ?? [],
          highlightedCommandIndex,
        );
        if (target) {
          commandEditor.setValue(target.aliases[0] ?? target.id);
          const nextIndex = matches.findIndex((candidate) => candidate.id === target.id);
          setHighlightedCommandIndex(nextIndex >= 0 ? nextIndex : 0);
        }
        return;
      }
      const selectable = paletteSelectableCount(
        commandInput,
        actionContext?.commands ?? [],
        titleMatches,
      );
      if (key.upArrow) {
        setHighlightedCommandIndex((current) => movePaletteSelection(selectable, current, -1));
        return;
      }
      if (key.downArrow) {
        setHighlightedCommandIndex((current) => movePaletteSelection(selectable, current, 1));
        return;
      }
      if (commandEditor.handleInput(input, key)) {
        return;
      }
      return;
    }

    if (input === "/" && actionContext) {
      openPalette();
      return;
    }

    if (!filterVisible && /^[\p{L}\p{N}]$/u.test(input) && !key.ctrl && !key.meta) {
      const shortcutIndex = resolveCompactListShortcut(input, filteredOptions);
      const shortcutOption = shortcutIndex === null ? undefined : filteredOptions[shortcutIndex];
      if (shortcutIndex !== null && shortcutOption && !confirmed) {
        setIndex(shortcutIndex);
        choose(shortcutOption);
      }
      return;
    }

    if (key.return) {
      choose(filteredOptions[index]);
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
    if (filterVisible && !key.tab) filterEditor.handleInput(input, key);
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

  const palettePanel =
    commandMode && actionContext ? (
      <CommandPalette
        pointer={{
          select: setHighlightedCommandIndex,
          activate: activateListPalette,
          close: () => {
            setCommandMode(false);
            setHighlightedCommandIndex(0);
          },
        }}
        input={commandInput}
        cursor={commandEditor.cursor}
        commands={actionContext.commands}
        highlightedIndex={highlightedCommandIndex}
        titleMatches={titleMatches}
        width={space.width}
      />
    ) : null;

  const asking = confirmStripOwnsInput(confirm.state);
  const keys: readonly StageKey[] = asking
    ? [
        ...(confirm.state.kind === "armed" ? [{ key: "Y", label: "yes", press: "y" }] : []),
        { key: "Esc", label: "no", press: PRESS.escape },
      ]
    : [
        ...(selectedOption ? [{ key: "Enter", label: "choose", press: PRESS.enter }] : []),
        ...(actionContext ? [{ key: "/", label: "commands", press: PRESS.slash }] : []),
        { key: "Esc", label: filterQuery ? "clear" : "back", press: PRESS.escape },
      ];
  const asked = confirmLine(confirm.state);

  const first = getWindowStart(index, filteredOptions.length, maxVisible);
  const shown = filteredOptions.slice(first, first + maxVisible);
  const rows = (
    <Box flexDirection="column" width={rowWidth} flexShrink={0}>
      {shown.map((option, offset) => {
        const at = first + offset;
        const selected = at === index;
        return (
          <MouseTarget
            key={listShellOptionKey(option) ?? `${option.label}:${at}`}
            id={`list-shell:row:${at}`}
            active={!asking && !commandMode && !confirmed}
            flexShrink={0}
            onClick={() => (selected ? choose(option) : setIndex(at))}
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
              selected={selected}
              width={rowWidth}
              {...rowText(option)}
              end={
                option.chips
                  ? undefined
                  : filterVisible
                    ? undefined
                    : (option.shortcut ?? numberFor(at))
              }
              chips={option.chips}
              quiet={option.disabled}
              labelColor={option.destructive ? palette.warn : undefined}
            />
          </MouseTarget>
        );
      })}
      <StageMore above={first} below={filteredOptions.length - first - shown.length} />
    </Box>
  );

  // Nothing to look through: one question, asked the way every other one is.
  if (!filterVisible && !palettePanel) {
    return (
      <StageScreen
        title={title}
        keys={keys}
        lines={(width) =>
          2 + wrapText(subtitle, Math.min(width, 72), 6).length + options.length + (asked ? 2 : 0)
        }
      >
        {({ width }) => (
          <>
            {subtitle
              ? wrapText(subtitle, Math.min(width, 72), 6).map((line) => (
                  <Text key={line} color={palette.textDim}>
                    {line}
                  </Text>
                ))
              : null}
            <Box marginTop={1} flexDirection="column" flexShrink={0}>
              {rows}
            </Box>
            {asked ? (
              <Box marginTop={1}>
                <Text color={asked.color}>{asked.text}</Text>
              </Box>
            ) : null}
          </>
        )}
      </StageScreen>
    );
  }

  return (
    <StagePage
      name={title}
      find={{ value: filterQuery, cursor: filterEditor.cursor, focused: !asking }}
      aside={asideFits ? subtitle : undefined}
      space={space}
      notice={asked?.text}
      noticeColor={asked?.color}
      keys={keys}
      panel={palettePanel}
    >
      {intro.length > 0 ? (
        <Box flexDirection="column" marginBottom={1} flexShrink={0}>
          {intro.map((line) => (
            <Text key={line} color={palette.textDim}>
              {line}
            </Text>
          ))}
        </Box>
      ) : null}
      {filteredOptions.length === 0 ? (
        <Text color={palette.muted}>{`Nothing here called ${filterQuery.trim()}`}</Text>
      ) : (
        <Box justifyContent="space-between" overflow="hidden">
          {rows}
          {beside && selectedOption ? (
            <StageAside
              title={selectedOption.label}
              text={selectedOption.detail}
              width={space.sideWidth}
              rows={space.rows}
            >
              {showHeavyPoster ? (
                <Box marginTop={1}>
                  <PosterOutput poster={poster} />
                </Box>
              ) : null}
            </StageAside>
          ) : null}
        </Box>
      )}
    </StagePage>
  );
}

/** Rows can be picked by number while there are only a few of them. */
function numberFor(index: number): string | undefined {
  return index < 9 ? String(index + 1) : undefined;
}

function rowText(option: { readonly label: string; readonly detail?: string }) {
  return { label: option.label, detail: option.detail };
}

export function openListShell<T>({
  title,
  subtitle,
  options,
  initialFilter,
  initialSelectedIndex,
  actionContext,
  filter = "auto",
  onHighlight,
}: {
  title: string;
  subtitle: string;
  options: readonly ShellOption<T>[];
  initialFilter?: string;
  initialSelectedIndex?: number;
  actionContext?: ListShellActionContext;
  filter?: ListShellFilterPreference;
  onHighlight?: (value: T) => void;
}): Promise<T | null> {
  let filterQuery = initialFilter ?? "";
  let selectedIndex = initialSelectedIndex ?? 0;

  const run = async (): Promise<T | null> => {
    while (true) {
      const session = mountRootContent<ListShellSubmitResult<T>>({
        kind: "picker",
        renderContent: (finish) => (
          <ListShell
            title={title}
            subtitle={subtitle}
            options={options}
            initialFilter={filterQuery}
            initialSelectedIndex={selectedIndex}
            actionContext={actionContext}
            filter={filter}
            onSubmit={(value) => finish({ type: "selected", value })}
            onCancel={() => finish({ type: "cancelled" })}
            onAction={(action) => finish(action)}
            onHighlight={onHighlight}
          />
        ),
        fallbackValue: { type: "cancelled" },
      });

      const result = await session.result;
      if (result.type === "selected") return result.value;
      if (result.type === "cancelled") return null;

      const actionResult = await Promise.resolve(
        actionContext?.onAction(result.action) ?? "unhandled",
      );
      if (actionResult === "quit") {
        requestAppShutdown({ reason: "shell-quit", exitCode: 0 });
      }
      filterQuery = result.filterQuery;
      selectedIndex = result.selectedIndex;
    }
  };

  return run();
}
