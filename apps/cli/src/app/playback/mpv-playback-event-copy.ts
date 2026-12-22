import {
  classifyPlaybackFailureFromEvent,
  recoveryForPlaybackFailure,
} from "@/infra/player/playback-failure-classifier";
import type { PlaybackSkipKind } from "@/infra/player/playback-skip";
import type { PlayerPlaybackEvent } from "@/infra/player/PlayerService";

export type MpvPlaybackFeedback = {
  readonly detail?: string | null;
  readonly note?: string | null;
  /**
   * Set only for `segment-skipped`, so the state-facing dispatcher can swap the
   * factual note for companion copy without re-parsing the sentence.
   */
  readonly skipKind?: PlaybackSkipKind;
};

/** User-facing copy for mpv playback events (extracted from PlaybackPhase). */
export function describeMpvPlayerEvent(event: PlayerPlaybackEvent): MpvPlaybackFeedback {
  switch (event.type) {
    case "media-materialized":
      return {
        detail:
          event.kind === "dash-mpd"
            ? "Preparing DASH media"
            : event.kind === "hls-manifest"
              ? "Preparing HLS playlist for mpv"
              : "Preparing media",
      };
    case "launching-player":
      return { detail: "Launching player" };
    case "mpv-process-started":
      return { detail: "mpv launched" };
    case "ipc-connected":
      return { detail: "Connected to mpv" };
    case "ipc-command-failed":
      return {
        note: `Player command failed: ${event.command} (${event.error})`,
      };
    case "ipc-stalled":
      return {
        detail: "mpv is not answering",
        note: `No reply to ${event.command}. The video may still be playing.`,
      };
    case "opening-stream":
      return { detail: "Opening the stream" };
    case "resolving-playback":
      return { detail: "Finding a stream" };
    case "network-buffering": {
      const cacheAhead =
        typeof event.cacheAheadSeconds === "number"
          ? `${event.cacheAheadSeconds.toFixed(1)}s ready`
          : null;
      const percent = typeof event.percent === "number" ? `${Math.round(event.percent)}%` : null;
      const status = [percent, cacheAhead].filter(Boolean).join(" / ") || "Loading more video";
      return {
        detail: "Buffering",
        note: `${status}`,
      };
    }
    case "network-sample":
      return {};
    case "stream-slow":
      return {
        detail: event.state === "slow-network-suspected" ? "This source is slow" : "Buffering",
        note: `${event.secondsBuffering}s buffering`,
      };
    case "subtitle-inventory-ready":
      return {
        detail: "Attaching subtitles",
        note:
          event.trackCount > 0
            ? `${event.trackCount} alternate subtitle tracks are ready in mpv`
            : "Primary subtitle is ready",
      };
    case "subtitle-attached":
      return {
        note:
          event.trackCount > 0
            ? `${event.trackCount} subtitle tracks attached`
            : "Primary subtitle attached",
      };
    case "late-subtitles-attached":
      return {
        note: `${event.trackCount} late subtitle ${event.trackCount === 1 ? "track" : "tracks"} attached`,
      };
    case "player-ready":
      return { detail: "Player controls ready" };
    case "playback-started":
      return { detail: "Playing" };
    case "stream-stalled": {
      if (event.duringStartup) {
        return {
          detail: "Waiting for the first frame",
          note: "Still buffering · trying to restore the connection",
        };
      }
      const guidance = recoveryForPlaybackFailure(classifyPlaybackFailureFromEvent(event)).label;
      if (event.stallKind === "video-lost") {
        return {
          detail: "Video stopped",
          note: `No new frames for ${event.secondsWithoutProgress}s while audio played · ${guidance}`,
        };
      }
      const dead = event.stallKind === "network-read-dead";
      return {
        detail: "Stream stalled",
        note: `${dead ? "The source stopped sending video" : `Stuck for ${event.secondsWithoutProgress}s`} · ${guidance}`,
      };
    }
    case "stream-unrecoverable":
      return {
        detail: "Stream stopped",
        note: `Reload did not help after ${event.secondsWithoutProgress}s`,
      };
    case "video-not-decoding":
      return {
        detail: "mpv can't show this video",
        note: `${event.codec ? `${event.codec} ` : ""}video produced no frames in ${event.secondsWithoutVideo}s · ${recoveryForPlaybackFailure(classifyPlaybackFailureFromEvent(event)).label}`,
      };
    case "seek-stalled":
      return {
        detail: "Seek stalled",
        note: `mpv has been seeking for ${event.secondsSeeking}s · ${recoveryForPlaybackFailure(classifyPlaybackFailureFromEvent(event)).label}`,
      };
    case "player-closing":
      return { detail: "Closing player" };
    case "player-closed":
      return { detail: "Player closed" };
    case "segment-skipped":
      return {
        note: `${event.kind.charAt(0).toUpperCase()}${event.kind.slice(1)} ${event.automatic ? "skipped automatically" : "skipped"}`,
        skipKind: event.kind,
      };
    case "track-changed":
      return {
        note: `${event.trackType === "audio" ? "Audio" : "Subtitle"} track switched in mpv (id ${event.id})`,
      };
    case "mpv-in-process-reconnect": {
      const phaseLabel =
        event.phase === "started"
          ? "Reloading same stream in mpv"
          : event.phase === "complete"
            ? "Reload finished"
            : "Reload failed";
      return {
        detail: phaseLabel,
        note: event.detail
          ? `Attempt ${event.attempt} · ${event.detail}`
          : `Attempt ${event.attempt}`,
      };
    }
  }
  return {};
}
