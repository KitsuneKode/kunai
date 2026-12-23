import type { SessionState } from "@/domain/session/SessionState";

import {
  COMMANDS,
  COMMAND_CONTEXTS,
  resolveCommandContext as resolveRegisteredCommandContext,
  commandElsewhereReason,
  parseCommand,
  resolveCommands,
  type AppCommand,
  type AppCommandId,
  type CommandContextId as RegisteredCommandContextId,
  type ResolvedAppCommand,
} from "../domain/session/command-registry";

export {
  COMMANDS,
  COMMAND_CONTEXTS,
  commandElsewhereReason,
  parseCommand,
  resolveCommands,
  type AppCommand,
  type AppCommandId,
  type ResolvedAppCommand,
};

export type CommandContextId = RegisteredCommandContextId;

const POST_PLAYBACK_SURFACE_COMMANDS: readonly AppCommandId[] = [
  "next",
  "previous",
  "replay",
  "recover",
  "recompute",
  "fallback",
  "pick-episode",
  "source",
  "quality",
  "provider",
  "share",
  "share-qr",
  "bookmark",
  "follow",
  "unfollow",
  "mute",
  "mark-watched",
  "mark-unwatched",
  "mark-season-watched",
  "mark-up-to-episode",
  "playlists",
  "up-next",
  "playlist-add",
  "queue-season",
  "stats",
  "search",
  "recommendation",
  "calendar",
  "downloads",
  "library",
  "history",
  "diagnostics",
  "analytics",
  "analytics-show",
  "sync",
];

/**
 * Deliberately narrower than `COMMAND_CONTEXTS.modalPicker`: a media picker is
 * nested inside an active browse or playback flow, so the palette stays local
 * and non-destructive rather than offering overlays that would strand it.
 * Locked by `command-registry.coverage.test.ts`.
 */
const MEDIA_PICKER_SURFACE_COMMANDS: readonly AppCommandId[] = ["diagnostics", "help"];

function isMediaPickerOverlay(type: string): boolean {
  return (
    type === "season_picker" ||
    type === "episode_picker" ||
    type === "subtitle_picker" ||
    type === "recommendation_picker"
  );
}

export function resolveCommandContext(
  state: SessionState,
  context: CommandContextId,
  options?: { readonly offline?: boolean },
): readonly ResolvedAppCommand[] {
  if (context === "postPlayback") {
    return resolveCommands(state, POST_PLAYBACK_SURFACE_COMMANDS, options);
  }

  const topOverlay = state.activeModals.at(-1);
  if (context === "rootOverlay" && topOverlay && isMediaPickerOverlay(topOverlay.type)) {
    return resolveCommands(state, MEDIA_PICKER_SURFACE_COMMANDS, options);
  }

  return resolveRegisteredCommandContext(state, context, options);
}
