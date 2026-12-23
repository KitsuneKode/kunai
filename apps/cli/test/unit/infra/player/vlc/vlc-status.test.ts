import { describe, expect, test } from "bun:test";

import { createPlayerStatsState } from "@/infra/player/mpv-stats";
import { readPlaybackOutputReadiness } from "@/infra/player/playback-output-gate";
import {
  applyVlcStatus,
  isVlcSeek,
  parseVlcStatus,
  vlcTrackList,
} from "@/infra/player/vlc/vlc-status";

// Trimmed from a real VLC 3.0.24 `status.json` (healthy H.264 + AAC clip).
const HEALTHY = {
  state: "playing",
  time: 1,
  length: 6,
  position: 0.19172616302967,
  version: "3.0.24 Vetinari",
  apiversion: 3,
  stats: { decodedvideo: 91, displayedpictures: 27, decodedaudio: 197, lostpictures: 0 },
  information: {
    category: {
      "Stream 0": { Type: "Video", Codec: "H264 - MPEG-4 AVC (part 10) (avc1)" },
      "Stream 1": { Type: "Audio", Codec: "MPEG AAC Audio (mp4a)", Sample_rate: "44100 Hz" },
      meta: { filename: "av.mp4" },
    },
  },
};

describe("parseVlcStatus", () => {
  test("reads state, a sub-second position and the video stream", () => {
    const status = parseVlcStatus(HEALTHY);
    expect(status?.state).toBe("playing");
    // `time` is whole seconds; position × length is the finer clock.
    expect(status?.positionSeconds).toBeCloseTo(1.15, 2);
    expect(status?.durationSeconds).toBe(6);
    expect(status?.video).toEqual({ codec: "H264 - MPEG-4 AVC (part 10) (avc1)" });
    expect(status?.displayedPictures).toBe(27);
  });

  test("an audio-only input has no video stream", () => {
    const status = parseVlcStatus({
      ...HEALTHY,
      stats: { displayedpictures: 0 },
      information: { category: { "Stream 0": { Type: "Audio", Codec: "AAC" } } },
    });
    expect(status?.video).toBeUndefined();
    expect(vlcTrackList(status!)).toEqual([{ type: "audio", selected: true }]);
  });

  test("before VLC opens the input the track list is unknown, not audio-only", () => {
    const status = parseVlcStatus({ state: "stopped", time: 0, length: 0, information: {} });
    expect(status?.state).toBe("stopped");
    expect(vlcTrackList(status!)).toBeUndefined();
  });

  test("subtitle streams are listed by the number VLC selects them with", () => {
    const status = parseVlcStatus({
      ...HEALTHY,
      rate: 1.5,
      information: {
        category: {
          "Stream 0": { Type: "Video", Codec: "H264" },
          "Stream 3": { Type: "Subtitle", Codec: "subt" },
          "Stream 12": { Type: "Subtitle", Codec: "subt" },
        },
      },
    });
    expect(status?.subtitleTrackIds).toEqual([3, 12]);
    expect(status?.rate).toBe(1.5);
  });

  // VLC translates its labels. All of these were read from VLC 3.0.24.
  test.each([
    ["Stream", "Typ", "Untertitel", "Codec", "Videoauflösung"],
    ["Flux", "Type_", "Sous-titres ", "Codec_", "Résolution_vidéo"],
    ["ストリーム", "タイプ", "字幕", "コーデック", "ビデオ解像度"],
  ])("%s streams are told apart in VLC's own language", (stream, type, subtitle, codec, size) => {
    const status = parseVlcStatus({
      ...HEALTHY,
      information: {
        category: {
          [`${stream} 0`]: { [codec]: "H264 - MPEG-4 AVC (part 10) (avc1)", [size]: "320x180" },
          [`${stream} 1`]: { [codec]: "MPEG AAC Audio (mp4a)", x: "44100 Hz" },
          [`${stream} 3`]: { [codec]: "Text subtitles with various tags (subt)", [type]: subtitle },
          meta: { filename: "2024.mp4", title: "t" },
        },
      },
    });
    expect(status?.video).toEqual({ codec: "H264 - MPEG-4 AVC (part 10) (avc1)" });
    expect(status?.subtitleTrackIds).toEqual([3]);
  });

  test("a label that starts with the number is read too", () => {
    const category = { "2. adatfolyam": { Típus: "Felirat", Kodek: "Text subtitles (subt)" } };
    const status = parseVlcStatus({ ...HEALTHY, information: { category } });
    expect(status?.subtitleTrackIds).toEqual([2]);
  });

  test("anything that is not a VLC status is rejected", () => {
    expect(parseVlcStatus(null)).toBeNull();
    expect(parseVlcStatus({ error: "nope" })).toBeNull();
  });
});

