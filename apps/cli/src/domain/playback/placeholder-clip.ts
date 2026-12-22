import type { ManagedPlaybackResult, PlaybackResult } from "@/domain/types";

/**
 * No film or episode is this short. A source that ends sooner has sent a
 * notice in its place: MoanaTV answered every title with fifteen seconds of
 * "watch this on our site instead", and Kunai called the film finished.
 */
export const PLACEHOLDER_CLIP_MAX_SECONDS = 30;

/** A notice that played to its end counts as a failed source, and as nothing watched. */
export function rejectPlaceholderClip(result: PlaybackResult): PlaybackResult {
  if (result.resultSource === "handoff" || result.endReason !== "eof") return result;
  if (result.duration <= 0 || result.duration > PLACEHOLDER_CLIP_MAX_SECONDS) return result;
  const rejected: ManagedPlaybackResult = {
    ...result,
    endReason: "unknown",
    watchedSeconds: 0,
    lastNonZeroPositionSeconds: 0,
    lastTrustedProgressSeconds: 0,
    lastReliableProgressSeconds: 0,
    suspectedDeadStream: true,
  };
  return rejected;
}
