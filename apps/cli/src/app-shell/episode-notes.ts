// What the screens say about filler and recap around the episode that is on

import { episodeMarkWord } from "@/domain/media/episode-marks";
import type { EpisodeNavigationState, SkippedByNext } from "@/domain/session/episode-navigation";

export type EpisodeNotes = {
  /** "filler", when the next episode is filler itself. */
  readonly nextMark?: string;
  /** What Next goes past, or why the skip settings can't be followed. */
  readonly skipLine?: string;
  /** "Skipped 3 filler episodes", for the episode that is on because of it. */
  readonly arrivedPast?: string;
};

/** The key is `player-skipped` and `post-skipped` in the keybindings. */
export function skippedKeyHint(skipped: SkippedByNext): string {
  return `Press t to play ${skipped.firstLabel}`;
}

export function episodeNotes(navigation: EpisodeNavigationState): EpisodeNotes {
  const { nextMark, skipNote, skipped, arrivedPast, hasNext, nextUnavailableReason } = navigation;
  const said = hasNext
    ? skipNote
    : (skipped && nextUnavailableReason?.replace(/\.$/, "")) || skipNote;
  return {
    nextMark: nextMark && episodeMarkWord(nextMark)?.toLowerCase(),
    skipLine: said && skipped ? `${said}. ${skippedKeyHint(skipped)}.` : said,
    arrivedPast,
  };
}
