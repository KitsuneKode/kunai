// The screen that holds a list: the palette, the way out, and which list it is

import { collectLocalTitleEntries } from "@/services/palette/collect-local-titles";
import React, { useMemo, useRef } from "react";

import { cancelRootOverlay } from "../cancel-root-overlay";
import { resolveCommandContext } from "../commands";
import { useOfflineMode } from "../offline-mode-context";
import { pickPaletteTitle } from "../palette-title-launch";
import { resolveRootOverlayCommand } from "../root-overlay-commands";
import { useShellInput } from "../shell-command-input";
import { ShellCommandModeProvider } from "../shell-command-mode";
import { CommandPalette } from "../shell-command-ui";
import { isRowCommand, withRowCommands } from "../stage/browse-row-command";
import { stageMargin } from "../stage/stage-parts";
import type { FooterAction } from "../types";
import { useViewportPolicy } from "../use-viewport-policy";
import { CalendarList } from "./calendar-list";
import { DownloadsList } from "./downloads-list";
import { HistoryList } from "./history-list";
import { ListHostProvider, type ListHost, type RowCommandTarget } from "./list-host-context";
import type { ListOverlayProps, ListOverlayState } from "./list-overlay-state";
import { NotificationsList } from "./notifications-list";
import { QueueScreen } from "./queue-screen";
import { SavedList } from "./saved-list";
import { YoutubeList } from "./youtube-list";

const FOOTER: readonly FooterAction[] = [{ key: "/", label: "commands", action: "command-mode" }];

function ListFor({ overlay, state, container }: ListOverlayProps) {
  switch (overlay.type) {
    case "history":
      return (
        <HistoryList container={container} initialTab={historyTabFor(overlay.initialFilterMode)} />
      );
    case "youtube-list":
      return <YoutubeList key={overlay.id} container={container} collection={overlay} />;
    case "queue":
      return (
        <QueueScreen container={container} state={state} initialTab={overlay.view ?? "up-next"} />
      );
    case "saved":
      return <SavedList container={container} initialTab={overlay.view ?? "watchlist"} />;
    case "library":
      return <DownloadsList container={container} initialTab={overlay.view ?? "library"} />;
    case "notifications":
      return <NotificationsList container={container} />;
    case "calendar":
      return <CalendarList container={container} initialTab={overlay.view ?? "all"} />;
  }
}

function historyTabFor(mode: Extract<ListOverlayState, { type: "history" }>["initialFilterMode"]) {
  if (mode === "watching") return "continue";
  return mode === "completed" ? "finished" : "all";
}

/** Keyed by the open overlay itself, so it goes when that does. */
const places = new WeakMap<ListOverlayState, Map<string, string>>();

function placesOf(overlay: ListOverlayState): Map<string, string> {
  const kept = places.get(overlay) ?? new Map<string, string>();
  places.set(overlay, kept);
  return kept;
}

export function ListOverlay(props: ListOverlayProps) {
  const { overlay, state, container } = props;
  const viewport = useViewportPolicy("browse");
  const offline = useOfflineMode();
  const rowCommands = useRef<RowCommandTarget | null>(null);
  // Read when the palette is built, which is after the list has said what its row can do.
  const commands = withRowCommands(
    resolveCommandContext(state, "rootOverlay", { offline: offline.active }),
    (command) => rowCommands.current?.can(command) ?? false,
  );
  const input = useShellInput({
    footerActions: FOOTER,
    commands,
    escapeAction: null,
    localTitles: () => collectLocalTitleEntries(container),
    onTitlePick: (entry) => pickPaletteTitle(container, entry),
    onResolve: (action) => {
      const target = rowCommands.current;
      const command = commands.find((candidate) => candidate.id === action)?.id;
      if (command && isRowCommand(command) && target?.can(command)) target.run(command);
      else resolveRootOverlayCommand({ action, overlay, state, container });
    },
  });
  const { commandMode } = input;
  const width = Math.max(24, viewport.columns - 2 - stageMargin(viewport.columns) * 2);
  const host = useMemo(
    (): Omit<ListHost, "commandMode" | "palettePanel"> => ({
      online: !offline.active,
      undo: container.sessionUndo,
      rowCommands,
      recall: (key) => placesOf(overlay).get(key),
      remember: (key, value) => void placesOf(overlay).set(key, value),
      onClose: () => cancelRootOverlay(overlay, container.stateManager),
      onHelp: () =>
        container.stateManager.dispatch({ type: "OPEN_OVERLAY", overlay: { type: "help" } }),
    }),
    [container, offline.active, overlay, rowCommands],
  );
  return (
    <ShellCommandModeProvider open={commandMode}>
      <ListHostProvider
        value={{
          ...host,
          commandMode,
          palettePanel: commandMode ? (
            <CommandPalette
              pointer={input.palettePointer}
              input={input.commandInput}
              cursor={input.commandCursor}
              commands={commands}
              highlightedIndex={input.highlightedIndex}
              titleMatches={input.titleMatches}
              maxVisible={Math.max(3, Math.min(18, viewport.rows - 14))}
              width={width}
            />
          ) : null,
        }}
      >
        <ListFor {...props} />
      </ListHostProvider>
    </ShellCommandModeProvider>
  );
}
