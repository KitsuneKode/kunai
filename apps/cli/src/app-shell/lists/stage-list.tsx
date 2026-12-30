// The one list every screen about your things is
//
// Arrows choose, Enter does the main thing, letters find. Right arrow or a
// right click opens what else the row can do. Artwork sits behind the text
// where the terminal can put it there, beside it where it can.

import { Box, Text, useInput } from "ink";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { isUndoKey } from "../keybinding-runtime";
import { useLineEditor } from "../line-editor";
import { MouseTarget } from "../mouse/MouseRegions";
import { plainModeEnabled } from "../plain-mode";
import { LineEditorText } from "../shell-command-ui";
import { truncateLine, wrapText } from "../shell-text";
import { palette } from "../shell-theme";
import type { RowCommand } from "../stage/browse-row-command";
import { StageBackdrop, supportsStageBackdrop } from "../stage/stage-backdrop";
import {
  PRESS,
  StageKeyRow,
  stageMargin,
  StageTabs,
  type StageKey,
  type StageTab,
} from "../stage/stage-parts";
import { useStageMounted } from "../stage/stage-store";
import { useStageArtwork } from "../stage/use-stage-artwork";
import { useViewportPolicy } from "../use-viewport-policy";
import { useListHost } from "./list-host-context";
import {
  listWindow,
  matchesWords,
  moveId,
  queryWords,
  REMOVE_ACTION,
  type ListAction,
  type ListRow,
} from "./list-model";
import { ListRowLine } from "./list-row-line";
import { ListEmpty, type ListEmptyState } from "./stage-list-empty";
import { ListActions, ListSide } from "./stage-list-side";

/** Under this many columns the actions take the list's place instead of its side. */
const SPLIT_FROM = 76;

/** A command with no entry here is not something a list row can do. */
const ROW_COMMAND_ACTIONS: Readonly<Partial<Record<RowCommand, string>>> = {
  details: "details",
  bookmark: "save",
  favorite: "favorite",
  follow: "follow",
  "playlist-add": "queue",
  download: "download",
};

export type StageListProps<T> = {
  readonly name: string;
  readonly queueSheet?: boolean;
  readonly queueShortcut?: boolean;
  /** One fact about the whole list, top right. */
  readonly aside?: string;
  readonly tabs?: readonly StageTab[];
  readonly tab?: string;
  readonly onTab?: (id: string) => void;
  readonly items: readonly T[];
  readonly idOf: (item: T) => string;
  /** What typing looks through, lower case. */
  readonly textOf: (item: T) => string;
  /** Called for visible rows only. */
  readonly rowOf: (item: T) => ListRow;
  readonly groupOf?: (item: T) => string | undefined;
  /** The first one is what Enter does. */
  readonly actionsOf: (item: T) => readonly ListAction[];
  /** Actions on the whole list, under the row's own. */
  readonly tools?: readonly ListAction[];
  /** The full new order, once per move. Absent: the list has a fixed order. */
  readonly onReorder?: (ids: readonly string[], moved: string) => void;
  readonly loading?: string;
  readonly empty: ListEmptyState;
  /** The last thing that happened, above the keys. */
  readonly notice?: string | null;
  /** This list was opened from another one: Esc returns there. */
  readonly onBack?: () => void;
};

type ListState = {
  readonly expanded: boolean;
  readonly id: string | null;
  readonly index: number;
  readonly query: string;
  /** The action in focus, or null while the list has the keys. */
  readonly menu: number | null;
  readonly confirm: ListAction | null;
};

