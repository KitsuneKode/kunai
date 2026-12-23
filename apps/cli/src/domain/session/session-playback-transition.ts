import { noteAskedSource } from "../playback/asked-source";
import type { PlaybackFailoverNotice } from "../playback/playback-failover-notice";
import type { PlaybackStatus, SessionState, StateTransition } from "./SessionState";

/** A mid-stream hop with a destination waits for a later `playing` status. */
function failoverAwaitsPlayback(notice: PlaybackFailoverNotice | null): boolean {
  return notice?.phase === "mid-stream" && Boolean(notice.toLabel);
}

const COUNTDOWN_OVER: ReadonlySet<PlaybackStatus> = new Set(["loading", "idle", "error"]);

/** Playback status and failover transitions. Null when the transition is unrelated. */
export function reducePlaybackSessionTransition(
  state: SessionState,
  transition: StateTransition,
): SessionState | null {
  switch (transition.type) {
    case "SET_PLAYBACK_STATUS": {
      const keepPlaybackFeedback =
        transition.clearFeedback !== true &&
        (transition.status === "loading" ||
          transition.status === "buffering" ||
          transition.status === "seeking" ||
          transition.status === "stalled" ||
          transition.status === "playing" ||
          transition.status === "paused");
      const leavingPlayback = transition.status === "idle" || transition.status === "finished";
      const clearFailover =
        leavingPlayback || (transition.status === "playing" && state.failoverAwaitingPlayback);
      return {
        ...state,
        playbackStatus: transition.status,
        playbackGeneration: transition.generation ?? state.playbackGeneration,
        playbackError: transition.error ?? null,
        playbackDetail: keepPlaybackFeedback ? state.playbackDetail : null,
        playbackNote: keepPlaybackFeedback ? state.playbackNote : null,
        playbackProblem: transition.status === "loading" ? null : state.playbackProblem,
        // The next thing took over, or nothing is coming.
        autoNext: COUNTDOWN_OVER.has(transition.status) ? null : state.autoNext,
        playbackFailover: clearFailover ? null : state.playbackFailover,
        failoverAwaitingPlayback: clearFailover ? false : state.failoverAwaitingPlayback,
        playbackRecoveryRequest: leavingPlayback ? null : state.playbackRecoveryRequest,
        ...(leavingPlayback ? { currentAnimeEpisodes: null } : {}),
      };
    }
    case "SET_PLAYBACK_FAILOVER":
      return {
        ...state,
        playbackFailover: transition.failover,
        failoverAwaitingPlayback: failoverAwaitsPlayback(transition.failover),
      };
    case "NOTE_ASKED_SOURCE":
      return { ...state, askedSources: noteAskedSource(state.askedSources, transition.source) };
    case "FORGET_ASKED_SOURCES":
      return state.askedSources.length === 0 ? state : { ...state, askedSources: [] };
    case "SET_AUTO_NEXT":
      return { ...state, autoNext: transition.notice };
    case "SET_PLAYBACK_RECOVERY_REQUEST":
      return { ...state, playbackRecoveryRequest: transition.request };
    default:
      return null;
  }
}
