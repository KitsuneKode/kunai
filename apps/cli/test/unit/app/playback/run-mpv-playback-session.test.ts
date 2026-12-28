import { describe, expect, test } from "bun:test";

import {
  transitionPlaybackStatus,
  type PlaybackStatusDecision,
  type PlaybackStatusSignal,
  type PlaybackStatusSnapshot,
} from "@/app/playback/playback-status-policy";
import {
  runMpvPlaybackSession,
  type StallAbortReason,
  type StartupTimers,
} from "@/app/playback/run-mpv-playback-session";
import { INITIAL_PLAYBACK_GENERATION } from "@/domain/playback/playback-generation";
import {
  MANAGED_MPV_CAPABILITIES,
  type PlayerCapabilities,
} from "@/domain/playback/player-capabilities";
import type { EpisodeInfo, PlaybackResult, StreamInfo, TitleInfo } from "@/domain/types";
import type {
  PlayerOptions,
  PlayerPlaybackEvent,
  PlayerService,
} from "@/infra/player/PlayerService";
import type { LocalPlaybackSource } from "@/services/offline/local-playback-source";

const TITLE: TitleInfo = { id: "1396", name: "Test", type: "series" };
const EPISODE: EpisodeInfo = { season: 1, episode: 1 };
const STREAM: StreamInfo = {
  url: "https://example.test/stream.m3u8",
  headers: {},
  timestamp: Date.now(),
};
const LOCAL_SOURCE: LocalPlaybackSource = {
  kind: "local",
  jobId: "job-1",
  titleId: "1396",
  titleName: "Test",
  mediaKind: "series",
  providerId: "vidking",
  season: 1,
  episode: 1,
  filePath: "/tmp/test.mkv",
  subtitlePath: "/tmp/test.vtt",
};

const FINISHED: PlaybackResult = {
  endReason: "eof",
  watchedSeconds: 10,
  duration: 10,
  lastNonZeroPositionSeconds: 10,
  lastNonZeroDurationSeconds: 10,
  playerExitCode: 0,
  playerExitSignal: null,
};

const GEN_1 = { process: 1, cycle: 1 } as const;
const GEN_2 = { process: 1, cycle: 2 } as const;

/**
 * A real policy-backed status store: the point of these tests is the wiring
 * between the session loop and the policy, so the policy itself is not faked.
 */
function createStatusStore() {
  let snapshot: PlaybackStatusSnapshot = {
    status: "loading",
    generation: INITIAL_PLAYBACK_GENERATION,
  };
  const writes: PlaybackStatusSnapshot[] = [];
  const clearFeedbackWrites: boolean[] = [];

  return {
    get snapshot() {
      return snapshot;
    },
    writes,
    clearFeedbackWrites,
    apply(signal: PlaybackStatusSignal): PlaybackStatusDecision {
      const decision = transitionPlaybackStatus(snapshot, signal);
      if (decision.accepted && decision.statusChanged) {
        snapshot = decision.snapshot;
        writes.push(decision.snapshot);
        clearFeedbackWrites.push(decision.clearFeedback);
      }
      return decision;
    },
  };
}

type Emit = (event: PlayerPlaybackEvent, generation?: { process: number; cycle: number }) => void;

type Harness = {
  readonly store: ReturnType<typeof createStatusStore>;
  /** State at the moment mpv returned, before the completion signal is applied. */
  readonly beforeCompletion: {
    readonly snapshot: PlaybackStatusSnapshot;
    readonly writes: readonly PlaybackStatusSnapshot[];
    readonly clearFeedbackWrites: readonly boolean[];
  };
  readonly presence: string[];
  readonly presenceSnapshots: PlaybackStatusSnapshot[];
  readonly feedback: unknown[];
  readonly tracks: PlayerPlaybackEvent[];
  readonly confirmedStarts: number;
  readonly startupAborts: StallAbortReason[];
  readonly result: PlaybackResult;
};

