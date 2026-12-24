import { isJsonNumber, isJsonObject, isJsonString } from "@kunai/types";

import {
  applyObservedPropertySample,
  type PlayerStatsSample,
  type PlayerStatsState,
} from "../mpv-stats";

/** What one `GET /requests/status.json` from VLC's HTTP interface says. */
export type VlcStatus = {
  readonly state: "playing" | "paused" | "stopped" | "other";
  /** `position × length`: VLC's `time` is whole seconds only. */
  readonly positionSeconds: number;
  readonly durationSeconds: number;
  /** The video stream VLC opened, or undefined when there is none. */
  readonly video?: { readonly codec?: string };
  /** Pictures that reached the video output — VLC's proof a frame decoded. */
  readonly displayedPictures: number;
  /** Bytes read from the stream so far. */
  readonly readBytes: number;
  /** Playback speed, 1 when VLC does not say. */
  readonly rate: number;
  /** 256 is full volume. */
  readonly volume: number;
  /** VLC's ids for the subtitle streams it has open, as `subtitle_track` takes them. */
  readonly subtitleTrackIds: readonly number[];
};

// VLC translates every label it reports ("Stream 0" is "0. adatfolyam" in
// Hungarian), and most values. These read the same in every language.
const STREAM_NUMBER = /^\D*(\d+)\D*$/;
const CODEC = /\(.{4}\)$/;
const VIDEO = /^(?:Video|\d+x\d+|.*\((?:avc1|h26[45]|hevc|hvc1|hev1|vp[089]\d|av01|mp[4g]v)\))$/i;
/** A sample rate, a bit rate: a subtitle has nothing to measure. */
const MEASURED = /^\d/;

/** Parse VLC's status JSON; null when it is not a VLC status document. */
export function parseVlcStatus<T>(json: T): VlcStatus | null {
  if (!isJsonObject(json) || !isJsonString(json.state)) return null;
  const length = isJsonNumber(json.length) ? Math.max(0, json.length) : 0;
  const time = isJsonNumber(json.time) ? Math.max(0, json.time) : 0;
  const position = isJsonNumber(json.position) ? json.position : 0;
  const positionSeconds = length > 0 && position > 0 ? position * length : time;
  const stats = isJsonObject(json.stats) ? json.stats : null;
  const displayed = stats && isJsonNumber(stats.displayedpictures) ? stats.displayedpictures : 0;

  const readBytes =
    stats && isJsonNumber(stats.demuxreadbytes) ? Math.max(0, stats.demuxreadbytes) : 0;

  const rate = isJsonNumber(json.rate) && json.rate > 0 ? json.rate : 1;

  const volume = isJsonNumber(json.volume) ? Math.max(0, json.volume) : 256;

  let video: VlcStatus["video"];
  const subtitleTrackIds: number[] = [];
  const information = isJsonObject(json.information) ? json.information : null;
  const category = information && isJsonObject(information.category) ? information.category : null;
  if (category) {
    for (const [key, value] of Object.entries(category)) {
      const id = STREAM_NUMBER.exec(key)?.[1];
      if (id === undefined || !isJsonObject(value)) continue;
      const facts = Object.values(value).filter(isJsonString);
      if (facts.some((fact) => VIDEO.test(fact))) {
        const codec = facts.find((fact) => CODEC.test(fact));
        video ??= codec ? { codec } : {};
      } else if (!facts.some((fact) => MEASURED.test(fact))) {
        subtitleTrackIds.push(Number(id));
      }
    }
  }

  const raw = json.state;
  const state: VlcStatus["state"] =
    raw === "playing"
      ? "playing"
      : raw === "paused"
        ? "paused"
        : raw === "stopped"
          ? "stopped"
          : "other";
  const status = {
    state,
    positionSeconds,
    durationSeconds: length,
    displayedPictures: displayed,
    readBytes,
    rate,
    volume,
    subtitleTrackIds,
  };
  return video ? { ...status, video } : status;
}

/** Slack for poll timing and VLC's rounding before a change of position counts as a seek. */
const BACKWARD_JUMP_SECONDS = 1;
const FORWARD_JUMP_SECONDS = 3;
/** A jump into this last part that nobody asked Kunai for may be a broken file running out. */
const UNTRUSTED_END_FRACTION = 0.95;

/**
 * VLC never reports a seek. Its position moving back, or ahead by more than the
 * time between two polls allows, is one: the watchdog, the skip tracker and the
 * reached position all have to follow it there, as they do for mpv's `seeking`.
 */
export function isVlcSeek(previous: PlayerStatsSample | null, next: VlcStatus, at: number) {
  if (!previous || previous.durationSeconds <= 0 || next.durationSeconds <= 0) return false;
  const moved = next.positionSeconds - previous.positionSeconds;
  if (moved < -BACKWARD_JUMP_SECONDS) return true;
  const possible = ((at - previous.observedAt) / 1_000) * next.rate + FORWARD_JUMP_SECONDS;
  return moved > possible && next.positionSeconds < next.durationSeconds * UNTRUSTED_END_FRACTION;
}

/**
 * The track list a VLC status implies, in mpv's `track-list` shape, so the
 * output gate (`playback-output-gate.ts`) reads both players the same way.
 * Undefined before VLC has opened the input (no length yet): that is "unknown",
 * not "audio-only".
 */
export function vlcTrackList(
  status: VlcStatus,
):
  | readonly { readonly type: string; readonly selected: boolean; readonly codec?: string }[]
  | undefined {
  if (status.durationSeconds <= 0 && !status.video) return undefined;
  if (!status.video) return [{ type: "audio", selected: true }];
  return status.video.codec
    ? [{ type: "video", selected: true, codec: status.video.codec }]
    : [{ type: "video", selected: true }];
}

/**
 * Fold a VLC status into the same stats state mpv feeds, so trusted progress,
 * the premature-EOF guard, the watchdog, the output gate and the final
 * `PlaybackResult` all run unchanged.
 *
 * `displayedpictures` is a running total, so "frames are reaching the output
 * now" is a rise since the previous poll — that is what `vo-configured` means
 * here, and what lets the watchdog see frames stop mid-playback. A paused or
 * buffering player stops the clock too, which the watchdog already excuses.
 */
export function applyVlcStatus(
  stats: PlayerStatsState,
  status: VlcStatus,
  previousDisplayedPictures: number,
  observedAt: number,
): void {
  applyObservedPropertySample(stats, {
    name: "duration",
    value: status.durationSeconds,
    observedAt,
  });
  applyObservedPropertySample(stats, {
    name: "pause",
    value: status.state === "paused",
    observedAt,
  });
  const tracks = vlcTrackList(status);
  if (tracks) applyObservedPropertySample(stats, { name: "track-list", value: tracks, observedAt });
  const framesArriving =
    status.displayedPictures > previousDisplayedPictures ||
    (status.state === "paused" && status.displayedPictures > 0);
  applyObservedPropertySample(stats, { name: "vo-configured", value: framesArriving, observedAt });
  applyObservedPropertySample(stats, {
    name: "time-pos",
    value: status.positionSeconds,
    observedAt,
  });
}
