export type PlaybackProgressSample = {
  readonly positionSeconds: number;
  readonly durationSeconds: number;
  /** The player is holding the picture until more of the film arrives. */
  readonly pausedForCache?: boolean;
  readonly seeking?: boolean;
};

export type PlaybackProgressThrottleState = {
  lastPlaybackProgressEventAtMs: number;
  lastPlaybackProgressPositionSeconds: number;
  lastPlaybackProgressDurationSeconds: number;
  held?: boolean;
};

export function createPlaybackProgressThrottleState(): PlaybackProgressThrottleState {
  return {
    lastPlaybackProgressEventAtMs: 0,
    lastPlaybackProgressPositionSeconds: -1,
    lastPlaybackProgressDurationSeconds: 0,
  };
}

/** Shared mpv progress emission policy for one-shot and persistent sessions. */
export function shouldEmitPlaybackProgress(
  state: PlaybackProgressThrottleState,
  sample: PlaybackProgressSample | null | undefined,
  observedAtMs: number,
): boolean {
  if (!sample || sample.positionSeconds <= 0) return false;
  // Nothing progresses while the picture is held. The first sample after that
  // goes out at once: the screen says "Buffering" or "Seeking" until it does.
  if (sample.pausedForCache || sample.seeking) {
    state.held = true;
    return false;
  }
  const movingAgain = state.held === true;
  state.held = false;
  const durationChanged =
    sample.durationSeconds > 0 &&
    Math.abs(sample.durationSeconds - state.lastPlaybackProgressDurationSeconds) >= 1;
  const positionChanged =
    Math.abs(sample.positionSeconds - state.lastPlaybackProgressPositionSeconds) >= 15;
  if (
    state.lastPlaybackProgressEventAtMs > 0 &&
    !movingAgain &&
    !durationChanged &&
    !positionChanged &&
    observedAtMs - state.lastPlaybackProgressEventAtMs < 15_000
  ) {
    return false;
  }
  state.lastPlaybackProgressEventAtMs = observedAtMs;
  state.lastPlaybackProgressPositionSeconds = sample.positionSeconds;
  state.lastPlaybackProgressDurationSeconds = sample.durationSeconds;
  return true;
}