async function runSession(
  script: (emit: Emit, store: ReturnType<typeof createStatusStore>) => void,
  options: {
    readonly result?: PlaybackResult;
    readonly activation?: { process: number; cycle: number };
    readonly stream?: StreamInfo;
    readonly capabilities?: PlayerCapabilities;
    readonly localPlaybackSource?: LocalPlaybackSource;
    readonly startupTimers?: StartupTimers;
    readonly startupWindow?: { until: number; fast: boolean };
  } = {},
): Promise<Harness> {
  const store = createStatusStore();
  const presence: string[] = [];
  const presenceSnapshots: PlaybackStatusSnapshot[] = [];
  const feedback: unknown[] = [];
  const tracks: PlayerPlaybackEvent[] = [];
  let confirmedStarts = 0;
  const startupAborts: StallAbortReason[] = [];
  const activation = options.activation ?? GEN_1;

  let beforeCompletion: Harness["beforeCompletion"] = {
    snapshot: store.snapshot,
    writes: [],
    clearFeedbackWrites: [],
  };

  const player: PlayerService = {
    capabilities: options.capabilities ?? MANAGED_MPV_CAPABILITIES,
    play: async (_stream, playOptions: PlayerOptions) => {
      playOptions.onGenerationActivated?.(activation);
      script(
        (event, generation) =>
          playOptions.onPlaybackEvent?.({ generation: generation ?? activation, event }),
        store,
      );
      beforeCompletion = {
        snapshot: store.snapshot,
        writes: [...store.writes],
        clearFeedbackWrites: [...store.clearFeedbackWrites],
      };
      return options.result ?? FINISHED;
    },
    releasePersistentSession: async () => undefined,
    killActiveMpvProcessesSync: () => undefined,
    beginShutdown: () => undefined,
    isAvailable: async () => true,
    playLocal: async () => FINISHED,
  };

  const record =
    (name: string) =>
    (input: { snapshot?: PlaybackStatusSnapshot } = {}) => {
      presence.push(name);
      if (input.snapshot) presenceSnapshots.push(input.snapshot);
    };

  const result = await runMpvPlaybackSession({
    stream: options.stream ?? STREAM,
    localPlaybackSource: options.localPlaybackSource,
    startupTimers: options.startupTimers,
    startupWindow: options.startupWindow,
    title: TITLE,
    episode: EPISODE,
    player,
    playOptions: {},
    subtitleStatus: "none",
    startAt: 0,
    sessionAborted: false,
    iterationAborted: false,
    shareLinkContext: {
      mode: "series",
      title: TITLE,
      episode: { season: 1, episode: 1 },
    },
    timing: null,
    hooks: {
      onFeedback: (update) => feedback.push(update),
      onPresenceLaunch: () => presence.push("launch"),
      onPresenceStarted: record("started"),
      onPresenceProgress: record("progress"),
      onPresenceSubtitles: record("subtitles"),
      onPresencePaused: record("paused"),
      onPresenceResumed: record("resumed"),
      applyPlaybackStatusSignal: (signal) => store.apply(signal),
      onTrackChanged: (event) => tracks.push(event),
      onShareCopied: () => undefined,
      onPlayerReady: () => undefined,
      onConfirmedPlaybackStart: () => {
        confirmedStarts += 1;
      },
      onStallAbort: (reason) => {
        startupAborts.push(reason);
      },
    },
  });

  return {
    store,
    beforeCompletion,
    presence,
    presenceSnapshots,
    feedback,
    tracks,
    confirmedStarts,
    startupAborts,
    result,
  };
}

describe("runMpvPlaybackSession queue acknowledgement boundary", () => {
  test("mpv process start does not acknowledge", async () => {
    const harness = await runSession((emit) => emit({ type: "mpv-process-started" }));
    expect(harness.confirmedStarts).toBe(0);
  });

  test("ipc-connected does not acknowledge", async () => {
    const harness = await runSession((emit) => emit({ type: "ipc-connected" }));
    expect(harness.confirmedStarts).toBe(0);
  });

  test("playback-started acknowledges once", async () => {
    const harness = await runSession((emit) => {
      emit({ type: "playback-started" });
      emit({ type: "playback-started" });
    });
    expect(harness.confirmedStarts).toBe(1);
  });
});

