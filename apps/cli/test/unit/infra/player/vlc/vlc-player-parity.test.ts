import { afterEach, describe, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { PlaybackGeneration } from "@/domain/playback/playback-generation";
import { MANAGED_MPV_CAPABILITIES } from "@/domain/playback/player-capabilities";
import { subscribePlayerKeyRequests } from "@/domain/playback/player-key-requests";
import type { PlaybackTimingMetadata, StreamInfo } from "@/domain/types";
import type { ActivePlayerControl } from "@/infra/player/PlayerControlService";
import type {
  PlayerOptions,
  PlayerPlaybackEvent,
  PlayerService,
} from "@/infra/player/PlayerService";
import { stopSharedStreamGateway } from "@/infra/player/stream-gateway";
import { type FindYoutubeMedia, VlcPlayerService } from "@/infra/player/vlc/vlc-player-service";
import type { VlcRuntime } from "@/infra/player/vlc/vlc-runtime";
import type { ShareLinkContext } from "@/infra/share/copy-share-link";
import type { JsonValue } from "@kunai/types";

afterEach(() => stopSharedStreamGateway());

type Answer = JsonValue | null;

/**
 * A scripted VLC that can be launched more than once. Polls answer
 * `answer()`; the test swaps it to move the fake file along.
 */
function fakeVlc(answersCommand: (command: string) => void = () => {}) {
  const timers: Array<() => void> = [];
  const requests: string[] = [];
  const launches: string[][] = [];
  const kills: string[] = [];
  let answer: () => Answer = () => null;
  let exitCurrent: (code: number) => void = () => {};
  let clock = 1_000_000;
  const asked: string[] = [];
  const downloads: string[] = [];
  const copied: ShareLinkContext[] = [];
  let online = true;
  const launchWaiters: Array<{ count: number; resolve: () => void }> = [];
  const runtime: VlcRuntime = {
    discover: () => "/usr/bin/vlc",
    spawn: (argv) => {
      launches.push([...argv]);
      for (const waiter of launchWaiters.filter((entry) => launches.length >= entry.count)) {
        waiter.resolve();
      }
      let resolveExit: (code: number) => void = () => {};
      const exited = new Promise<number>((resolve) => {
        resolveExit = resolve;
      });
      exitCurrent = resolveExit;
      return {
        exited,
        signalCode: null,
        kill: (signal) => {
          kills.push(String(signal ?? "SIGTERM"));
          resolveExit(0);
        },
      };
    },
    getJson: async (url) => {
      requests.push(url);
      answersCommand(new URL(url).search);
      return answer();
    },
    freePort: async () => 45678,
    makeSessionDir: async () => await mkdtemp(join(tmpdir(), "kunai-vlc-parity-")),
    removeSessionDir: async (dir) => await rm(dir, { recursive: true, force: true }),
    userConfigPath: () => "/nonexistent/vlcrc",
    setTimeout: (callback) => {
      timers.push(callback);
      return setTimeout(() => {}, 0);
    },
    clearTimeout: () => {},
    now: () => clock,
    streamAnswers: async ({ url }) => {
      asked.push(url);
      return online;
    },
    copyShareLink: async (moment) => {
      copied.push(moment);
      return { url: "https://kunai.example/w/abc", copied: true };
    },
    downloadSubtitle: async (url) => {
      downloads.push(url);
      return { bytes: new TextEncoder().encode("1"), extension: "srt" };
    },
  };
  const settle = async () => {
    // Session setup does real file I/O; let it and every queued promise run.
    for (let i = 0; i < 5; i += 1) {
      await new Promise((resolve) => setImmediate(resolve));
    }
  };
  return {
    runtime,
    requests,
    launches,
    kills,
    asked,
    downloads,
    copied,
    settle,
    goOffline: () => {
      online = false;
    },
    /** Resolves once VLC has been launched `count` times, then lets the first poll queue. */
    launched: async (count = 1) => {
      if (launches.length < count) {
        const wait = Promise.withResolvers<void>();
        launchWaiters.push({ count, resolve: wait.resolve });
        await wait.promise;
      }
      await settle();
    },
    setAnswer: (next: () => Answer) => {
      answer = next;
    },
    /** Advance the clock one poll interval and run the next queued timer. */
    poll: async () => {
      clock += 500;
      timers.shift()?.();
      await settle();
    },
    /** Drop queued timers (a finished file's poll loop) before the next file. */
    clearTimers: () => {
      timers.length = 0;
    },
    exit: async (code = 0) => {
      exitCurrent(code);
      await settle();
    },
  };
}

function playing(position: number, length = 1_440, displayed = position * 24): JsonValue {
  return {
    state: "playing",
    time: Math.floor(position),
    length,
    position: position / length,
    stats: { displayedpictures: displayed, decodedvideo: displayed },
    information: {
      category: {
        "Stream 0": { Type: "Video", Codec: "H264" },
        "Stream 1": { Type: "Audio", Codec: "AAC" },
      },
    },
  };
}

const STOPPED: JsonValue = { state: "stopped", time: 0, length: 0, position: 0, information: {} };

const STREAM: StreamInfo = { url: "https://cdn.example/ep.mp4", headers: {}, timestamp: 0 };

const TIMING: PlaybackTimingMetadata = {
  tmdbId: "1",
  type: "series",
  recap: [],
  intro: [{ startMs: 30_000, endMs: 90_400 }],
  credits: [],
  preview: [],
};

function harness(
  answersCommand?: (command: string) => void,
  mpv?: () => PlayerService,
  findYoutubeMedia: FindYoutubeMedia = async () => null,
) {
  const vlc = fakeVlc(answersCommand);
  /** The episodes asked for from inside VLC's window. */
  const asked: string[] = [];
  let active: ActivePlayerControl | null = null;
  const service = new VlcPlayerService({
    playerControl: {
      setActive: (control) => {
        active = control;
      },
      getActive: () => active,
      nextCurrentPlayback: async () => {
        asked.push("next");
        return true;
      },
      previousCurrentPlayback: async () => {
        asked.push("previous");
        return true;
      },
      pickSourceCurrentPlayback: async () => {
        asked.push("source");
        return true;
      },
      pickQualityCurrentPlayback: async () => {
        asked.push("quality");
        return true;
      },
      cycleAudioCurrentPlayback: async () => {
        asked.push("sub or dub");
        return true;
      },
      refreshCurrentPlayback: async () => {
        asked.push("reload");
        return true;
      },
    },
    runtime: vlc.runtime,
    findYoutubeMedia,
    mpv,
  });
  const events: PlayerPlaybackEvent[] = [];
  const generations: PlaybackGeneration[] = [];
  const options = (over: Partial<PlayerOptions> = {}): PlayerOptions => ({
    url: STREAM.url,
    displayTitle: "Show · S1E1",
    onPlaybackEvent: ({ event }) => events.push(event),
    onGenerationActivated: (generation) => generations.push(generation),
    ...over,
  });
  return { vlc, service, events, generations, options, asked, active: () => active };
}

/** Poll a decoding file from `from` seconds, one second per poll. */
async function playFrom(h: ReturnType<typeof harness>, from: number, polls: number) {
  for (let i = 0; i < polls; i += 1) {
    const position = from + i;
    h.vlc.setAnswer(() => playing(position));
    await h.vlc.poll();
  }
}

const seeks = (requests: readonly string[]) =>
  requests.filter((url) => url.includes("command=seek")).map((url) => url.split("val=")[1]);

describe("VLC auto-skip", () => {
  test("inside the intro, VLC seeks to its end once and Kunai is told", async () => {
    const h = harness();
    const playback = h.service.play(STREAM, h.options({ timing: TIMING }));
    await h.vlc.launched();
    await playFrom(h, 20, 14);
    expect(seeks(h.vlc.requests)).toEqual(["90"]);
    expect(h.events).toContainEqual({ type: "segment-skipped", kind: "intro", automatic: true });
    await h.vlc.exit();
    await playback;
  });

  test("with auto-skip paused, the skip key still skips the segment under the playhead", async () => {
    const h = harness();
    const playback = h.service.play(STREAM, h.options({ timing: TIMING }));
    await h.vlc.launched();
    h.active()?.updateAutoSkipEnabled?.(false);
    await playFrom(h, 20, 14);
    expect(seeks(h.vlc.requests)).toEqual([]);
    expect(await h.active()?.skipCurrentSegment?.()).toBe(true);
    expect(seeks(h.vlc.requests)).toEqual(["90"]);
    expect(h.events).toContainEqual({ type: "segment-skipped", kind: "intro", automatic: false });
    await h.vlc.exit();
    await playback;
  });

  test("timing that arrives after launch is honoured", async () => {
    const h = harness();
    const playback = h.service.play(STREAM, h.options({ timing: null }));
    await h.vlc.launched();
    await playFrom(h, 20, 12);
    expect(seeks(h.vlc.requests)).toEqual([]);
    h.active()?.updateTiming?.(TIMING);
    expect(h.active()?.getTimingSnapshot?.()).toBe(TIMING);
    await playFrom(h, 40, 5);
    expect(seeks(h.vlc.requests)).toEqual(["90"]);
    await h.vlc.exit();
    await playback;
  });
});

describe("VLC keeps its window for the next episode", () => {
  test("autoplay-chain: the file ends, the window stays, the next episode plays in it", async () => {
    const h = harness();
    const chain = h.options({ playbackMode: "autoplay-chain" });

    const first = h.service.play(STREAM, chain);
    await h.vlc.launched();
    expect(h.vlc.launches[0]).toContain("--play-and-stop");
    await playFrom(h, 1_430, 10);
    h.vlc.setAnswer(() => STOPPED);
    await h.vlc.poll();
    const firstResult = await first;
    expect(firstResult.endReason).toBe("eof");
    expect(h.vlc.kills).toEqual([]);

    h.vlc.clearTimers();
    h.vlc.setAnswer(() => playing(5));
    const second = h.service.play({ ...STREAM, url: "https://cdn.example/ep2.mp4" }, chain);
    await h.vlc.settle();
    expect(h.vlc.launches).toHaveLength(1);
    const inPlay = h.vlc.requests.find((url) => url.includes("command=in_play"));
    expect(inPlay).toContain(encodeURIComponent("https://cdn.example/ep2.mp4"));
    expect(h.generations).toEqual([
      { process: 1, cycle: 1 },
      { process: 1, cycle: 2 },
    ]);

    // Kunai's "next" stops the file and keeps the window.
    await playFrom(h, 5, 3);
    await h.active()?.stopCurrentFile?.("next");
    expect((await second).endReason).toBe("quit");
    expect(h.vlc.kills).toEqual([]);

    // Leaving the chain (post-play, exit) closes it.
    await h.service.releasePersistentSession();
    expect(h.vlc.kills).toEqual(["SIGTERM"]);
  });

  test("a file the kept window never opens ends as an error after its grace", async () => {
    const h = harness();
    const chain = h.options({ playbackMode: "autoplay-chain" });
    h.vlc.setAnswer(() => STOPPED);
    const playback = h.service.play(STREAM, chain);
    await h.vlc.launched();
    for (let i = 0; i < 8; i += 1) await h.vlc.poll();
    expect((await playback).endReason).toBe("error");
    await h.service.releasePersistentSession();
  });

  test("a window the user closed between episodes is replaced by a fresh VLC", async () => {
    const h = harness();
    const chain = h.options({ playbackMode: "autoplay-chain" });
    const first = h.service.play(STREAM, chain);
    await h.vlc.launched();
    await playFrom(h, 1_430, 10);
    h.vlc.setAnswer(() => STOPPED);
    await h.vlc.poll();
    await first;

    await h.vlc.exit(0);
    h.vlc.clearTimers();
    const second = h.service.play(STREAM, chain);
    await h.vlc.launched(2);
    expect(h.vlc.launches).toHaveLength(2);
    expect(h.generations.at(-1)).toEqual({ process: 2, cycle: 1 });
    await h.vlc.exit(0);
    await second;
  });

  test("outside autoplay-chain Kunai closes the window when the file ends", async () => {
    const h = harness();
    const playback = h.service.play(STREAM, h.options());
    await h.vlc.launched();
    await playFrom(h, 1_430, 10);
    h.vlc.setAnswer(() => STOPPED);
    await h.vlc.poll();
    expect((await playback).endReason).toBe("eof");
    expect(h.vlc.kills).toEqual(["SIGTERM"]);
    expect(h.events.at(-1)).toEqual({ type: "player-closed" });
  });

  test("the old file leaves VLC's list before the next one plays", async () => {
    const h = harness();
    const chain = h.options({ playbackMode: "autoplay-chain" });
    const first = h.service.play(STREAM, chain);
    await h.vlc.launched();
    await playFrom(h, 1_430, 10);
    h.vlc.setAnswer(() => STOPPED);
    await h.vlc.poll();
    await first;
    const second = h.service.play(STREAM, chain);
    await h.vlc.settle();
    const commands = h.vlc.requests.filter((url) => /pl_empty|in_play/.test(url));
    expect(commands[0]).toEndWith("?command=pl_empty");
    expect(commands[1]).toContain("command=in_play");
    await h.vlc.exit();
    await second;
  });
});

describe("VLC positions Kunai can trust", () => {
  test("a rewind is where the viewer is now, and it is not a stall", async () => {
    const h = harness();
    const playback = h.service.play(STREAM, h.options());
    await h.vlc.launched();
    await playFrom(h, 600, 5);
    await playFrom(h, 200, 5);
    await h.vlc.exit();
    const result = await playback;
    expect(result.endReason).toBe("quit");
    expect(result.lastReliableProgressSeconds).toBeLessThan(210);
    expect(h.events.map((event) => event.type)).not.toContain("stream-stalled");
  });

  test("a credits skip that ends the file finishes the episode", async () => {
    const h = harness();
    const playback = h.service.play(
      STREAM,
      h.options({ timing: { ...TIMING, credits: [{ startMs: 1_300_000, endMs: 1_440_000 }] } }),
    );
    await h.vlc.launched();
    await playFrom(h, 1_290, 14);
    expect(seeks(h.vlc.requests)).toEqual(["1440"]);
    // Measured: VLC stops within 300 ms of that seek, before another poll.
    h.vlc.setAnswer(() => STOPPED);
    await h.vlc.poll();
    expect((await playback).endReason).toBe("eof");
  });
});

describe("VLC stops partway through a stream", () => {
  async function stopAt600(prepare: (h: ReturnType<typeof harness>) => void) {
    const h = harness();
    const playback = h.service.play(STREAM, h.options());
    await h.vlc.launched();
    await playFrom(h, 600, 5);
    prepare(h);
    h.vlc.setAnswer(() => STOPPED);
    await h.vlc.poll();
    return { h, result: await playback };
  }

  test("a server that went away is a dead stream, so Kunai carries on elsewhere", async () => {
    const { h, result } = await stopAt600((current) => current.vlc.goOffline());
    expect(h.vlc.asked).toEqual([STREAM.url]);
    expect(result.endReason).toBe("error");
    expect(result.suspectedDeadStream).toBe(true);
    expect(result.lastReliableProgressSeconds).toBeGreaterThan(600);
  });

  test("a server that still answers means the viewer pressed Stop", async () => {
    const { result } = await stopAt600(() => {});
    expect(result.endReason).toBe("quit");
    expect(result.suspectedDeadStream).toBeUndefined();
  });

  test("a window the viewer closed is never questioned", async () => {
    const h = harness();
    const playback = h.service.play(STREAM, h.options());
    await h.vlc.launched();
    await playFrom(h, 600, 5);
    h.vlc.goOffline();
    await h.vlc.exit();
    expect((await playback).endReason).toBe("quit");
    expect(h.vlc.asked).toEqual([]);
  });
});

describe("VLC subtitles while playing", () => {
  test("a subtitle picked in Kunai is loaded once, shown, and can be turned off", async () => {
    const subtitles: number[] = [];
    const h = harness((command) => {
      if (command.includes("command=addsubtitle")) subtitles.push(2 + subtitles.length);
    });
    const withTracks = () => {
      const category: Record<string, JsonValue> = {
        "Stream 0": { Type: "Video", Codec: "H264" },
        "Stream 1": { Type: "Audio", Codec: "AAC" },
      };
      for (const id of subtitles) category[`Stream ${id}`] = { Type: "Subtitle" };
      return {
        state: "playing",
        time: 30,
        length: 1_440,
        position: 30 / 1_440,
        stats: { displayedpictures: 700 },
        information: { category },
      };
    };
    const playback = h.service.play(STREAM, h.options());
    await h.vlc.launched();
    h.vlc.setAnswer(withTracks);
    await h.vlc.poll();

    const picked = "https://subs.example/en.srt";
    expect(await h.active()?.selectSubtitle?.({ subtitleUrl: picked })).toBe(true);
    expect(await h.active()?.selectSubtitle?.({ subtitleUrl: null })).toBe(true);
    expect(await h.active()?.selectSubtitle?.({ subtitleUrl: picked })).toBe(true);
    const shown = h.vlc.requests.flatMap(
      (url) => /subtitle_track&val=(-?\d+)/.exec(url)?.slice(1) ?? [],
    );
    expect(shown).toEqual(["2", "-1", "2"]);
    expect(h.vlc.downloads).toEqual([picked]);
    // VLC is given Kunai's own file, never the address.
    expect(h.vlc.requests.some((url) => url.includes("subs.example"))).toBe(false);

    expect(
      await h.active()?.attachSubtitles?.({ primarySubtitle: "https://subs.example/fr.srt" }),
    ).toBe(1);
    expect(h.events).toContainEqual({ type: "late-subtitles-attached", trackCount: 1 });
    await h.vlc.exit();
    await playback;
  });
});

test("a YouTube video yt-dlp cannot place for VLC plays in mpv", async () => {
  const played: string[] = [];
  const h = harness(undefined, () => ({
    capabilities: MANAGED_MPV_CAPABILITIES,
    play: async (stream) => {
      played.push(stream.url);
      return { watchedSeconds: 5, duration: 5, endReason: "eof" };
    },
    playLocal: async () => ({ watchedSeconds: 0, duration: 0, endReason: "quit" }),
    releasePersistentSession: async () => {},
    killActiveMpvProcessesSync: () => {},
    beginShutdown: () => {},
    isAvailable: async () => true,
  }));
  const url = "https://www.youtube.com/watch?v=aqz-KE-bpKQ";
  const result = await h.service.play({ ...STREAM, url, requiresYtdl: true }, h.options());
  expect(result.endReason).toBe("eof");
  expect(played).toEqual([url]);
  expect(h.vlc.launches).toEqual([]);
});

test("YouTube plays in VLC, its sound from a second address", async () => {
  const h = harness(undefined, undefined, async ({ watchUrl, format }) => {
    expect([watchUrl, format]).toEqual(["https://www.youtube.com/watch?v=aqz-KE-bpKQ", "bv*+ba"]);
    return { url: "https://media.example/video", audioUrl: "https://media.example/audio" };
  });
  const url = "https://www.youtube.com/watch?v=aqz-KE-bpKQ";
  const playback = h.service.play(
    { ...STREAM, url, requiresYtdl: true, ytdlFormat: "bv*+ba" },
    h.options(),
  );
  await h.vlc.launched();
  expect(h.vlc.launches[0]).toContain("https://media.example/video");
  expect(h.vlc.launches[0]).toContain(":input-slave=https://media.example/audio");
  await h.vlc.exit();
  await playback;
});

/** What Kunai wrote on the picture, in order. */
const said = (requests: readonly string[]) =>
  requests.map((url) => new URL(url).searchParams.get("say")).filter((text) => text !== null);

/** One poll in which VLC also reports a key pressed in its window. */
async function press(h: ReturnType<typeof harness>, key: number, position: number) {
  let reported = false;
  h.vlc.setAnswer(() => {
    if (reported) return playing(position);
    reported = true;
    return { ...Object(playing(position)), kunaikey: key };
  });
  await h.vlc.poll();
}

const KEY_1 = "1".charCodeAt(0);
/** As VLC reports it: the character, plus its own flag for Shift. */
const SHIFT_QUESTION_MARK = 0x0200_0000 + "?".charCodeAt(0);
const ENTER = 13;
const BACKSPACE = 8;

describe("inside VLC's window", () => {
  test("a part that will not skip by itself is offered once, and Enter skips it", async () => {
    const h = harness();
    const playback = h.service.play(STREAM, h.options({ timing: TIMING, autoSkipEnabled: false }));
    await h.vlc.launched();
    await playFrom(h, 20, 14);
    expect(said(h.vlc.requests)).toEqual(["Skip intro? Press Enter"]);
    expect(seeks(h.vlc.requests)).toEqual([]);

    await press(h, ENTER, 34);
    expect(seeks(h.vlc.requests)).toEqual(["90"]);
    expect(h.events).toContainEqual({ type: "segment-skipped", kind: "intro", automatic: false });
    expect(said(h.vlc.requests).at(-1)).toBe("Skipped intro");
    await h.vlc.exit();
    await playback;
  });

  test("Enter outside such a part does nothing", async () => {
    const h = harness();
    const playback = h.service.play(STREAM, h.options({ timing: TIMING }));
    await h.vlc.launched();
    await playFrom(h, 5, 4);
    await press(h, ENTER, 9);
    expect(seeks(h.vlc.requests)).toEqual([]);
    await h.vlc.exit();
    await playback;
  });

  test("n and p ask Kunai for the next and previous episode", async () => {
    const h = harness();
    const playback = h.service.play(STREAM, h.options());
    await h.vlc.launched();
    await playFrom(h, 5, 3);
    await press(h, "n".charCodeAt(0), 8);
    await press(h, "p".charCodeAt(0), 9);
    expect(h.asked).toEqual(["next", "previous"]);
    // VLC's own next and previous would start this file again.
    expect(h.vlc.launches[0]).toContain("--key-next=");
    expect(h.vlc.launches[0]).toContain("--key-prev=");
    await h.vlc.exit();
    await playback;
  });

  test("an automatic skip counts down on the picture first", async () => {
    const h = harness();
    const playback = h.service.play(STREAM, h.options({ timing: TIMING }));
    await h.vlc.launched();
    await playFrom(h, 28, 7);
    expect(said(h.vlc.requests)).toEqual([
      "Skip intro in 3 s",
      "Skip intro in 2 s",
      "Skip intro in 1 s",
      "Skipped intro",
    ]);
    await h.vlc.exit();
    await playback;
  });

  test("? opens Kunai's menu, and a number there does what it says", async () => {
    const h = harness();
    const copies: boolean[] = [];
    const playback = h.service.play(
      STREAM,
      h.options({
        shareLinkContext: {
          mode: "anime",
          title: { id: "1", type: "series", name: "Show" },
          episode: { season: 1, episode: 1 },
          onCopied: (result) => copies.push(result?.copied ?? false),
        },
      }),
    );
    await h.vlc.launched();
    await playFrom(h, 5, 3);
    // A number means nothing until the menu is open.
    await press(h, KEY_1, 8);
    expect(h.vlc.copied).toEqual([]);

    await press(h, SHIFT_QUESTION_MARK, 9);
    expect(said(h.vlc.requests).at(-1)).toBe(
      [
        "Kunai",
        "1   Copy a link to this moment",
        "2   Another source",
        "3   Quality",
        "4   Sub or dub",
        "5   Reload the stream",
        "6   Episodes",
        "7   Stop skipping by itself",
        "?   Close",
      ].join("\n"),
    );
    await press(h, KEY_1, 10);
    // Where the last poll saw the picture, half a second ago.
    expect(h.vlc.copied[0]?.startSeconds).toBe(9);
    expect(copies).toEqual([true]);
    expect(said(h.vlc.requests).at(-1)).toBe("Link copied");

    for (const [number, position] of [
      [2, 11],
      [3, 13],
      [4, 15],
      [5, 17],
    ] as const) {
      await press(h, SHIFT_QUESTION_MARK, position);
      await press(h, KEY_1 + number - 1, position + 1);
    }
    expect(h.asked).toEqual(["source", "quality", "sub or dub", "reload"]);

    const requested: string[] = [];
    const unsubscribe = subscribePlayerKeyRequests((id) => requested.push(id));
    for (const number of [6, 7]) {
      await press(h, SHIFT_QUESTION_MARK, 20 + number);
      await press(h, KEY_1 + number - 1, 20 + number);
    }
    unsubscribe();
    expect(requested).toEqual(["player-episode", "player-autoskip"]);
    await h.vlc.exit();
    await playback;
  });

  test("the menu closes on ? again, by itself, and when Kunai writes something else", async () => {
    const h = harness();
    const playback = h.service.play(STREAM, h.options());
    await h.vlc.launched();
    await playFrom(h, 5, 3);
    await press(h, SHIFT_QUESTION_MARK, 8);
    await press(h, SHIFT_QUESTION_MARK, 9);
    expect(said(h.vlc.requests).at(-1)).toBe(" ");
    await press(h, KEY_1, 10);

    await press(h, SHIFT_QUESTION_MARK, 11);
    await playFrom(h, 12, 21);
    await press(h, KEY_1, 34);

    await press(h, SHIFT_QUESTION_MARK, 35);
    await h.active()?.showOsdMessage?.("This is the last episode.", 2_500);
    await press(h, KEY_1, 36);
    expect(h.asked).toEqual([]);
    await h.vlc.exit();
    await playback;
  });

  test("a resume nobody was asked about can be undone with Backspace, for a while", async () => {
    const h = harness();
    const resume = { startAt: 0, resumePromptAt: 612, resumeStartChoicePrompt: true };
    const playback = h.service.play(STREAM, h.options(resume));
    await h.vlc.launched();
    await playFrom(h, 612, 6);
    expect(said(h.vlc.requests)).toEqual(["Resumed at 10:12. Backspace starts over"]);
    await press(h, BACKSPACE, 618);
    expect(seeks(h.vlc.requests)).toEqual(["0"]);

    await playFrom(h, 0, 25);
    await press(h, BACKSPACE, 25);
    expect(seeks(h.vlc.requests)).toEqual(["0"]);
    await h.vlc.exit();
    await playback;
  });

  test("a start the person chose is not announced", async () => {
    const h = harness();
    const playback = h.service.play(STREAM, h.options({ startAt: 612 }));
    await h.vlc.launched();
    await playFrom(h, 612, 6);
    expect(said(h.vlc.requests)).toEqual([]);
    await h.vlc.exit();
    await playback;
  });

  test("Kunai's own notices are written on the picture", async () => {
    const h = harness();
    const playback = h.service.play(STREAM, h.options());
    await h.vlc.launched();
    await playFrom(h, 5, 3);
    await h.active()?.showOsdMessage?.("This is the last episode.", 2_500);
    const last = new URL(h.vlc.requests.at(-1) ?? "").searchParams;
    expect([last.get("say"), last.get("ms"), last.get("at")]).toEqual([
      "This is the last episode.",
      "2500",
      "top",
    ]);
    await h.vlc.exit();
    await playback;
  });

  test("bytes that arrive before the first picture are reported", async () => {
    const h = harness();
    const playback = h.service.play(STREAM, h.options());
    await h.vlc.launched();
    h.vlc.setAnswer(() => ({ state: "playing", length: 0, stats: { demuxreadbytes: 4_096 } }));
    await h.vlc.poll();
    await h.vlc.poll();
    expect(h.events.filter((event) => event.type === "network-sample")).toEqual([
      { type: "network-sample", rawInputRate: 4_096 },
    ]);
    await h.vlc.exit();
    await playback;
  });
});
