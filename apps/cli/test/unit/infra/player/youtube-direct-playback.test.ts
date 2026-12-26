import { describe, expect, test } from "bun:test";

import { isStreamTimestampFresh } from "@/domain/playback/in-memory-stream-replay-policy";
import type { PlaybackResult, StreamInfo } from "@/domain/types";
import { buildPersistentLoadfileOptions } from "@/infra/player/mpv-stream-http-headers";
import type { ActivePlayerControl } from "@/infra/player/PlayerControlService";
import type { PlayerPlaybackEvent } from "@/infra/player/PlayerService";
import { PlayerServiceImpl } from "@/infra/player/PlayerServiceImpl";
import {
  createDirectFallbackEventGate,
  isYoutubeDirectMediaUrl,
  runWithDirectYoutubeFallback,
  shouldFallbackDirectYoutubePlayback,
  toDirectYoutubePlaybackStream,
  YOUTUBE_DIRECT_EXPIRY_MARGIN_MS,
} from "@/infra/player/youtube-direct-playback";
import { buildMpvArgs } from "@/mpv";

const FUTURE_EXPIRE_MS = 1_900_000_000_000;
const NOW_MS = FUTURE_EXPIRE_MS - 3_600_000;

function makeYoutubeStream(overrides: Partial<StreamInfo> = {}): StreamInfo {
  return {
    url: "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
    headers: {},
    requiresYtdl: true,
    ytdlFormat: "137+ba",
    ytdlRawOptions: undefined,
    timestamp: NOW_MS,
    directMedia: {
      url: "https://rr2---sn-a.googlevideo.com/videoplayback?expire=1900000000&itag=137",
      audioUrl: "https://rr2---sn-a.googlevideo.com/videoplayback?expire=1900000000&itag=251",
      headers: { "User-Agent": "Mozilla/5.0 Test" },
      expiresAt: FUTURE_EXPIRE_MS,
    },
    ...overrides,
  };
}

function makePlaybackResult(
  overrides: Partial<Extract<PlaybackResult, { readonly resultSource?: "ipc" | "unknown" }>> = {},
): PlaybackResult {
  return {
    watchedSeconds: 0,
    duration: 0,
    endReason: "error",
    resultSource: "ipc",
    playerExitedCleanly: false,
    playerExitCode: 2,
    playerExitSignal: null,
    socketPathCleanedUp: true,
    lastNonZeroPositionSeconds: 0,
    lastNonZeroDurationSeconds: 0,
    lastTrustedProgressSeconds: 0,
    lastReliableProgressSeconds: 0,
    ...overrides,
  };
}