describe("runMpvPlaybackSession video that never decodes", () => {
  test("video-not-decoding aborts through startup recovery once, without acknowledging", async () => {
    const evidence = {
      type: "video-not-decoding",
      secondsWithoutVideo: 10,
      codec: "hevc",
    } as const satisfies PlayerPlaybackEvent;
    const harness = await runSession((emit) => {
      emit({ type: "mpv-process-started" });
      emit(evidence);
      emit(evidence);
    });

    expect(harness.startupAborts).toEqual([{ kind: "video-not-decoding", evidence }]);
    expect(harness.confirmedStarts).toBe(0);
    expect(harness.feedback).toContainEqual(
      expect.objectContaining({ detail: "mpv can't show this video. Trying another source" }),
    );
  });
});

describe("runMpvPlaybackSession mid-stream failover", () => {
  const dead = {
    type: "stream-unrecoverable",
    stallKind: "network-read-dead",
    secondsWithoutProgress: 8,
  } as const satisfies PlayerPlaybackEvent;

  test("a stream that dies after it started moves to the next source at the position", async () => {
    // The abort stops mpv, which then reports a quit.
    const harness = await runSession(
      (emit) => {
        emit({ type: "playback-started" });
        emit({ type: "playback-progress", positionSeconds: 754, durationSeconds: 1_420 });
        emit(dead);
        emit(dead);
      },
      { result: { ...FINISHED, endReason: "quit", watchedSeconds: 754, duration: 1_420 } },
    );

    expect(harness.startupAborts).toEqual([
      { kind: "stream-dead", evidence: dead, positionSeconds: 754 },
    ]);
    expect(harness.feedback).toContainEqual(
      expect.objectContaining({ detail: "Stream stopped at 12:34. Trying another source" }),
    );
    // Recovery reads this: the failover path, resuming from the last position.
    expect(harness.result).toMatchObject({ suspectedDeadStream: true, endReason: "error" });
  });

  test("before the first frame the startup watchdog owns failure, not this path", async () => {
    const harness = await runSession((emit) => {
      emit({ type: "mpv-process-started" });
      emit(dead);
    });
    expect(harness.startupAborts).toEqual([]);
    expect(harness.result.suspectedDeadStream).not.toBe(true);
  });

  test("a local file has no other source, so it is never failed over", async () => {
    const harness = await runSession(
      (emit) => {
        emit({ type: "playback-started" });
        emit(dead);
      },
      { localPlaybackSource: LOCAL_SOURCE, stream: { ...STREAM, url: LOCAL_SOURCE.filePath } },
    );
    expect(harness.startupAborts).toEqual([]);
  });

  test("a stale generation's dead stream cannot abort its replacement", async () => {
    const harness = await runSession((emit, store) => {
      emit({ type: "playback-started" });
      store.apply({ kind: "activate", generation: GEN_2, status: "loading" });
      emit(dead);
    });
    expect(harness.startupAborts).toEqual([]);
  });
});

describe("runMpvPlaybackSession generation activation", () => {
  test("activation writes the generation before any player event", async () => {
    const harness = await runSession(() => undefined, { activation: GEN_2 });
    expect(harness.store.writes[0]).toEqual({ status: "loading", generation: GEN_2 });
  });
});

