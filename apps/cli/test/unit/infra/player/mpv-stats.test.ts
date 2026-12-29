import { describe, expect, test } from "bun:test";

import { shouldPersistHistory } from "@/domain/playback/playback-history";
import { shouldMarkEpisodeCompleted } from "@/domain/playback/playback-policy";
import {
  applyEndFileEvent,
  applyObservedPropertySample,
  createPlayerStatsState,
  finalizePlaybackResult,
  mapMpvEndReason,
  noteStreamStall,
  recordPlayerExit,
} from "@/infra/player/mpv-stats";

describe("mpv-stats", () => {
  for (const resetBeforeEof of [false, true]) {
    test(`preserves short completed duration when mpv clears it ${resetBeforeEof ? "before" : "after"} EOF`, () => {
      const stats = createPlayerStatsState();
      applyObservedPropertySample(stats, { name: "duration", value: 8, observedAt: 100 });
      applyObservedPropertySample(stats, { name: "time-pos", value: 7.833333, observedAt: 101 });
      if (resetBeforeEof)
        applyObservedPropertySample(stats, { name: "duration", value: null, observedAt: 102 });
      applyEndFileEvent(stats, "eof", 103);
      if (!resetBeforeEof)
        applyObservedPropertySample(stats, { name: "duration", value: null, observedAt: 104 });
      const result = finalizePlaybackResult(stats, { socketPathCleanedUp: true });
      expect(result.duration).toBe(8);
      expect(result.watchedSeconds).toBe(8);
      expect(result.endReason).toBe("eof");
      expect(shouldPersistHistory(result)).toBe(true);
    });
  }

  test.each([8, 181, 300, 600])(
    "a duration-only EOF for a %ss item cannot manufacture watched progress",
    (duration) => {
      const stats = createPlayerStatsState();
      applyObservedPropertySample(stats, { name: "duration", value: duration, observedAt: 100 });
      applyObservedPropertySample(stats, { name: "eof-reached", value: true, observedAt: 101 });
      applyEndFileEvent(stats, "eof", 102);
      recordPlayerExit(stats, { code: 0, signal: null });
      const result = finalizePlaybackResult(stats, { socketPathCleanedUp: true });
      expect(result.watchedSeconds).toBe(0);
      expect(result.endReason).toBe("unknown");
      expect(result.suspectedDeadStream).toBe(true);
      expect(shouldMarkEpisodeCompleted(result)).toBe(false);
    },
  );

  test("cleared duration cannot bypass the premature network EOF guard", () => {
    const stats = createPlayerStatsState();
    applyObservedPropertySample(stats, { name: "duration", value: 2000, observedAt: 100 });
    applyObservedPropertySample(stats, {
      name: "demuxer-via-network",
      value: true,
      observedAt: 101,
    });
    for (let pos = 0; pos <= 400; pos += 50) {
      applyObservedPropertySample(stats, { name: "time-pos", value: pos, observedAt: 102 + pos });
    }
    applyObservedPropertySample(stats, { name: "duration", value: null, observedAt: 503 });
    applyObservedPropertySample(stats, { name: "time-pos", value: 401, observedAt: 504 });
    applyEndFileEvent(stats, "eof", 505);
    const result = finalizePlaybackResult(stats, { socketPathCleanedUp: true });
    expect(result).toMatchObject({
      duration: 2000,
      watchedSeconds: 401,
      endReason: "unknown",
      suspectedDeadStream: true,
    });
  });

  test("maps mpv end-file reasons into domain end reasons", () => {
    expect(mapMpvEndReason("eof")).toBe("eof");
    expect(mapMpvEndReason("quit")).toBe("quit");
    expect(mapMpvEndReason("stop")).toBe("quit");
    expect(mapMpvEndReason("error")).toBe("error");
    expect(mapMpvEndReason("other")).toBe("unknown");
  });

  test("prefers the strongest latest ipc snapshot for eof playback", () => {
    const stats = createPlayerStatsState("/tmp/mpv.sock");
    applyObservedPropertySample(stats, {
      name: "playback-time",
      value: 1437,
      observedAt: 100,
    });
    applyObservedPropertySample(stats, {
      name: "duration",
      value: 1440,
      observedAt: 110,
    });
    applyEndFileEvent(stats, "eof", 120);
    recordPlayerExit(stats, { code: 0, signal: null });

    expect(
      finalizePlaybackResult(stats, {
        socketPathCleanedUp: true,
      }),
    ).toEqual({
      watchedSeconds: 1440,
      duration: 1440,
      endReason: "eof",
      resultSource: "ipc",
      playerExitedCleanly: true,
      playerExitCode: 0,
      playerExitSignal: null,
      socketPathCleanedUp: true,
      lastNonZeroPositionSeconds: 1440,
      lastNonZeroDurationSeconds: 1440,
      lastTrustedProgressSeconds: 1437,
      lastReliableProgressSeconds: 1437,
    });
  });

  test("uses the last non-zero ipc sample when later idle updates zero the live snapshot", () => {
    const stats = createPlayerStatsState("/tmp/mpv.sock");
    applyObservedPropertySample(stats, {
      name: "playback-time",
      value: 612,
      observedAt: 100,
    });
    applyObservedPropertySample(stats, {
      name: "duration",
      value: 1440,
      observedAt: 110,
    });
    applyObservedPropertySample(stats, {
      name: "idle-active",
      value: true,
      observedAt: 120,
    });
    applyObservedPropertySample(stats, {
      name: "playback-time",
      value: 0,
      observedAt: 130,
    });
    applyObservedPropertySample(stats, {
      name: "duration",
      value: 0,
      observedAt: 140,
    });
    recordPlayerExit(stats, { code: 0, signal: "SIGTERM" });

    expect(
      finalizePlaybackResult(stats, {
        socketPathCleanedUp: true,
      }),
    ).toEqual({
      watchedSeconds: 612,
      duration: 1440,
      endReason: "quit",
      resultSource: "ipc",
      playerExitedCleanly: false,
      playerExitCode: 0,
      playerExitSignal: "SIGTERM",
      socketPathCleanedUp: true,
      lastNonZeroPositionSeconds: 612,
      lastNonZeroDurationSeconds: 1440,
      lastTrustedProgressSeconds: 612,
      lastReliableProgressSeconds: 612,
    });
  });

  test("uses last non-zero position when quit with final sample stuck at zero", () => {
    const stats = createPlayerStatsState("/tmp/mpv.sock");
    applyObservedPropertySample(stats, {
      name: "playback-time",
      value: 300,
      observedAt: 100,
    });
    applyObservedPropertySample(stats, {
      name: "duration",
      value: 1_500,
      observedAt: 110,
    });
    applyObservedPropertySample(stats, {
      name: "playback-time",
      value: 0,
      observedAt: 120,
    });
    recordPlayerExit(stats, { code: 0, signal: "SIGTERM" });

    const result = finalizePlaybackResult(stats, { socketPathCleanedUp: true });
    expect(result.watchedSeconds).toBe(300);
    expect(result.endReason).toBe("quit");
  });

  test("can ignore stale playback samples while mpv is replacing files", () => {
    const stats = createPlayerStatsState("/tmp/mpv.sock");
    applyObservedPropertySample(
      stats,
      {
        name: "playback-time",
        value: 612,
        observedAt: 100,
      },
      { acceptPlaybackProperties: false },
    );
    applyObservedPropertySample(
      stats,
      {
        name: "duration",
        value: 1440,
        observedAt: 110,
      },
      { acceptPlaybackProperties: false },
    );
    recordPlayerExit(stats, { code: 0, signal: "SIGTERM" });

    const result = finalizePlaybackResult(stats, { socketPathCleanedUp: true });
    expect(result.watchedSeconds).toBe(0);
    expect(result.duration).toBe(0);
    expect(result.lastNonZeroPositionSeconds).toBe(0);
  });

  test("maps clean instant exits without eof evidence to quit", () => {
    const stats = createPlayerStatsState("/tmp/mpv.sock");
    recordPlayerExit(stats, { code: 0, signal: null });

    expect(
      finalizePlaybackResult(stats, {
        socketPathCleanedUp: true,
      }),
    ).toEqual({
      watchedSeconds: 0,
      duration: 0,
      endReason: "quit",
      resultSource: "unknown",
      playerExitedCleanly: true,
      playerExitCode: 0,
      playerExitSignal: null,
      socketPathCleanedUp: true,
      lastNonZeroPositionSeconds: 0,
      lastNonZeroDurationSeconds: 0,
      lastTrustedProgressSeconds: 0,
      lastReliableProgressSeconds: 0,
    });
  });

  test("returns an error result for non-clean instant exits with no useful stats", () => {
    const stats = createPlayerStatsState("/tmp/mpv.sock");
    recordPlayerExit(stats, { code: 2, signal: null });

    expect(
      finalizePlaybackResult(stats, {
        socketPathCleanedUp: false,
      }),
    ).toEqual({
      watchedSeconds: 0,
      duration: 0,
      endReason: "error",
      resultSource: "unknown",
      playerExitedCleanly: false,
      playerExitCode: 2,
      playerExitSignal: null,
      socketPathCleanedUp: false,
      lastNonZeroPositionSeconds: 0,
      lastNonZeroDurationSeconds: 0,
      lastTrustedProgressSeconds: 0,
      lastReliableProgressSeconds: 0,
    });
  });

  test("does not inflate progress when pause updates arrive", () => {
    const stats = createPlayerStatsState("/tmp/mpv.sock");
    applyObservedPropertySample(stats, {
      name: "playback-time",
      value: 64,
      observedAt: 100,
    });
    applyObservedPropertySample(stats, {
      name: "duration",
      value: 600,
      observedAt: 101,
    });
    applyObservedPropertySample(stats, {
      name: "pause",
      value: true,
      observedAt: 120,
    });
    recordPlayerExit(stats, { code: 0, signal: "SIGTERM" });

    const result = finalizePlaybackResult(stats, {
      socketPathCleanedUp: true,
    });

    expect(result.watchedSeconds).toBe(64);
    expect(result.duration).toBe(600);
    expect(result.endReason).toBe("quit");
  });

  test("demotes eof to unknown after a recent stream stall when trusted progress is far from duration", () => {
    const stats = createPlayerStatsState("/tmp/mpv.sock");
    for (let pos = 0; pos <= 400; pos += 50) {
      applyObservedPropertySample(stats, {
        name: "playback-time",
        value: pos,
        observedAt: 1_000 + pos,
      });
    }
    applyObservedPropertySample(stats, {
      name: "duration",
      value: 2000,
      observedAt: 2_000,
    });
    noteStreamStall(stats, 2_100_000);
    applyObservedPropertySample(stats, {
      name: "playback-time",
      value: 2000,
      observedAt: 2_100_050,
    });
    applyEndFileEvent(stats, "eof", 2_100_120);
    recordPlayerExit(stats, { code: 0, signal: null });

    const result = finalizePlaybackResult(stats, { socketPathCleanedUp: true });
    expect(result.endReason).toBe("unknown");
    expect(result.watchedSeconds).toBe(400);
    expect(result.duration).toBe(2000);
  });

  test("demotes eof for network demuxer when trusted progress is far below duration (no stall)", () => {
    const stats = createPlayerStatsState("/tmp/mpv.sock");
    for (let pos = 0; pos <= 400; pos += 50) {
      applyObservedPropertySample(stats, {
        name: "playback-time",
        value: pos,
        observedAt: 1_000 + pos,
      });
    }
    applyObservedPropertySample(stats, {
      name: "duration",
      value: 2000,
      observedAt: 2_000,
    });
    applyObservedPropertySample(stats, {
      name: "demuxer-via-network",
      value: true,
      observedAt: 2_010,
    });
    applyEndFileEvent(stats, "eof", 2_050_000);
    recordPlayerExit(stats, { code: 0, signal: null });

    const result = finalizePlaybackResult(stats, { socketPathCleanedUp: true });
    expect(result.endReason).toBe("unknown");
    expect(result.watchedSeconds).toBe(400);
    expect(result.lastTrustedProgressSeconds).toBe(400);
    expect(result.suspectedDeadStream).toBe(true);
  });

  test("demotes eof without stall when trusted progress is still very early in a long file", () => {
    const stats = createPlayerStatsState("/tmp/mpv.sock");
    for (let pos = 0; pos <= 200; pos += 50) {
      applyObservedPropertySample(stats, {
        name: "playback-time",
        value: pos,
        observedAt: 1_000 + pos,
      });
    }
    applyObservedPropertySample(stats, {
      name: "duration",
      value: 2000,
      observedAt: 2_000,
    });
    applyEndFileEvent(stats, "eof", 2_050_000);
    recordPlayerExit(stats, { code: 0, signal: null });

    const result = finalizePlaybackResult(stats, { socketPathCleanedUp: true });
    expect(result.endReason).toBe("unknown");
    expect(result.watchedSeconds).toBe(200);
  });

  test("does not trust a first playback sample that jumps straight to network eof", () => {
    const stats = createPlayerStatsState("/tmp/mpv.sock");
    applyObservedPropertySample(stats, {
      name: "duration",
      value: 2_000,
      observedAt: 1_000,
    });
    applyObservedPropertySample(stats, {
      name: "demuxer-via-network",
      value: true,
      observedAt: 1_010,
    });
    applyObservedPropertySample(stats, {
      name: "playback-time",
      value: 2_000,
      observedAt: 1_020,
    });
    applyEndFileEvent(stats, "eof", 1_030);
    recordPlayerExit(stats, { code: 0, signal: null });

    const result = finalizePlaybackResult(stats, { socketPathCleanedUp: true });
    expect(result.endReason).toBe("unknown");
    expect(result.watchedSeconds).toBe(0);
    expect(result.lastTrustedProgressSeconds).toBe(0);
  });

  test("demotes eof after a paused network stream disconnects without eof-reached evidence", () => {
    const stats = createPlayerStatsState("/tmp/mpv.sock");
    applyObservedPropertySample(stats, {
      name: "playback-time",
      value: 2_400,
      observedAt: 1_000,
    });
    applyObservedPropertySample(stats, {
      name: "duration",
      value: 2_820,
      observedAt: 1_010,
    });
    applyObservedPropertySample(stats, {
      name: "demuxer-via-network",
      value: true,
      observedAt: 1_020,
    });
    applyObservedPropertySample(stats, {
      name: "pause",
      value: true,
      observedAt: 1_100,
    });
    applyEndFileEvent(stats, "eof", 901_100);
    recordPlayerExit(stats, { code: 0, signal: null });

    const result = finalizePlaybackResult(stats, { socketPathCleanedUp: true });
    expect(result.endReason).toBe("unknown");
    expect(result.watchedSeconds).toBe(2_400);
    expect(result.duration).toBe(2_820);
  });

  test("demotes preview-cap eof at 24/30 minutes using percent-pos and trusted progress", () => {
    const stats = createPlayerStatsState("/tmp/mpv.sock");
    for (let pos = 0; pos <= 1_440; pos += 50) {
      applyObservedPropertySample(stats, {
        name: "playback-time",
        value: pos,
        observedAt: 1_000 + pos,
      });
    }
    applyObservedPropertySample(stats, {
      name: "duration",
      value: 1_800,
      observedAt: 2_000,
    });
    applyObservedPropertySample(stats, {
      name: "percent-pos",
      value: 80,
      observedAt: 2_010,
    });
    applyObservedPropertySample(stats, {
      name: "demuxer-via-network",
      value: true,
      observedAt: 2_020,
    });
    applyEndFileEvent(stats, "eof", 2_050);
    recordPlayerExit(stats, { code: 0, signal: null });

    const result = finalizePlaybackResult(stats, { socketPathCleanedUp: true });
    expect(result.endReason).toBe("unknown");
    expect(result.suspectedDeadStream).toBe(true);
    expect(result.lastTrustedProgressSeconds).toBeGreaterThanOrEqual(1_400);
    expect(result.duration).toBe(1_800);
  });

  test("maps mpv end-file file_error to error with suspected dead stream", () => {
    const stats = createPlayerStatsState("/tmp/mpv.sock");
    applyObservedPropertySample(stats, {
      name: "playback-time",
      value: 900,
      observedAt: 1_000,
    });
    applyObservedPropertySample(stats, {
      name: "duration",
      value: 1_800,
      observedAt: 1_010,
    });
    applyEndFileEvent(stats, "eof", 1_100, { fileError: "failed to open stream" });
    recordPlayerExit(stats, { code: 0, signal: null });

    const result = finalizePlaybackResult(stats, { socketPathCleanedUp: true });
    expect(result.endReason).toBe("error");
    expect(result.suspectedDeadStream).toBe(true);
    expect(result.watchedSeconds).toBe(900);
  });

  test("trusts eof after pause when mpv explicitly reports eof-reached", () => {
    const stats = createPlayerStatsState("/tmp/mpv.sock");
    applyObservedPropertySample(stats, {
      name: "playback-time",
      value: 2_815,
      observedAt: 1_000,
    });
    applyObservedPropertySample(stats, {
      name: "duration",
      value: 2_820,
      observedAt: 1_010,
    });
    applyObservedPropertySample(stats, {
      name: "pause",
      value: true,
      observedAt: 1_100,
    });
    applyObservedPropertySample(stats, {
      name: "eof-reached",
      value: true,
      observedAt: 1_200,
    });
    applyEndFileEvent(stats, "eof", 1_210);
    recordPlayerExit(stats, { code: 0, signal: null });

    const result = finalizePlaybackResult(stats, { socketPathCleanedUp: true });
    expect(result.endReason).toBe("eof");
    expect(result.watchedSeconds).toBe(2_820);
  });

  test("tracks mpv buffering and seeking diagnostics without changing progress", () => {
    const stats = createPlayerStatsState("/tmp/mpv.sock");
    applyObservedPropertySample(stats, {
      name: "playback-time",
      value: 32,
      observedAt: 100,
    });
    applyObservedPropertySample(stats, {
      name: "paused-for-cache",
      value: true,
      observedAt: 110,
    });
    applyObservedPropertySample(stats, {
      name: "demuxer-cache-duration",
      value: 5.25,
      observedAt: 111,
    });
    applyObservedPropertySample(stats, {
      name: "cache-speed",
      value: 1_000_000,
      observedAt: 112,
    });
    applyObservedPropertySample(stats, {
      name: "seeking",
      value: true,
      observedAt: 113,
    });

    expect(stats.latestIpcSample?.positionSeconds).toBe(32);
    expect(stats.latestIpcSample?.pausedForCache).toBe(true);
    expect(stats.latestIpcSample?.demuxerCacheDurationSeconds).toBe(5.25);
    expect(stats.latestIpcSample?.cacheSpeedBytesPerSecond).toBe(1_000_000);
    expect(stats.latestIpcSample?.seeking).toBe(true);
  });

  test("a killed process is never promoted to eof on eof-reached residue alone", () => {
    const stats = createPlayerStatsState("/tmp/mpv.sock");
    applyObservedPropertySample(stats, {
      name: "playback-time",
      value: 1400,
      observedAt: 100,
    });
    applyObservedPropertySample(stats, {
      name: "duration",
      value: 1440,
      observedAt: 110,
    });
    applyObservedPropertySample(stats, {
      name: "eof-reached",
      value: true,
      observedAt: 120,
    });
    // No end-file event: mpv was SIGTERM'd before it could emit one.
    recordPlayerExit(stats, { code: null, signal: "SIGTERM" });

    const result = finalizePlaybackResult(stats, { socketPathCleanedUp: true });
    expect(result.endReason).toBe("quit");
    expect(result.endReason).not.toBe("eof");
  });

  test("a keep-open timeout without an end-file event never reads back as eof", () => {
    const stats = createPlayerStatsState("/tmp/mpv.sock");
    applyObservedPropertySample(stats, {
      name: "playback-time",
      value: 1437,
      observedAt: 100,
    });
    applyObservedPropertySample(stats, {
      name: "duration",
      value: 1440,
      observedAt: 110,
    });
    applyObservedPropertySample(stats, {
      name: "eof-reached",
      value: true,
      observedAt: 120,
    });
    // Clean exit but no end-file event (keep-open idles instead of emitting).
    recordPlayerExit(stats, { code: 0, signal: null });

    const result = finalizePlaybackResult(stats, { socketPathCleanedUp: true });
    expect(result.endReason).not.toBe("eof");
  });
});

