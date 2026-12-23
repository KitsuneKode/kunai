// Palette commands that act on the title in focus
//
// These used to be single letters on the results list. Letters now search, so
// the palette carries them, and a command picked there must reach the row the
// person is looking at, not whatever the session last played.

import type { AppCommandId, ResolvedAppCommand } from "../commands";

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

/** The two answers to a suggestion, one key each. */
export function rowCommandForChord(
  input: string,
  key: { readonly ctrl?: boolean },
): RowCommand | undefined {
  if (!key.ctrl) return undefined;
  return input === "s" ? "bookmark" : input === "x" ? "not-interested" : undefined;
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