describe("runMpvPlaybackSession degraded-state recovery", () => {
  test("started → buffering → progress ends playing and clears feedback", async () => {
    const harness = await runSession((emit) => {
      emit({ type: "playback-started" });
      emit({ type: "network-buffering", percent: 12 });
      emit({ type: "playback-progress", positionSeconds: 5, durationSeconds: 100 });
    });

    expect(harness.beforeCompletion.snapshot).toEqual({ status: "playing", generation: GEN_1 });
    expect(harness.beforeCompletion.clearFeedbackWrites.at(-1)).toBe(true);
  });

  test("started → stream-stalled → progress recovers", async () => {
    const harness = await runSession((emit) => {
      emit({ type: "playback-started" });
      emit({ type: "stream-stalled", secondsWithoutProgress: 12 });
      emit({ type: "playback-progress", positionSeconds: 8, durationSeconds: 100 });
    });
    expect(harness.beforeCompletion.snapshot.status).toBe("playing");
  });

  test("started → seek-stalled → progress recovers", async () => {
    const harness = await runSession((emit) => {
      emit({ type: "playback-started" });
      emit({ type: "seek-stalled", secondsSeeking: 6 });
      emit({ type: "playback-progress", positionSeconds: 400, durationSeconds: 1000 });
    });
    expect(harness.beforeCompletion.snapshot.status).toBe("playing");
  });

  test("repeated playing progress updates presence without duplicate status writes", async () => {
    const harness = await runSession((emit) => {
      emit({ type: "playback-started" });
      emit({ type: "playback-progress", positionSeconds: 1, durationSeconds: 100 });
      emit({ type: "playback-progress", positionSeconds: 2, durationSeconds: 100 });
      emit({ type: "playback-progress", positionSeconds: 3, durationSeconds: 100 });
    });

    expect(harness.presence.filter((entry) => entry === "progress")).toHaveLength(3);
    // activate(loading) + playing. Progress in `playing` must not write again.
    expect(harness.beforeCompletion.writes.map((write) => write.status)).toEqual([
      "loading",
      "playing",
    ]);
  });
});

describe("runMpvPlaybackSession pause authority", () => {
  test("progress while paused stays paused and does not update presence", async () => {
    const harness = await runSession((emit) => {
      emit({ type: "playback-started" });
      emit({ type: "playback-paused" });
      emit({ type: "playback-progress", positionSeconds: 10, durationSeconds: 100 });
      emit({ type: "playback-progress", positionSeconds: 11, durationSeconds: 100 });
      emit({ type: "playback-started" });
    });

    expect(harness.beforeCompletion.snapshot.status).toBe("paused");
    expect(harness.presence.filter((entry) => entry === "progress")).toHaveLength(0);
  });

  test("resume returns to playing and emits resumed presence with the playing snapshot", async () => {
    const harness = await runSession((emit) => {
      emit({ type: "playback-started" });
      emit({ type: "playback-paused" });
      emit({ type: "playback-resumed" });
    });

    expect(harness.beforeCompletion.snapshot.status).toBe("playing");
    expect(harness.presence).toContain("resumed");
    expect(harness.presenceSnapshots.at(-1)).toEqual({ status: "playing", generation: GEN_1 });
  });
});

describe("runMpvPlaybackSession stale-generation rejection", () => {
  test("old-cycle work after a replacement activation cannot touch status, presence, or tracks", async () => {
    const harness = await runSession((emit, store) => {
      emit({ type: "playback-started" });
      // A replacement cycle activates and takes the session over.
      store.apply({ kind: "activate", generation: GEN_2, status: "loading" });
      // Everything below still carries the retired GEN_1.
      emit({ type: "playback-progress", positionSeconds: 9, durationSeconds: 90 });
      emit({ type: "track-changed", trackType: "sub", id: 0 });
      emit({ type: "playback-paused" });
      emit({ type: "late-subtitles-attached", trackCount: 3 });
    });

    expect(harness.beforeCompletion.snapshot).toEqual({ status: "loading", generation: GEN_2 });
    expect(harness.presence.filter((entry) => entry === "progress")).toHaveLength(0);
    expect(harness.presence).not.toContain("paused");
    expect(harness.presence).not.toContain("subtitles");
    expect(harness.tracks).toEqual([]);
  });

  test("a stale completion cannot overwrite the replacement", async () => {
    const harness = await runSession((emit, store) => {
      emit({ type: "playback-started" });
      store.apply({ kind: "activate", generation: GEN_2, status: "loading" });
    });
    expect(harness.store.snapshot).toEqual({ status: "loading", generation: GEN_2 });
  });

  test("a stale event cannot acknowledge the queue", async () => {
    const harness = await runSession((emit, store) => {
      store.apply({ kind: "activate", generation: GEN_2, status: "loading" });
      emit({ type: "playback-started" });
    });
    expect(harness.confirmedStarts).toBe(0);
  });
});

