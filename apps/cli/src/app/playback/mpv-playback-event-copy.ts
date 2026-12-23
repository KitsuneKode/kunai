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
      return { detail: "Getting it ready" };
    case "launching-player":
      return { detail: "Opening the player" };
    case "mpv-process-started":
      return { detail: "Opening the player" };
    case "ipc-connected":
      return { detail: "Opening the player" };
    case "ipc-command-failed":
      return { note: "The player did not take that. Try once more." };
    case "ipc-stalled":
      return {
        detail: "The player is not answering",
        note: "The video may still be playing.",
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
        detail: "Adding subtitles",
        note:
          event.trackCount > 0
            ? `${event.trackCount} subtitle tracks attached`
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
      return { detail: "Opening the player" };
    case "playback-started":
      return { detail: "Playing" };
    case "stream-stalled": {
      if (event.duringStartup) {
        return {
          detail: "Waiting for the picture",
          note: "Still loading. Trying to reconnect.",
        };
      }
      if (event.stallKind === "video-lost") {
        return {
          detail: "The picture froze",
          note: "The sound kept playing. Reloading from the same place.",
        };
      }
      return {
        detail: "The stream stopped",
        note:
          event.stallKind === "network-read-dead"
            ? "The source stopped sending video."
            : `Nothing new for ${event.secondsWithoutProgress} s.`,
      };
    }
    case "stream-unrecoverable":
      return {
        detail: "The stream stopped",
        note: "Reloading did not help.",
      };
    case "video-not-decoding":
      return {
        detail: "This picture will not show",
        note: "Your player can't decode it. Try another source or a lower quality.",
      };
    case "seek-stalled":
      return {
        detail: "Still jumping there",
        note: "The source is slow to answer. Reload if it stays stuck.",
      };
    case "player-closing":
      return { detail: "Closing the player" };
    case "player-closed":
      return { detail: "The player closed" };
    case "segment-skipped":
      return {
        note: `${event.kind.charAt(0).toUpperCase()}${event.kind.slice(1)} ${event.automatic ? "skipped automatically" : "skipped"}`,
        skipKind: event.kind,
      };
    case "track-changed":
      return {
        note: `${event.trackType === "audio" ? "Audio" : "Subtitle"} track switched in mpv (id ${event.id})`,
      };
    case "mpv-in-process-reconnect":
      return {
        detail:
          event.phase === "started"
            ? "Reloading the stream"
            : event.phase === "complete"
              ? "Playing again"
              : "Reloading did not work",
      };
  }
  return {};
}
