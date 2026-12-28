import {
  markOfEpisode,
  skipMarkedEpisodes,
  type EpisodeMarks,
  type EpisodePosition,
  type EpisodeSkipRules,
} from "@/domain/media/episode-marks";
import type { EpisodeAvailability } from "@/domain/playback/playback-policy";
import type { EpisodeInfo } from "@/domain/types";

export type EpisodeSkipInputs = {
  readonly marks: EpisodeMarks | null;
  readonly rules: EpisodeSkipRules;
  readonly now: number;
};

/** The episode at a position as it would be played, or null when it can't be. */
export type FindEpisode = (at: EpisodePosition) => EpisodeInfo | null;

/** `raw` with Next moved past the episodes the rules leave out. */
export function skipInAvailability(
  raw: EpisodeAvailability,
  { marks, rules, now }: EpisodeSkipInputs,
  find: FindEpisode,
): EpisodeAvailability {
  const upNext = raw.nextEpisode;
  if (!upNext) return raw;
  const { next, skipped } = skipMarkedEpisodes(upNext, marks, rules, now);
  if (skipped.length === 0) return { ...raw, nextMark: markOfEpisode(marks, upNext) };
  return {
    ...raw,
    nextEpisode: next && find(next),
    nextMark: next ? markOfEpisode(marks, next) : undefined,
    skipped,
    skippedNextEpisode: upNext,
  };
}

/**
 * The same answer, worked out at every read. The marks can arrive while the
 * episode plays, and everything that asks for the next one asks this object.
 */
export function liveEpisodeAvailability(
  raw: EpisodeAvailability,
  inputs: () => EpisodeSkipInputs,
  find: FindEpisode,
): EpisodeAvailability {
  const current = () => skipInAvailability(raw, inputs(), find);
  return {
    previousEpisode: raw.previousEpisode,
    nextSeasonEpisode: raw.nextSeasonEpisode,
    upcomingNext: raw.upcomingNext,
    animeNextReleaseUnknown: raw.animeNextReleaseUnknown,
    tmdbUnavailable: raw.tmdbUnavailable,
    get nextEpisode() {
      return current().nextEpisode;
    },
    get nextMark() {
      return current().nextMark;
    },
    get skipped() {
      return current().skipped;
    },
    get skippedNextEpisode() {
      return current().skippedNextEpisode;
    },
  };
}