describe("runMpvPlaybackSession completion", () => {
  test("eof completes as finished after the result is final", async () => {
    const harness = await runSession(() => undefined, { result: FINISHED });
    expect(harness.store.snapshot.status).toBe("finished");
  });

  test("a quit result completes as idle and late progress cannot revive it", async () => {
    const captured: Emit[] = [];
    const harness = await runSession(
      (emit) => {
        captured.push(emit);
        emit({ type: "playback-started" });
      },
      { result: { ...FINISHED, endReason: "quit" } },
    );

    expect(harness.store.snapshot.status).toBe("idle");
    captured[0]?.({ type: "playback-progress", positionSeconds: 40, durationSeconds: 100 });
    expect(harness.store.snapshot.status).toBe("idle");
  });

  test("an error result completes as error rather than finished", async () => {
    const harness = await runSession(() => undefined, {
      result: { ...FINISHED, endReason: "error" },
    });
    expect(harness.store.snapshot.status).toBe("error");
  });

  /** Every hook is a no-op; this test only asserts which player method ran. */
  function noopSessionHooks() {
    return new Proxy(
      {},
      {
        get: (_target, property) =>
          property === "applyPlaybackStatusSignal" ? () => ({ accepted: true }) : () => undefined,
      },
    ) as Parameters<typeof runMpvPlaybackSession>[0]["hooks"];
  }

  test("plays a local file through play(), not the playLocal shortcut", async () => {
    // playLocal() takes a narrow option bag, so routing local files through it
    // silently dropped resume prompting, autoplay-chain mode, near-EOF
    // prefetch, the abort signal, merged timing, correlation and track
    // preferences. Local playback keeps the full PlayerOptions contract.
    const calls: string[] = [];
    const seenOptions: PlayerOptions[] = [];
    const player: PlayerService = {
      capabilities: MANAGED_MPV_CAPABILITIES,
      play: async (_stream, options) => {
        calls.push("remote");
        seenOptions.push(options);
        return FINISHED;
      },
      releasePersistentSession: async () => undefined,
      killActiveMpvProcessesSync: () => undefined,
      beginShutdown: () => undefined,
      isAvailable: async () => true,
      playLocal: async () => {
        calls.push("local");
        return FINISHED;
      },
    };

    const input = {
      stream: { ...STREAM, url: LOCAL_SOURCE.filePath },
      title: TITLE,
      episode: EPISODE,
      player,
      playOptions: {},
      subtitleStatus: "local",
      startAt: 42,
      sessionAborted: false,
      iterationAborted: false,
      shareLinkContext: {
        mode: "series" as const,
        title: TITLE,
        episode: { season: 1, episode: 1 },
      },
      timing: null,
      localPlaybackSource: LOCAL_SOURCE,
      hooks: noopSessionHooks(),
    } as Parameters<typeof runMpvPlaybackSession>[0];

    await runMpvPlaybackSession(input);

    expect(calls).toEqual(["remote"]);
    expect(seenOptions[0]?.startAt).toBe(42);
    expect(seenOptions[0]?.shareLinkContext).toBeDefined();
    expect(
      (seenOptions[0] as PlayerOptions & { localPlaybackSource?: LocalPlaybackSource })
        ?.localPlaybackSource,
    ).toEqual(LOCAL_SOURCE);
  });
});

/** Startup timers the test fires by hand, keyed by their budget. */
function manualTimers() {
  let nextId = 1;
  const live = new Map<number, { ms: number; callback: () => void }>();
  const timers: StartupTimers = {
    set: (callback, ms) => {
      const id = nextId++;
      live.set(id, { ms, callback });
      return id;
    },
    clear: (handle) => {
      live.delete(Number(handle));
    },
  };
  return {
    timers,
    pending: () => [...live.values()].map((timer) => timer.ms).sort((a, b) => a - b),
    /** Run every live timer with this budget, as if that much time had passed. */
    fire: (ms: number) => {
      for (const [id, timer] of live) {
        if (timer.ms !== ms) continue;
        live.delete(id);
        timer.callback();
      }
    },
  };
}

