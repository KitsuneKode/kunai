import type { PlaybackResult } from "@/domain/types";

import type { PlayerOptions } from "./PlayerService";

/** Limit manifest preparation without arming a timer on a playing file. */
export function preparationSignal(options: PlayerOptions): AbortSignal | undefined {
  const prepTimeout =
    options.startupDeadline === undefined
      ? undefined
      : AbortSignal.timeout(Math.max(1, Math.ceil(options.startupDeadline - performance.now())));
  return prepTimeout
    ? options.abortSignal
      ? AbortSignal.any([options.abortSignal, prepTimeout])
      : prepTimeout
    : options.abortSignal;
}

export function rejectedBeforeLaunch(): PlaybackResult {
  return {
    watchedSeconds: 0,
    duration: 0,
    endReason: "error",
    resultSource: "unknown",
    playerExitedCleanly: false,
    playerExitCode: null,
    playerExitSignal: null,
    socketPathCleanedUp: true,
    lastNonZeroPositionSeconds: 0,
    lastNonZeroDurationSeconds: 0,
    suspectedDeadStream: true,
    streamRejectedBeforePlayerLaunch: true,
  };
}