export function StageList<T>(props: StageListProps<T>) {
  const { items, idOf, textOf, rowOf, groupOf, actionsOf, tools, onReorder, tabs, tab, onTab } =
    props;
  const host = useListHost();
  const viewport = useViewportPolicy("browse");
  const plain = plainModeEnabled();
  const canFold = props.queueSheet && !plain && viewport.columns >= 56 && viewport.rows >= 18;
  useStageMounted(true);

  // Keys can arrive faster than frames. The ref is what the next key reads.
  const { remember } = host;
  const place = `row:${props.name}`;
  const [state, setState] = useState<ListState>(() => ({
    expanded: items.length > 6,
    id: host.recall(place) ?? null,
    index: 0,
    query: "",
    menu: null,
    confirm: null,
  }));
  const { expanded } = state;
  const compact = canFold && !expanded && !host.commandMode;
  const live = useRef(state);
  const patch = useCallback(
    (next: Partial<ListState>) => {
      live.current = { ...live.current, ...next };
      if (next.id) remember(place, next.id);
      setState(live.current);
    },
    [place, remember],
  );

  const texts = useMemo(() => items.map(textOf), [items, textOf]);
  const found = useRef<{ texts: readonly string[]; query: string; shown: readonly T[] } | null>(
    null,
  );
  const shownFor = (query: string): readonly T[] => {
    const last = found.current;
    if (last && last.texts === texts && last.query === query) return last.shown;
    const words = queryWords(query);
    const shown =
      words.length === 0
        ? items
        : items.filter((_item, index) => matchesWords(texts[index] ?? "", words));
    found.current = { texts, query, shown };
    return shown;
  };

  const [dragged, setDragged] = useState<{
    readonly id: string;
    readonly order: readonly string[];
  } | null>(null);
  const drag = useRef(dragged);
  const plainShown = shownFor(state.query);
  const shown = useMemo(() => {
    if (!dragged) return plainShown;
    const byId = new Map(plainShown.map((item) => [idOf(item), item]));
    return dragged.order.flatMap((id) => byId.get(id) ?? []);
  }, [dragged, plainShown, idOf]);

  const indexIn = (list: readonly T[], at: Pick<ListState, "id" | "index">): number => {
    const here = list[at.index];
    if (here !== undefined && (at.id === null || idOf(here) === at.id)) return at.index;
    const moved = at.id === null ? -1 : list.findIndex((item) => idOf(item) === at.id);
    return moved >= 0 ? moved : Math.max(0, Math.min(list.length - 1, at.index));
  };
  const selectedIndex = indexIn(shown, state);
  const selectedItem = shown[selectedIndex];
  const selectedRow = selectedItem === undefined ? undefined : rowOf(selectedItem);
  const actionsFor = (item: T | undefined): readonly ListAction[] => {
    const own = item === undefined ? [] : actionsOf(item);
    // What belongs to the whole list stands a little apart from what the row does.
    const [first, ...rest] = tools ?? [];
    return first ? [...own, { ...first, apart: own.length > 0 }, ...rest] : own;
  };
  const actions = actionsFor(selectedItem);
  // With no row to choose, the keys go straight to what the list itself offers.
  const toolsOnly = shown.length === 0 && state.query === "" && actions.length > 0;
  const focus = state.menu ?? (toolsOnly ? 0 : null);
  const close = () => (props.onBack ?? host.onClose)();

  const current = () => {
    const list = shownFor(live.current.query);
    const index = indexIn(list, live.current);
    return { list, index, item: list[index] };
  };
  const select = (list: readonly T[], index: number) => {
    const item = list[index];
    if (item !== undefined) patch({ id: idOf(item), index });
  };
  const move = (delta: number, wrap = false) => {
    const { list, index } = current();
    if (list.length === 0) return;
    const next = index + delta;
    if (wrap && next < 0) select(list, list.length - 1);
    else if (wrap && next >= list.length) select(list, 0);
    else select(list, Math.max(0, Math.min(list.length - 1, next)));
  };

  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  /** The notice from before the running action, so its own words can take over. */
  const [oldNotice, setOldNotice] = useState(props.notice);
  const running = useRef(false);
  const run = (action: ListAction | undefined, confirmed = false) => {
    if (!action || running.current) return;
    setFailure(null);
    setOldNotice(props.notice);
    if (action.opensMenu) {
      patch({ menu: 1 });
      return;
    }
    if (action.confirm && !confirmed) {
      patch({ confirm: action });
      return;
    }
    patch({ menu: null, confirm: null });
    let result: void | Promise<void>;
    try {
      result = action.run();
    } catch (error) {
      setFailure(error instanceof Error ? error.message : String(error));
      return;
    }
    if (!result) return;
    running.current = true;
    setBusy(true);
    void result
      .catch((error: unknown) => {
        setFailure(error instanceof Error ? error.message : String(error));
      })
      .finally(() => {
        running.current = false;
        setBusy(false);
      });
  };

  const editor = useLineEditor({
    value: state.query,
    onChange: (query) => patch({ query, id: null, index: 0 }),
  });

  const switchTab = (delta: 1 | -1) => {
    if (!tabs || !onTab || tabs.length < 2) return;
    const at = tabs.findIndex((candidate) => candidate.id === tab);
    const next = tabs[(at + delta + tabs.length) % tabs.length];
    if (next) onTab(next.id);
  };
  // Another tab is another list: start at its top.
  const seenTab = useRef(tab);
  useEffect(() => {
    if (seenTab.current === tab) return;
    seenTab.current = tab;
    patch({ id: null, index: 0, menu: null, confirm: null });
  }, [patch, tab]);

  const canReorder = Boolean(onReorder) && state.query === "";
  const reorder = (delta: 1 | -1) => {
    const { list, index, item } = current();
    if (!onReorder || live.current.query !== "" || item === undefined) return;
    const id = idOf(item);
    const ids = list.map(idOf);
    const next = moveId(ids, id, index + delta);
    if (next === ids) return;
    patch({ id });
    onReorder(next, id);
  };

  useInput(
    (input, key) => {
      const now = live.current;
      if (now.confirm) {
        if (key.return) run(now.confirm, true);
        else if (key.escape || input === "n") patch({ confirm: null });
        return;
      }
      if (isUndoKey(input, key) && key.ctrl) {
        if (host.undo?.hasLiveUndo()) host.undo.undoLatest();
        return;
      }
      const row = current().item;
      if (canFold && !now.query && key.ctrl && input === "e") {
        patch({ expanded: !now.expanded });
        return;
      }
      if (props.queueShortcut && key.ctrl && input === "n" && row) {
        run(actionsFor(row).find((action) => action.id === "queue"));
        return;
      }
      if (props.queueSheet && key.ctrl && input === "n" && row) {
        run(actionsFor(row).find((action) => action.id === REMOVE_ACTION));
        return;
      }
      const alone = row === undefined && now.query === "" && (tools?.length ?? 0) > 0;
      if ((now.menu !== null || alone) && !key.tab) {
        const at = now.menu ?? 0;
        const list = actionsFor(row);
        if (key.escape && alone) close();
        else if (key.escape || key.leftArrow) patch({ menu: null });
        else if (input === "?") host.onHelp();
        else if (key.return) run(list[at]);
        else if (key.delete) run(list.find((action) => action.id === REMOVE_ACTION));
        else if (key.upArrow || key.downArrow) {
          const next = at + (key.upArrow ? -1 : 1);
          patch({ menu: (next + list.length) % list.length });
        }
        return;
      }
      if (key.escape) {
        if (now.query) editor.setValue("");
        else if (canFold && now.expanded) patch({ expanded: false });
        else close();
        return;
      }
      if (key.return) return run(actionsFor(current().item)[0]);
      if (key.tab) return switchTab(key.shift ? -1 : 1);
      if (key.shift && (key.upArrow || key.downArrow)) return reorder(key.upArrow ? -1 : 1);
      if (key.upArrow) return move(-1, true);
      if (key.downArrow) return move(1, true);
      if (key.pageUp || key.pageDown) return move((key.pageUp ? -1 : 1) * page.current);
      if (key.home) return move(-current().list.length);
      if (key.end) return move(current().list.length);
      if (key.delete) {
        return run(actionsFor(current().item).find((action) => action.id === REMOVE_ACTION));
      }
      const opensMenu =
        (key.rightArrow && editor.cursor >= now.query.length) || (input === " " && !now.query);
      if (opensMenu) {
        if (actionsFor(current().item).length > 0) patch({ menu: 0 });
        return;
      }
      if (input === "?" && !now.query) return host.onHelp();
      if (input.startsWith("/") && !key.ctrl && !key.meta) return;
      if (items.length === 0 && !now.query) return;
      editor.handleInput(input, key);
    },
    { isActive: !host.commandMode },
  );

  const { rowCommands } = host;
  useEffect(() => {
    rowCommands.current = {
      can: (command) =>
        selectedItem !== undefined &&
        (command === "menu" ||
          actions.some((action) => action.id === ROW_COMMAND_ACTIONS[command])),
      run: (command) => {
        if (command === "menu") patch({ menu: 0 });
        else run(actions.find((action) => action.id === ROW_COMMAND_ACTIONS[command]));
      },
    };
    return () => {
      rowCommands.current = null;
    };
  });

  // -- layout ----------------------------------------------------------------
  const margin = plain ? 0 : stageMargin(viewport.columns);
  const available = Math.max(24, viewport.columns - 2 - margin * 2);
  const width = compact ? Math.min(84, available - 4) : available;
  const surfaceRows = compact
    ? Math.min(viewport.rows - 4, Math.max(12, 7 + items.length * 3), 24)
    : viewport.rows - 2;
  const roomy = surfaceRows >= 20;
  const hasTabs = Boolean(tabs && tabs.length > 1);
  const bodyRows = Math.max(2, surfaceRows - 1 - (hasTabs ? (roomy ? 2 : 1) : 0) - 1 - 2);
  const split = !compact && !plain && !viewport.zen && width >= SPLIT_FROM;
  const listWidth = split ? Math.floor(width * 0.54) : width;
  const sideWidth = width - listWidth - 4;
  const gap = bodyRows >= 24 ? 1 : 0;

  const groupAt = (index: number) => {
    const item = shown[index];
    return item === undefined ? undefined : groupOf?.(item);
  };
  const headed = (index: number, leading: boolean) => {
    const group = groupAt(index);
    return group !== undefined && (leading || group !== groupAt(index - 1));
  };
  const [first, setFirst] = useState(0);
  const window = listWindow({
    count: shown.length,
    selected: selectedIndex,
    first,
    // One line at the end says how much more there is.
    budget: bodyRows - 1,
    heightOf: (index, leading) =>
      2 + gap + (headed(index, leading) ? 1 + (leading || gap ? 0 : 1) : 0),
  });
  if (window.first !== first) setFirst(window.first);
  const page = useRef(1);
  page.current = Math.max(1, window.last - window.first);

  const pointer = useRef<string | null>(null);
  const pointerActive = !host.commandMode && !state.confirm;
  const artwork = useStageArtwork(compact ? undefined : selectedRow?.art, { online: host.online });
  const backdrop = supportsStageBackdrop() && !viewport.zen;
  const menuOpen = state.menu !== null;
  const below = shown.length - 1 - window.last;
  const more = [window.first > 0 ? `${window.first} above` : "", below > 0 ? `${below} more` : ""]
    .filter(Boolean)
    .join(", ");

  const endDrag = () => {
    const held = drag.current;
    drag.current = null;
    setDragged(null);
    if (!held || !onReorder) return;
    const before = shownFor(live.current.query).map(idOf);
    if (before.some((id, index) => held.order[index] !== id)) onReorder(held.order, held.id);
  };
  const dragOver = (id: string, over: string | null) => {
    const target = over?.startsWith(ROW_REGION) ? over.slice(ROW_REGION.length) : null;
    const order = drag.current?.order ?? shownFor(live.current.query).map(idOf);
    const next = target && target !== id ? moveId(order, id, order.indexOf(target)) : order;
    if (drag.current && next === drag.current.order) return;
    drag.current = { id, order: next };
    setDragged(drag.current);
    patch({ id });
  };

  const rows = shown.slice(window.first, window.last + 1).map((item, offset) => {
    const index = window.first + offset;
    const id = idOf(item);
    const selected = index === selectedIndex;
    const heading = headed(index, offset === 0) ? groupAt(index) : undefined;
    return (
      <Box
        key={id}
        flexDirection="column"
        flexShrink={0}
        marginTop={heading && offset > 0 && !gap ? 1 : 0}
        marginBottom={gap}
      >
        {heading ? (
          <Text bold color={palette.muted}>
            {`  ${truncateLine(heading, listWidth - 2)}`}
          </Text>
        ) : null}
        <MouseTarget
          id={`${ROW_REGION}${id}`}
          active={pointerActive}
          flexShrink={0}
          flexDirection="column"
          onHover={() => {
            if (live.current.menu === null) patch({ id, index });
          }}
          onWheel={(direction) => move(direction === "up" ? -1 : 1)}
          onClick={() => {
            const again = pointer.current === id && selected && !menuOpen;
            pointer.current = again ? null : id;
            if (again) run(actionsFor(item)[0]);
            else patch({ id, index, menu: null });
          }}
          onRightClick={() => {
            pointer.current = null;
            patch({ id, index, menu: 0 });
          }}
          onDrag={canReorder ? (over) => dragOver(id, over) : undefined}
          onDragEnd={canReorder ? endDrag : undefined}
        >
          <ListRowLine
            row={selected && selectedRow ? selectedRow : rowOf(item)}
            selected={selected}
            held={dragged?.id === id}
            width={listWidth}
          />
        </MouseTarget>
      </Box>
    );
  });

  const side = selectedRow ? (
    <ListSide
      row={selectedRow}
      actions={actions}
      focus={focus}
      width={split ? sideWidth : width}
      rows={bodyRows}
      art={backdrop || viewport.zen ? undefined : artwork}
      active={pointerActive}
      onRun={(index) => run(actions[index])}
    />
  ) : null;

  const sizeKey =
    canFold && !state.query
      ? [{ key: "Ctrl+E", label: expanded ? "compact" : "expand", press: "\x05" }]
      : [];
  const keys: readonly StageKey[] = state.confirm
    ? [
        { key: "Enter", label: "yes", press: PRESS.enter },
        { key: "Esc", label: "no", press: PRESS.escape },
      ]
    : menuOpen || toolsOnly
      ? [
          { key: "Enter", label: "choose", press: PRESS.enter },
          ...sizeKey,
          ...(toolsOnly && hasTabs ? [{ key: "Tab", label: "next list", press: PRESS.tab }] : []),
          { key: "Esc", label: menuOpen || props.onBack ? "back" : "close", press: PRESS.escape },
        ]
      : [
          ...(actions[0]
            ? [{ key: "Enter", label: lowerFirst(actions[0].label), press: PRESS.enter }]
            : []),
          ...(props.queueShortcut
            ? actions
                .filter((a) => a.id === "queue")
                .map((a) => ({ key: "Ctrl+N", label: lowerFirst(a.label), press: "\x0e" }))
            : []),
          ...(props.queueSheet && actions.some((action) => action.id === REMOVE_ACTION)
            ? [{ key: "Del", label: "remove", press: "\x1b[3~" }]
            : []),
          ...sizeKey,
          ...(actions.length > 1 ? [{ key: "→", label: "more", press: "\x1b[C" }] : []),
          ...(canReorder && shown.length > 1 ? [{ key: "Shift+↑↓", label: "move" }] : []),
          ...(hasTabs ? [{ key: "Tab", label: "next list", press: PRESS.tab }] : []),
          { key: "/", label: "commands", press: PRESS.slash },
          {
            key: "Esc",
            label: state.query
              ? "clear"
              : canFold && expanded
                ? "compact"
                : props.onBack
                  ? "back"
                  : "close",
            press: PRESS.escape,
          },
        ];

  const notice =
    state.confirm?.confirm ??
    failure ??
    (busy && props.notice === oldNotice ? "Opening" : props.notice);
  const noticeColor = state.confirm || failure ? palette.warn : palette.textDim;
  const nothing = shown.length === 0;

  return (
    <Box
      flexDirection="column"
      flexGrow={1}
      justifyContent={compact ? "flex-end" : "flex-start"}
      paddingX={margin}
      overflow="hidden"
    >
      <Box
        flexDirection="column"
        flexGrow={compact ? 0 : 1}
        height={compact ? surfaceRows + 2 : undefined}
        width={compact ? width + 4 : undefined}
        borderStyle={compact ? "round" : undefined}
        borderColor={palette.muted}
        paddingX={compact ? 1 : 0}
        overflow="hidden"
      >
        <StageBackdrop
          url={artwork}
          look={host.commandMode || nothing ? "heavy" : "results"}
          columns={viewport.columns}
          rows={viewport.rows}
          active={!compact && !viewport.zen}
        />
        {host.commandMode ? null : (
          <Box justifyContent="space-between" flexShrink={0}>
            <Box flexShrink={0}>
              <Text bold color={palette.text}>
                {`${props.name}   `}
              </Text>
              {items.length > 0 || state.query.length > 0 ? (
                <LineEditorText
                  value={state.query}
                  cursor={editor.cursor}
                  focused={!menuOpen && !state.confirm}
                  placeholder="Type to find"
                  maxWidth={Math.max(8, Math.floor(width / 2))}
                />
              ) : null}
            </Box>
            {props.aside ? (
              <Text wrap="truncate" color={palette.muted}>
                {props.aside}
              </Text>
            ) : null}
          </Box>
        )}
        {hasTabs && tabs && !host.commandMode ? (
          <Box marginTop={roomy ? 1 : 0} flexShrink={0}>
            <StageTabs
              tabs={tabs}
              selected={tab ?? ""}
              active={pointerActive}
              onSelect={(id) => onTab?.(id)}
            />
          </Box>
        ) : null}
        <Box marginTop={1} flexGrow={1} flexShrink={1} overflow="hidden">
          {host.commandMode ? (
            host.palettePanel
          ) : nothing && props.loading ? (
            <Text color={palette.muted}>{props.loading}</Text>
          ) : nothing ? (
            <Box flexDirection="column">
              <ListEmpty
                state={
                  state.query
                    ? { title: `Nothing here called ${state.query.trim()}`, line: "Esc clears it." }
                    : props.empty
                }
                width={width}
                roomy={roomy}
              />
              {toolsOnly ? (
                <ListActions
                  actions={actions}
                  focus={focus}
                  width={width}
                  visible={actions.length}
                  start={0}
                  active={pointerActive}
                  onRun={(index) => run(actions[index])}
                />
              ) : null}
            </Box>
          ) : !split && menuOpen ? (
            side
          ) : (
            <Box flexGrow={1} justifyContent="space-between" overflow="hidden">
              <Box flexDirection="column" width={listWidth} flexShrink={0}>
                {plain ? (
                  <Text>{`${props.name} list, ${selectedIndex + 1} of ${shown.length}`}</Text>
                ) : null}
                {rows}
                {more ? <Text color={palette.muted}>{`  ${more}`}</Text> : null}
              </Box>
              {split ? side : null}
            </Box>
          )}
        </Box>
        <Box height={1} flexShrink={0}>
          {notice && !host.commandMode ? (
            <Text wrap="truncate" color={noticeColor}>
              {wrapText(notice, width, 1)[0] ?? ""}
            </Text>
          ) : null}
        </Box>
        {host.commandMode ? null : <StageKeyRow keys={keys} width={width} active={!busy} />}
      </Box>
    </Box>
  );
}

const ROW_REGION = "list:row:";

function lowerFirst(label: string): string {
  return label.charAt(0).toLowerCase() + label.slice(1);
}