describe("runMpvPlaybackSession startup that receives nothing", () => {
  test("a retry gets only the remaining time and first progress clears both timers", async () => {
    const clock = manualTimers();
    const run = await runSession(
      (emit) => {
        emit({ type: "mpv-process-started" });
        const times = clock.pending();
        expect(times).toHaveLength(2);
        expect(times[1]).toBeLessThanOrEqual(3200);
        emit({ type: "playback-started" });
        expect(clock.pending()).toEqual([]);
      },
      {
        startupTimers: clock.timers,
        startupWindow: { until: performance.now() + 3200, fast: false },
      },
    );
    expect(run.startupAborts).toEqual([]);
  });
  test("a balanced source receiving data gets the remaining window once", async () => {
    const clock = manualTimers();
    const result = await runSession(
      (emit) => {
        emit({ type: "mpv-process-started" });
        expect(clock.pending()).toEqual([8000, 16000]);
        emit({ type: "network-sample", cacheSpeed: 400_000 });
        const timers = clock.pending();
        expect(timers).toHaveLength(1);
        expect(timers[0]).toBeGreaterThan(16_000);
        expect(timers[0]).toBeLessThanOrEqual(24_000);
        emit({ type: "network-sample", cacheSpeed: 400_000 });
        expect(clock.pending()).toEqual(timers);
        clock.fire(16_000);
        emit({ type: "playback-started" });
        expect(clock.pending()).toEqual([]);
      },
      {
        startupTimers: clock.timers,
        startupWindow: { until: performance.now() + 24000, fast: false },
      },
    );
    expect(result.startupAborts).toEqual([]);
  });

  test("no bytes in 15 s ends startup early, before the 45 s budget", async () => {
    const clock = manualTimers();
    const harness = await runSession(
      (emit) => {
        emit({ type: "mpv-process-started" });
        expect(clock.pending()).toEqual([15_000, 45_000]);
        clock.fire(15_000);
      },
      { startupTimers: clock.timers },
    );
    expect(harness.startupAborts).toEqual([{ kind: "no-bytes", timeoutMs: 15_000 }]);
    expect(harness.feedback).toContainEqual(
      expect.objectContaining({ detail: "The server sent nothing. Trying another source" }),
    );
    // The abort also cleared the 45 s timer: one way out, once.
    expect(clock.pending()).toEqual([]);
  });

  test("bytes arriving make it slow, not dead: only the full budget remains", async () => {
    const clock = manualTimers();
    const harness = await runSession(
      (emit) => {
        emit({ type: "mpv-process-started" });
        emit({ type: "network-sample", rawInputRate: 0, cacheSpeed: 0, cacheAheadSeconds: 0 });
        expect(clock.pending()).toEqual([15_000, 45_000]);
        emit({ type: "network-sample", rawInputRate: 120_000, demuxerViaNetwork: true });
        expect(clock.pending()).toEqual([45_000]);
        clock.fire(45_000);
      },
      { startupTimers: clock.timers },
    );
    expect(harness.startupAborts).toEqual([{ kind: "no-progress", timeoutMs: 45_000 }]);
  });

  test("first progress clears both budgets", async () => {
    const clock = manualTimers();
    const harness = await runSession(
      (emit) => {
        emit({ type: "mpv-process-started" });
        emit({ type: "playback-started" });
        expect(clock.pending()).toEqual([]);
      },
      { startupTimers: clock.timers },
    );
    expect(harness.startupAborts).toEqual([]);
  });

  test("players that cannot report bytes, local files and yt-dlp keep the full budget", async () => {
    const cases = [
      { capabilities: { ...MANAGED_MPV_CAPABILITIES, networkEvidence: false } },
      { localPlaybackSource: LOCAL_SOURCE, stream: { ...STREAM, url: LOCAL_SOURCE.filePath } },
      { stream: { ...STREAM, requiresYtdl: true } },
    ];
    for (const options of cases) {
      const clock = manualTimers();
      await runSession(
        (emit) => {
          emit({ type: "mpv-process-started" });
          expect(clock.pending()).toEqual([45_000]);
        },
        { ...options, startupTimers: clock.timers },
      );
    }
  });
});
