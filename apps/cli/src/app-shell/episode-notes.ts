// What the screens say about filler and recap around the episode that is on

import { episodeMarkWord } from "@/domain/media/episode-marks";
import type { EpisodeNavigationState } from "@/domain/session/episode-navigation";

export type EpisodeNotes = {
  /** "filler", when the next episode is filler itself. */
  readonly nextMark?: string;
  /** What Next goes past, or why the skip settings can't be followed. */
  readonly skipLine?: string;
  /** The first episode Next goes past, which one key still plays. */
  readonly skippedLabel?: string;
  /** "Skipped 3 filler episodes", for the episode that is on because of it. */
  readonly arrivedPast?: string;
};

/** The key is `player-skipped` and `post-skipped` in the keybindings. */
export const SKIPPED_KEY = "t";

export function withSkippedKey(line: string, skippedLabel: string | undefined): string {
  return skippedLabel ? `${line}. Press ${SKIPPED_KEY} to play ${skippedLabel}.` : line;
}

export function episodeNotes(navigation: EpisodeNavigationState): EpisodeNotes {
  const { nextMark, skipNote, skipped, arrivedPast, hasNext, nextUnavailableReason } = navigation;
  const said = hasNext
    ? skipNote
    : (skipped && nextUnavailableReason?.replace(/\.$/, "")) || skipNote;
  return {
    nextMark: nextMark && episodeMarkWord(nextMark)?.toLowerCase(),
    skipLine: said,
    skippedLabel: said && skipped?.firstLabel,
    arrivedPast,
  };
}