test.each([65, 195, 260])("a dropped %ss network video is not a natural end", (duration) => {
  const stats = createPlayerStatsState();
  applyObservedPropertySample(stats, { name: "demuxer-via-network", value: true });
  applyObservedPropertySample(stats, { name: "duration", value: duration });
  applyObservedPropertySample(stats, { name: "time-pos", value: 26.5 });
  applyObservedPropertySample(stats, { name: "percent-pos", value: 2650 / duration });
  applyEndFileEvent(stats, "eof");
  expect(finalizePlaybackResult(stats, { socketPathCleanedUp: false })).toMatchObject({
    endReason: "unknown",
    suspectedDeadStream: true,
    watchedSeconds: 26.5,
    duration,
  });
});

test("a stale low percentage cannot undo real progress at the end of a short video", () => {
  const stats = createPlayerStatsState();
  applyObservedPropertySample(stats, { name: "demuxer-via-network", value: true });
  applyObservedPropertySample(stats, { name: "duration", value: 65 });
  applyObservedPropertySample(stats, { name: "time-pos", value: 26.5 });
  applyObservedPropertySample(stats, { name: "percent-pos", value: 41 });
  applyObservedPropertySample(stats, { name: "time-pos", value: 64.9 });
  applyEndFileEvent(stats, "eof");
  expect(finalizePlaybackResult(stats, { socketPathCleanedUp: false }).endReason).toBe("eof");
});