describe("youtube direct playback", () => {
  test("recognizes googlevideo.com URLs and rejects other hosts", () => {
    expect(isYoutubeDirectMediaUrl("https://rr2---sn-a.googlevideo.com/videoplayback")).toBe(true);
    expect(
      isYoutubeDirectMediaUrl("https://manifest.googlevideo.com/api/manifest/hls_playlist"),
    ).toBe(true);
    expect(isYoutubeDirectMediaUrl("https://googlevideo.com/videoplayback")).toBe(true);
    expect(isYoutubeDirectMediaUrl("https://evilgooglevideo.com/videoplayback")).toBe(false);
    expect(isYoutubeDirectMediaUrl("https://www.youtube.com/watch?v=dQw4w9WgXcQ")).toBe(false);
  });

  test("converts fresh direct media and skips expired addresses", () => {
    const stream = makeYoutubeStream();
    const direct = toDirectYoutubePlaybackStream(stream, NOW_MS);
    expect(direct?.url).toContain("itag=137");
    expect(direct?.audioUrl).toContain("itag=251");
    expect(direct?.headers["User-Agent"]).toBe("Mozilla/5.0 Test");
    expect(direct?.requiresYtdl).toBe(false);
    expect(direct?.directMedia).toBeUndefined();

    // Past the expiry margin (e.g. replay after a 7-hour pause): returns null so ytdl_hook runs.
    expect(
      toDirectYoutubePlaybackStream(stream, FUTURE_EXPIRE_MS - YOUTUBE_DIRECT_EXPIRY_MARGIN_MS),
    ).toBeNull();
    expect(isStreamTimestampFresh(stream, FUTURE_EXPIRE_MS)).toBe(false);
  });

  test("falls back only on startup error without progress and never after quit or abort", () => {
    expect(shouldFallbackDirectYoutubePlayback(makePlaybackResult(), false)).toBe(true);
    expect(shouldFallbackDirectYoutubePlayback(makePlaybackResult(), true)).toBe(false);
    expect(
      shouldFallbackDirectYoutubePlayback(makePlaybackResult({ endReason: "quit" }), false),
    ).toBe(false);
    expect(
      shouldFallbackDirectYoutubePlayback(makePlaybackResult({ endReason: "eof" }), false),
    ).toBe(false);
    expect(
      shouldFallbackDirectYoutubePlayback(makePlaybackResult({ watchedSeconds: 12 }), false),
    ).toBe(false);
    // A resume point is not progress: nothing has played yet.
    expect(
      shouldFallbackDirectYoutubePlayback(
        makePlaybackResult({ lastReliableProgressSeconds: 600 }),
        false,
      ),
    ).toBe(true);
  });

  test("event gate suppresses failure/close noise when falling back and flushes on normal finish", async () => {
    const emitted: PlayerPlaybackEvent[] = [];
    const fallbackResult = await runWithDirectYoutubeFallback({
      publish: (event) => emitted.push(event),
      runDirect: async (gated) => {
        gated({ type: "opening-stream" });
        gated({ type: "ipc-command-failed", command: "loadfile", error: "403" });
        gated({ type: "player-closed" });
        return makePlaybackResult({ endReason: "error" });
      },
      runFallback: async () => {
        emitted.push({ type: "playback-started" });
        return makePlaybackResult({ endReason: "eof", watchedSeconds: 45 });
      },
    });
    expect(fallbackResult.endReason).toBe("eof");
    expect(emitted.map((e) => e.type)).toEqual(["opening-stream", "playback-started"]);

    // When direct succeeds, buffered close events flush normally.
    const flushed: PlayerPlaybackEvent[] = [];
    const gate = createDirectFallbackEventGate((e) => flushed.push(e));
    gate.publish({ type: "player-closed" });
    expect(flushed).toEqual([]);
    gate.flush();
    expect(flushed.map((e) => e.type)).toEqual(["player-closed"]);
  });

  test("a stall held back during the opening is told before the picture, not after", () => {
    const told: PlayerPlaybackEvent["type"][] = [];
    const gate = createDirectFallbackEventGate((event) => told.push(event.type));
    gate.publish({ type: "ipc-stalled", command: "loadfile", error: "timeout" });
    expect(told).toEqual([]);
    gate.publish({ type: "playback-started" });
    gate.flush();
    expect(told).toEqual(["ipc-stalled", "playback-started"]);
  });

  test("passes audioUrl through buildMpvArgs and persistent loadfile without unloading ytdl_hook", () => {
    const directUrl =
      "https://manifest.googlevideo.com/api/manifest/hls_playlist/playlist/index.m3u8";
    const audioUrl = "https://rr2---sn-a.googlevideo.com/videoplayback?itag=251";

    // One-shot disables ytdl and passes audio-files-append.
    const oneShotArgs = buildMpvArgs(
      {
        url: directUrl,
        audioUrl,
        headers: { "User-Agent": "UA-1" },
        subtitle: null,
        displayTitle: "Video",
        requiresYtdl: false,
      },
      null,
    );
    expect(oneShotArgs).toContain("--ytdl=no");
    expect(oneShotArgs).toContain(`--audio-files-append=${audioUrl}`);

    // Persistent keeps ytdl loaded (relying on ytdl_hook-exclude) and scopes options.
    const persistentArgs = buildMpvArgs(
      {
        url: directUrl,
        audioUrl,
        headers: { "User-Agent": "UA-1" },
        subtitle: null,
        displayTitle: "Video",
        requiresYtdl: false,
      },
      null,
      { persistent: true },
    );
    expect(persistentArgs).not.toContain("--ytdl=no");
    expect(persistentArgs).toContain(
      "--script-opts=ytdlautoformat-domains=,ytdl_hook-exclude=%19%%.googlevideo%.com/",
    );
    expect(persistentArgs).toContain(`--audio-files-append=${audioUrl}`);

    // Persistent loadfile clears prior external audio and appends the new one without ytdl=no.
    const loadOpts = buildPersistentLoadfileOptions(directUrl, 30, {}, { audioUrl });
    expect(loadOpts["audio-files-clr"]).toBe("");
    expect(loadOpts["audio-files-append"]).toBe(audioUrl);
    expect(loadOpts.ytdl).toBeUndefined();
    expect(loadOpts.start).toBe("30");
  });

  test("PlayerServiceImpl tries direct URL first and silently falls back to watch URL on startup 403", async () => {
    const launches: Array<{ url: string; audioUrl?: string; requiresYtdl?: boolean }> = [];
    const emitted: PlayerPlaybackEvent[] = [];
    const diagnostics: Array<{ operation?: string }> = [];

    const player = new PlayerServiceImpl({
      logger: { debug() {}, info() {}, warn() {}, error() {} } as never,
      tracer: { startSpan: () => ({ end() {} }) } as never,
      diagnostics: { record: (event) => diagnostics.push(event) },
      playerControl: { setActive() {}, getActive: () => null } as never,
      config: {
        startupPriority: "fast",
        hdrMode: "auto",
        mpvHwdec: "mpv-default",
        mpvAvsyncRecovery: true,
        getRaw: () => ({}),
      } as never,
      launchMpv: async (opts) => {
        launches.push({
          url: opts.url,
          audioUrl: opts.audioUrl,
          requiresYtdl: opts.requiresYtdl,
        });
        if (launches.length === 1) {
          opts.onPlaybackEvent?.({ type: "ipc-command-failed", command: "loadfile", error: "403" });
          opts.onPlaybackEvent?.({ type: "player-closed" });
          return makePlaybackResult({ endReason: "error", watchedSeconds: 0 });
        }
        opts.onPlaybackEvent?.({ type: "playback-started" });
        return makePlaybackResult({ endReason: "eof", watchedSeconds: 90, duration: 90 });
      },
    });

    const stream = makeYoutubeStream({
      directMedia: {
        url: "https://rr2---sn-a.googlevideo.com/videoplayback?expire=9999999999&itag=137",
        audioUrl: "https://rr2---sn-a.googlevideo.com/videoplayback?expire=9999999999&itag=251",
        headers: { "User-Agent": "UA-Direct" },
        expiresAt: 9_999_999_999_000,
      },
    });
    const result = await player.play(stream, {
      url: stream.url,
      displayTitle: "Test Video",
      playbackMode: "manual",
      onPlaybackEvent: ({ event }) => emitted.push(event),
    });

    expect(launches).toHaveLength(2);
    expect(launches[0]?.url).toContain("googlevideo.com");
    expect(launches[0]?.audioUrl).toContain("itag=251");
    expect(launches[0]?.requiresYtdl).toBe(false);
    expect(launches[1]?.url).toBe("https://www.youtube.com/watch?v=dQw4w9WgXcQ");
    expect(launches[1]?.audioUrl).toBeUndefined();
    expect(launches[1]?.requiresYtdl).toBe(true);
    expect(result.endReason).toBe("eof");
    expect(emitted.some((e) => e.type === "ipc-command-failed")).toBe(false);
    expect(diagnostics.some((d) => d.operation === "mpv.youtube.direct-fallback")).toBe(true);
  });

  test("a player closed for good is not opened again by the fallback", async () => {
    let launches = 0;
    let control: ActivePlayerControl | null = null;
    const player = new PlayerServiceImpl({
      logger: { debug() {}, info() {}, warn() {}, error() {} } as never,
      tracer: { startSpan: () => ({ end() {} }) } as never,
      diagnostics: { record() {} },
      playerControl: {
        setActive: (next: ActivePlayerControl | null) => {
          control = next;
        },
        getActive: () => control,
      } as never,
      config: {
        startupPriority: "fast",
        hdrMode: "auto",
        mpvHwdec: "mpv-default",
        mpvAvsyncRecovery: true,
        getRaw: () => ({}),
      } as never,
      launchMpv: async (opts) => {
        launches += 1;
        opts.onControlReady?.({ id: "window", stop: async () => {} } as never);
        await control?.stop("user");
        return makePlaybackResult({ endReason: "error" });
      },
    });
    const stream = makeYoutubeStream({
      directMedia: {
        url: "https://rr2---sn-a.googlevideo.com/videoplayback?expire=9999999999&itag=137",
        headers: {},
        expiresAt: 9_999_999_999_000,
      },
    });
    await player.play(stream, {
      url: stream.url,
      displayTitle: "Test Video",
      playbackMode: "manual",
    });
    expect(launches).toBe(1);
  });
});
