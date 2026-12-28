// Palette commands that act on the title in focus
//
// These used to be single letters on the results list. Letters now search, so
// the palette carries them, and a command picked there must reach the row the
// person is looking at, not whatever the session last played.

import type { AppCommandId, ResolvedAppCommand } from "../commands";
import type { DetailsActionId } from "./stage-details";

/** The buttons on a title's page that do what a key does on its row. */
export const ACTION_COMMANDS = {
  watchlist: "bookmark",
  queue: "playlist-add",
  download: "download",
} as const satisfies Partial<Record<DetailsActionId, RowCommand>>;

export type RowCommand =
  | "details"
  | "menu"
  | "bookmark"
  | "favorite"
  | "not-interested"
  | "follow"
  | "playlist-add"
  | "download";

const ROW_COMMANDS: ReadonlySet<AppCommandId> = new Set<RowCommand>([
  "details",
  "menu",
  "bookmark",
  "favorite",
  "not-interested",
  "follow",
  "playlist-add",
  "download",
]);

export function isRowCommand(id: AppCommandId): id is RowCommand {
  return ROW_COMMANDS.has(id);
}

const CHORDS = new Map<string, RowCommand>([
  ["n", "playlist-add"],
  ["s", "bookmark"],
  ["x", "not-interested"],
]);

/** What one key does to the title in focus. */
export function rowCommandForChord(
  input: string,
  key: { readonly ctrl?: boolean },
): RowCommand | undefined {
  return key.ctrl ? CHORDS.get(input) : undefined;
}

/** A title in focus is a target even when the session has none. */
export function withRowCommands(
  commands: readonly ResolvedAppCommand[],
  can: (command: RowCommand) => boolean,
): ResolvedAppCommand[] {
  return commands.map((command) =>
    isRowCommand(command.id) && !command.enabled && can(command.id)
      ? { ...command, enabled: true, reason: undefined }
      : command,
  );
}
