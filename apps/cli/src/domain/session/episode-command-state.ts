// What the commands that move between episodes say and when they work

import type { AppCommand } from "./command-list";
import type { EpisodeNavigationState } from "./episode-navigation";

/** The command with the episode it opens in its name, or null when it opens none. */
export function labelEpisodeCommand(
  command: AppCommand,
  navigation: EpisodeNavigationState,
): AppCommand | null {
  const named = (label: string | undefined, before: string, description: string) =>
    label ? { ...command, label: `${before} ${label}`, description } : null;
  switch (command.id) {
    case "next":
      return named(navigation.nextLabel, "Next", navigation.skipNote ?? "Play the next episode");
    case "previous":
      return named(navigation.previousLabel, "Previous", "Play the previous episode");
    case "next-season":
      return named(navigation.nextSeasonLabel, "Next Season", "Play the next season");
    case "play-skipped":
      return named(navigation.skipped?.firstLabel, "Play Skipped", "Play what Next goes past");
    default:
      return null;
  }
}

export function skippedCommandState(navigation: EpisodeNavigationState): {
  readonly enabled: boolean;
  readonly reason?: string;
} {
  return navigation.skipped
    ? { enabled: true }
    : { enabled: false, reason: "Next does not go past any episode here." };
}
