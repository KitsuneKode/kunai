import type { PlaybackTimingMetadata } from "@/domain/types";

import {
  findActivePlaybackSkip,
  findPlaybackSegmentAtPosition,
  playbackSkipConfig,
  pruneSkippedPlaybackSegmentKeys,
  type ActivePlaybackSkip,
  type PlaybackSkipOptions,
} from "../playback-skip";

/**
 * Intro, recap and credits skipping for VLC, decided by the same functions
 * mpv uses (`playback-skip.ts`). Inside an enabled segment VLC counts down as
 * mpv does, then seeks to its end once. The count follows the picture, so it
 * waits while playback is paused. A backward seek re-arms segments still ahead.
 */
export type VlcSkipMoment =
  | { readonly kind: "none" }
  | { readonly kind: "soon"; readonly part: ActivePlaybackSkip; readonly seconds: number }
  /** Already marked done. */
  | { readonly kind: "now"; readonly part: ActivePlaybackSkip };

export type VlcSkipTracker = {
  readonly timing: () => PlaybackTimingMetadata | null;
  readonly setTiming: (timing: PlaybackTimingMetadata | null) => void;
  readonly setAutoSkipEnabled: (enabled: boolean) => void;
  readonly autoSkipEnabled: () => boolean;
  readonly observe: (positionSeconds: number) => VlcSkipMoment;
  /** The segment under the playhead that nothing has skipped, to offer it. */
  readonly waiting: () => ActivePlaybackSkip | null;
  /** The user's skip key: the segment under the playhead whatever the toggles, once. */
  readonly manual: () => ActivePlaybackSkip | null;
};

/** Small jitter between polls is not a seek; only a real step back re-arms. */
const BACKWARD_SEEK_SECONDS = 0.5;
/** mpv's countdown. A part too short for it skips halfway through. */
const COUNTDOWN_SECONDS = 3;
const NOTHING: VlcSkipMoment = { kind: "none" };

export function createVlcSkipTracker(
  initial: PlaybackSkipOptions & { readonly timing?: PlaybackTimingMetadata | null },
): VlcSkipTracker {
  let timing = initial.timing ?? null;
  let options: PlaybackSkipOptions = initial;
  let skipped = new Set<string>();
  let lastPosition: number | null = null;
  let counting: { readonly key: string; readonly from: number } | null = null;

  const take = (segment: ActivePlaybackSkip | null): ActivePlaybackSkip | null => {
    if (!segment || skipped.has(segment.key)) return null;
    skipped.add(segment.key);
    return segment;
  };

  return {
    timing: () => timing,
    setTiming: (next) => {
      timing = next;
    },
    setAutoSkipEnabled: (enabled) => {
      options = { ...options, autoSkipEnabled: enabled };
    },
    autoSkipEnabled: () => options.autoSkipEnabled !== false,
    observe: (positionSeconds) => {
      if (lastPosition !== null && positionSeconds + BACKWARD_SEEK_SECONDS < lastPosition) {
        skipped = pruneSkippedPlaybackSegmentKeys(skipped, timing, positionSeconds);
      }
      lastPosition = positionSeconds;
      const part = findActivePlaybackSkip(timing, positionSeconds, playbackSkipConfig(options));
      if (!part || skipped.has(part.key)) {
        counting = null;
        return NOTHING;
      }
      if (counting?.key !== part.key || positionSeconds < counting.from) {
        counting = { key: part.key, from: positionSeconds };
      }
      const wait = Math.min(COUNTDOWN_SECONDS, (part.endSeconds - counting.from) / 2);
      const seconds = counting.from + wait - positionSeconds;
      if (seconds > 0) return { kind: "soon", part, seconds: Math.ceil(seconds) };
      counting = null;
      skipped.add(part.key);
      return { kind: "now", part };
    },
    waiting: () => {
      const segment =
        lastPosition === null ? null : findPlaybackSegmentAtPosition(timing, lastPosition);
      return segment && !skipped.has(segment.key) ? segment : null;
    },
    manual: () =>
      lastPosition === null ? null : take(findPlaybackSegmentAtPosition(timing, lastPosition)),
  };
}

/**
 * VLC lands a fractional `seek` on a whole second (measured, VLC 3.0.24), so
 * Kunai picks the second: the nearest one, at most half a second either side.
 */
export function vlcSeekTarget(endSeconds: number): number {
  return Math.max(0, Math.round(endSeconds));
}
