import {
  dispatchActivePlaybackCommand,
  type ActivePlaybackCommandDispatchInput,
  type ActivePlaybackCommandDispatchResult,
} from "./active-playback-command-dispatcher";
import type { ShellAction } from "./types";

export type AppCommandSource = "palette" | "footer" | "hotkey" | "runtime";

export type AppCommandDispatchInput = {
  readonly action: ShellAction;
  readonly source: AppCommandSource;
  readonly activePlayback: ActivePlaybackCommandDispatchInput;
};

export type AppCommandDispatchResult = {
  readonly status: ActivePlaybackCommandDispatchResult;
  readonly surface: "active-playback";
  readonly reason?: string;
};

export async function dispatchAppCommand(
  input: AppCommandDispatchInput,
): Promise<AppCommandDispatchResult> {
  const status = await dispatchActivePlaybackCommand(input.action, input.activePlayback);
  return {
    status,
    surface: "active-playback",
    reason:
      status === "ignored"
        ? ignoredActivePlaybackReason(input.action, input.activePlayback.capabilities)
        : undefined,
  };
}

function ignoredActivePlaybackReason(
  action: ShellAction,
  capabilities: ActivePlaybackCommandDispatchInput["capabilities"],
): string | undefined {
  if (action === "toggle-autoskip" && !capabilities.autoSkip) {
    return "Autoskip needs a player Kunai watches: mpv or VLC";
  }
  if (
    capabilities.observation === "detached" &&
    (action === "provider" ||
      action === "source" ||
      action === "quality" ||
      action === "audio" ||
      action === "subtitle")
  ) {
    return "Switch tracks in the player itself";
  }
  switch (action) {
    case "next":
      return "No next episode available";
    case "play-skipped":
      return "Next does not go past any episode here";
    case "previous":
      return "No previous episode available";
    case "toggle-autoplay":
      return "Autoplay is not available for this item";
    default:
      return undefined;
  }
}