describe("applyVlcStatus", () => {
  test("a healthy status reads as decoded video through the shared output gate", () => {
    const stats = createPlayerStatsState();
    applyVlcStatus(stats, parseVlcStatus(HEALTHY)!, 0, 1_000);
    expect(stats.latestIpcSample?.positionSeconds).toBeCloseTo(1.15, 2);
    expect(stats.latestIpcSample?.durationSeconds).toBe(6);
    expect(readPlaybackOutputReadiness(stats.latestIpcSample)).toBe("decoded-video");
  });

  test("a video stream with no pictures is awaiting video (VLC without a decoder)", () => {
    // Measured: with no H.264 decoder installed, VLC lists the video stream,
    // plays the audio, and displayedpictures stays 0.
    const stats = createPlayerStatsState();
    applyVlcStatus(
      stats,
      parseVlcStatus({ ...HEALTHY, stats: { decodedvideo: 0, displayedpictures: 0 } })!,
      0,
      1_000,
    );
    expect(readPlaybackOutputReadiness(stats.latestIpcSample)).toBe("awaiting-video");
  });

  test("frames arriving means a rise since the last poll, so a frozen picture shows", () => {
    const stats = createPlayerStatsState();
    const at = (displayed: number) =>
      parseVlcStatus({ ...HEALTHY, stats: { displayedpictures: displayed } })!;
    applyVlcStatus(stats, at(27), 10, 1_000);
    expect(stats.latestIpcSample?.voConfigured).toBe(true);
    // Same running total as last poll while playing: no new frames.
    applyVlcStatus(stats, at(27), 27, 1_500);
    expect(stats.latestIpcSample?.voConfigured).toBe(false);
    // Paused on a shown frame is not a lost picture.
    applyVlcStatus(stats, { ...at(27), state: "paused" }, 27, 2_000);
    expect(stats.latestIpcSample?.voConfigured).toBe(true);
    expect(stats.latestIpcSample?.paused).toBe(true);
  });
});

describe("isVlcSeek", () => {
  const at = (seconds: number, rate = 1) =>
    parseVlcStatus({ ...HEALTHY, length: 1_000, position: seconds / 1_000, rate })!;
  const sampleAt = (seconds: number) => {
    const stats = createPlayerStatsState();
    applyVlcStatus(stats, at(seconds), 0, 10_000);
    return stats.latestIpcSample;
  };

  test("a step back or a leap ahead is a seek, playing on is not", () => {
    expect(isVlcSeek(sampleAt(300), at(290), 10_500)).toBe(true);
    expect(isVlcSeek(sampleAt(300), at(360), 10_500)).toBe(true);
    expect(isVlcSeek(sampleAt(300), at(300.5), 10_500)).toBe(false);
    // A poll that came late, or a faster speed, covers more ground by itself.
    expect(isVlcSeek(sampleAt(300), at(320), 30_000)).toBe(false);
    expect(isVlcSeek(sampleAt(300), at(320, 4), 14_500)).toBe(false);
  });

  test("a leap into the last moments stays suspect, since a broken file ends that way", () => {
    expect(isVlcSeek(sampleAt(300), at(980), 10_500)).toBe(false);
  });
});
