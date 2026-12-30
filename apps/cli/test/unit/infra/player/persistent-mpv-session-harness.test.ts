import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { isAbsolute, join } from "node:path";

import type { PlaybackTimingMetadata, StreamInfo } from "@/domain/types";
import type { MpvIpcCommandResult, MpvIpcSession } from "@/infra/player/mpv-ipc";
import { LOCAL_HLS_DEMUXER_LAVF_OPTIONS } from "@/infra/player/mpv-stream-http-headers";
import type { PersistentMpvSessionRuntime } from "@/infra/player/persistent-mpv-runtime";
import { PersistentMpvSession } from "@/infra/player/PersistentMpvSession";
import type { PlayerPlaybackEvent } from "@/infra/player/PlayerService";
import type { KitsuneConfig } from "@/services/persistence/ConfigService";
import { fetchRemoteSubtitle } from "@/services/playback/remote-subtitle-download";

import { testDouble } from "../../../harness/test-double";
import { applyStorageRootEnv } from "../../../helpers/storage-env";
import { waitUntil } from "../../../support/wait-until";

const TEST_SUBTITLE = "WEBVTT\n\n00:01.000 --> 00:02.000\nHello\n";
const ownedSubtitlePath = expect.stringMatching(/^(?:\/|[A-Za-z]:[\\/]).+\.vtt$/);

type CapturedCallbacks = Parameters<PersistentMpvSessionRuntime["openIpcSession"]>[0];

// Starting a session installs the mpv bridge script into the config dir
// (`resolveKunaiMpvBridgeScriptPath`). Without a sandbox that is the
// developer's real ~/.config/kunai/mpv/kunai-bridge.lua, rewritten every run.
let sandbox = "";
let restoreStorageEnv: () => void = () => {};
beforeAll(() => {
  sandbox = mkdtempSync(join(tmpdir(), "kunai-persistent-mpv-harness-"));
  restoreStorageEnv = applyStorageRootEnv(sandbox);
});
afterAll(() => {
  restoreStorageEnv();
  rmSync(sandbox, { recursive: true, force: true });
});

function createStream(overrides: Partial<StreamInfo> = {}): StreamInfo {
  return {
    url: "https://video.example/episode-1.m3u8",
    headers: { referer: "https://video.example" },
    timestamp: Date.now(),
    ...overrides,
  };
}

function createFakeProcess() {
  let resolveExit!: (code: number) => void;
  const handle = {
    exited: new Promise<number>((resolve) => {
      resolveExit = resolve;
    }),
    killed: false,
    exitCode: null as number | null,
    kill() {
      this.killed = true;
      this.exitCode = 0;
      resolveExit(0);
    },
  };
  return { handle, endProcess: (code = 0) => resolveExit(code) };
}

function createHarness(
  harnessOptions: {
    readonly initialError?: Promise<string>;
    readonly beforeSend?: (command: readonly unknown[]) => Promise<void> | void;
    readonly downloadSubtitle?: PersistentMpvSessionRuntime["downloadSubtitle"];
    /** The one command mpv says no to (string or predicate). */
    readonly refuse?: string | ((command: readonly unknown[]) => boolean);
  } = {},
) {
  let callbacks!: CapturedCallbacks;
  let resolveExit!: (code: number) => void;
  const commands: unknown[][] = [];
  const argv: string[] = [];
  let spawnCount = 0;
  const proc = {
    exited: new Promise<number>((resolve) => {
      resolveExit = resolve;
    }),
    killed: false,
    exitCode: null as number | null,
    kill() {
      this.killed = true;
      this.exitCode = 0;
      resolveExit(0);
    },
  };
  const ipc: MpvIpcSession = {
    async send(command) {
      commands.push([...command]);
      await harnessOptions.beforeSend?.(command);
      if (
        typeof harnessOptions.refuse === "function"
          ? harnessOptions.refuse(command)
          : command[0] === harnessOptions.refuse
      )
        return { ok: false, command, requestId: commands.length, error: "refused" };
      return {
        ok: true,
        command,
        requestId: commands.length,
        response:
          command[0] === "get_property" && command[1] === "user-data/kunai-open-error"
            ? { data: await harnessOptions.initialError }
            : {},
      } satisfies MpvIpcCommandResult;
    },
    sendUnchecked(command) {
      commands.push([...command]);
    },
    async close() {},
  };
  const runtime: PersistentMpvSessionRuntime = {
    which: () => "/usr/bin/mpv",
    spawn: (command) => {
      spawnCount += 1;
      argv.push(...command);
      return proc;
    },
    downloadSubtitle:
      harnessOptions.downloadSubtitle ??
      (async () => ({ bytes: new TextEncoder().encode(TEST_SUBTITLE), extension: "vtt" })),
    waitForIpcEndpoint: async () => true,
    async openIpcSession(options) {
      callbacks = options;
      // Every connection is its own link, as it is with mpv.
      return { ...ipc };
    },
  };
  return {
    runtime,
    argv,
    commands,
    spawnCount: () => spawnCount,
    callbacks: () => callbacks,
    endProcess(code = 0) {
      proc.exitCode = code;
      resolveExit(code);
    },
  };
}

/** The session must never hold more than one pending `loadfile` owner. */
function pendingLoadOwners(session: PersistentMpvSession): number {
  const pending = (session as unknown as { pendingFileLoad: unknown }).pendingFileLoad;
  return pending ? 1 : 0;
}

async function flushAsyncWork(): Promise<void> {
  await nextTurn();
  await nextTurn();
}

/** Some conditions wait on a real file, so this has a deadline, not a number of turns. */
async function waitFor(predicate: () => boolean): Promise<void> {
  await waitUntil(predicate, { label: "fake mpv lifecycle condition" });
}

/**
 * Bootstrap teardown does real filesystem work, so poll rather than sleep.
 *
 * The budget was 200ms, which is a bet on disk speed: the same work on a loaded
 * Windows agent takes longer, and the failure surfaced as this generic message
 * rather than as whatever was actually still pending.
 */
async function waitForSettled(predicate: () => boolean): Promise<void> {
  await waitUntil(predicate, { label: "mpv bootstrap teardown" });
}

describe("PersistentMpvSession single pending load owner", () => {
  async function createLoadedSession(initialError?: Promise<string>) {
    const harness = createHarness({ initialError });
    const session = await PersistentMpvSession.create({
      stream: createStream(),
      options: { displayTitle: "Episode 1", primarySubtitle: null },
      // SAFETY: deliberately partial test stub — the test only exercises the members it defines.
      kitsuneConfig: { mpvInProcessStreamReconnect: false } as never,
      onControlReady: () => {},
      runtime: harness.runtime,
    });
    return { harness, session };
  }

  test("a refused initial IPC loadfile fails the first cycle and keeps the URL off argv", async () => {
    const harness = createHarness({ refuse: "loadfile" });
    const session = await PersistentMpvSession.create({
      stream: createStream(),
      options: { displayTitle: "Episode 1", primarySubtitle: null },
      // SAFETY: deliberately partial test stub — the test only exercises the members it defines.
      kitsuneConfig: { mpvInProcessStreamReconnect: false } as never,
      onControlReady: () => {},
      runtime: harness.runtime,
    });
    try {
      await flushAsyncWork();
      expect(harness.argv.some((arg) => arg.includes("episode-1.m3u8"))).toBe(false);
      expect(pendingLoadOwners(session)).toBe(0);
      expect(await session.waitForCurrentPlayback()).toMatchObject({ endReason: "error" });
      expect(harness.commands.some(([name]) => name === "loadfile")).toBe(true);
    } finally {
      harness.endProcess();
      await session.close();
    }
  });

  test("a late bridge reply cannot end a file that already loaded", async () => {
    const reply = Promise.withResolvers<string>();
    const { harness, session } = await createLoadedSession(reply.promise);
    try {
      const playback = session.waitForCurrentPlayback();
      harness.callbacks().onFileLoaded?.({ observedAt: 1 });
      reply.resolve("loading failed");
      await flushAsyncWork();
      harness.callbacks().onEndFile({ reason: "quit", observedAt: 2 });
      expect(await playback).toMatchObject({ endReason: "quit" });
    } finally {
      harness.endProcess();
      await session.close();
    }
  });

  test("the initial argv-loaded file has a pending owner that the first file-loaded consumes", async () => {
    const { harness } = await createLoadedSession();

    harness.callbacks().onFileLoaded?.({ observedAt: 1 });
    await flushAsyncWork();

    // Consuming the owner clears the loading overlay and drains ready work.
    expect(harness.commands).toContainEqual(["set_property", "user-data/kunai-loading", ""]);
    expect(harness.commands).toContainEqual(["set_property", "pause", false]);
  });

  test("an unowned file-loaded is ignored entirely", async () => {
    const { harness } = await createLoadedSession();

    harness.callbacks().onFileLoaded?.({ observedAt: 1 });
    await flushAsyncWork();
    const afterFirst = harness.commands.length;

    // The single owner was consumed; nothing owns this second event.
    harness.callbacks().onFileLoaded?.({ observedAt: 2 });
    await flushAsyncWork();

    expect(harness.commands.length).toBe(afterFirst);
  });

  test("two pending load owners never coexist across a replacement", async () => {
    const { harness, session } = await createLoadedSession();
    harness.callbacks().onFileLoaded?.({ observedAt: 1 });
    await flushAsyncWork();

    harness.callbacks().onEndFile?.({ reason: "eof", observedAt: 2 });
    await flushAsyncWork();

    void session.play(createStream({ url: "https://video.example/episode-2.m3u8" }), {
      displayTitle: "Episode 2",
      primarySubtitle: null,
    });
    await flushAsyncWork();

    const owners = pendingLoadOwners(session);
    expect(owners).toBeLessThanOrEqual(1);
  });
});

describe("PersistentMpvSession deferred bootstrap resources", () => {
  test("an endpoint wait that resolves after the process died does not open an IPC session", async () => {
    let releaseEndpointWait!: (ready: boolean) => void;
    let waitStarted!: () => void;
    const waitReached = new Promise<void>((resolve) => {
      waitStarted = resolve;
    });
    let ipcOpens = 0;
    let terminated = false;
    const proc = createFakeProcess();
    const runtime: PersistentMpvSessionRuntime = {
      which: () => "/usr/bin/mpv",
      spawn: () => proc.handle,
      waitForIpcEndpoint: () =>
        new Promise<boolean>((resolve) => {
          releaseEndpointWait = resolve;
          waitStarted();
        }),
      async openIpcSession() {
        ipcOpens += 1;
        throw new Error("must not open IPC for a dead process");
      },
    };

    const creating = PersistentMpvSession.create({
      stream: createStream(),
      options: {
        displayTitle: "Episode 1",
        primarySubtitle: null,
        onPlaybackEvent: (event) => {
          if (event.type === "player-closed") terminated = true;
        },
      },
      // SAFETY: deliberately partial test stub — the test only exercises the members it defines.
      kitsuneConfig: { mpvInProcessStreamReconnect: false } as never,
      onControlReady: () => {},
      runtime,
    });

    await waitReached;
    // mpv dies while the endpoint wait is still outstanding.
    proc.endProcess(1);
    await waitForSettled(() => terminated);

    releaseEndpointWait(true);
    const session = await creating;
    await flushAsyncWork();

    expect(ipcOpens).toBe(0);
    expect(session.isAlive()).toBe(false);
  });

  test("an IPC session that opens after the process died is closed exactly once and never installed", async () => {
    let releaseIpcOpen!: (session: MpvIpcSession) => void;
    let openStarted!: () => void;
    const openReached = new Promise<void>((resolve) => {
      openStarted = resolve;
    });
    let closes = 0;
    let sends = 0;
    const publicEvents: string[] = [];
    const controls: unknown[] = [];
    const proc = createFakeProcess();
    const staleIpc: MpvIpcSession = {
      async send(command) {
        sends += 1;
        return { ok: true, command, requestId: 1, response: {} } satisfies MpvIpcCommandResult;
      },
      sendUnchecked() {
        sends += 1;
      },
      async close() {
        closes += 1;
      },
    };
    const runtime: PersistentMpvSessionRuntime = {
      which: () => "/usr/bin/mpv",
      spawn: () => proc.handle,
      waitForIpcEndpoint: async () => true,
      openIpcSession: () =>
        new Promise<MpvIpcSession>((resolve) => {
          releaseIpcOpen = resolve;
          openStarted();
        }),
    };

    const creating = PersistentMpvSession.create({
      stream: createStream(),
      options: {
        displayTitle: "Episode 1",
        primarySubtitle: null,
        onPlaybackEvent: (event) => publicEvents.push(event.type),
      },
      // SAFETY: deliberately partial test stub — the test only exercises the members it defines.
      kitsuneConfig: { mpvInProcessStreamReconnect: false } as never,
      onControlReady: (control) => controls.push(control),
      runtime,
    });

    await openReached;
    proc.endProcess(1);
    // Wait for termination to actually complete rather than guessing at ticks.
    await waitForSettled(() => publicEvents.includes("player-closed"));

    publicEvents.length = 0;
    controls.length = 0;
    releaseIpcOpen(staleIpc);
    const session = await creating;
    await waitForSettled(() => closes > 0);

    expect(closes).toBe(1);
    expect(sends).toBe(0);
    expect(publicEvents).toEqual([]);
    expect(controls).toEqual([]);
    expect(session.isAlive()).toBe(false);
  });
});

describe("PersistentMpvSession fake IPC lifecycle harness", () => {
  test("watchdog replacement stop preserves the new load and restores playback", async () => {
    const loadRequested = Promise.withResolvers<void>();
    const completed = Promise.withResolvers<void>();
    let loadfileCount = 0;
    const harness = createHarness({
      beforeSend(command) {
        if (command[0] === "loadfile") {
          loadfileCount += 1;
          if (loadfileCount >= 2) loadRequested.resolve();
        }
      },
    });
    let emitWatchdog!: (event: PlayerPlaybackEvent) => void;
    harness.runtime.createPlaybackWatchdog = (emit) => {
      emitWatchdog = emit;
      return { observe() {}, stop() {}, reset() {} };
    };
    const session = await PersistentMpvSession.create({
      stream: createStream(),
      options: {
        displayTitle: "Episode 1",
        primarySubtitle: "https://subs.example/episode.vtt",
        onPlaybackEvent(event) {
          if (event.type === "mpv-in-process-reconnect" && event.phase === "complete")
            completed.resolve();
        },
      },
      // SAFETY: this fixture only supplies the reconnect and script options it exercises.
      kitsuneConfig: {
        mpvInProcessStreamReconnect: true,
        mpvInProcessStreamReconnectMaxAttempts: 1,
        mpvKunaiScriptOpts: "",
      } as never,
      onControlReady() {},
      runtime: harness.runtime,
    });
    try {
      harness.callbacks().onFileLoaded?.({ observedAt: 1 });
      harness.callbacks().onPropertyUpdate({ name: "duration", value: 600, observedAt: 2 });
      harness.callbacks().onPropertyUpdate({ name: "time-pos", value: 100, observedAt: 3 });
      emitWatchdog({
        type: "stream-stalled",
        stallKind: "network-read-dead",
        secondsWithoutProgress: 8,
      });
      await loadRequested.promise;
      expect(pendingLoadOwners(session)).toBe(1);
      // Real mpv ends the OLD file with stop before loading its replacement.
      harness.callbacks().onEndFile({ reason: "stop", observedAt: 4 });
      expect(pendingLoadOwners(session)).toBe(1);
      harness.callbacks().onFileLoaded?.({ observedAt: 5 });
      await completed.promise;
      // The reload carries the position: no second seek, and a paused viewer stays paused.
      const reload = harness.commands.findLastIndex((command) => command[0] === "loadfile");
      expect(harness.commands[reload]?.at(-1)).toMatchObject({ start: "100" });
      const afterReload = harness.commands.slice(reload).map((command) => command.slice(0, 2));
      expect(afterReload.some(([name]) => name === "seek")).toBe(false);
      expect(afterReload).not.toContainEqual(["set_property", "pause"]);
      expect(harness.commands).toContainEqual(["sub-add", ownedSubtitlePath, "select", "", ""]);
      const playback = session.waitForCurrentPlayback();
      harness.callbacks().onEndFile({ reason: "quit", observedAt: 6 });
      expect(await playback).toMatchObject({ endReason: "quit" });
    } finally {
      harness.endProcess();
      await session.close();
    }
  });

  for (const reason of ["error", "quit"] as const) {
    test(`watchdog reconnect still ends on a real ${reason} before file-loaded`, async () => {
      const loadRequested = Promise.withResolvers<void>();
      const harness = createHarness({
        beforeSend(command) {
          if (command[0] === "loadfile") loadRequested.resolve();
        },
      });
      let emitWatchdog!: (event: PlayerPlaybackEvent) => void;
      harness.runtime.createPlaybackWatchdog = (emit) => {
        emitWatchdog = emit;
        return { observe() {}, stop() {}, reset() {} };
      };
      const session = await PersistentMpvSession.create({
        stream: createStream(),
        options: { displayTitle: "Episode 1", primarySubtitle: null },
        // SAFETY: partial config pins just the reconnect policy used by this fixture.
        kitsuneConfig: {
          mpvInProcessStreamReconnect: true,
          mpvInProcessStreamReconnectMaxAttempts: 1,
          mpvKunaiScriptOpts: "",
        } as never,
        onControlReady() {},
        runtime: harness.runtime,
      });
      try {
        harness.callbacks().onFileLoaded?.({ observedAt: 1 });
        const playback = session.waitForCurrentPlayback();
        emitWatchdog({
          type: "stream-stalled",
          stallKind: "network-read-dead",
          secondsWithoutProgress: 8,
        });
        await loadRequested.promise;
        harness.callbacks().onEndFile({ reason, observedAt: 2 });
        expect(await playback).toMatchObject({ endReason: reason });
        expect(pendingLoadOwners(session)).toBe(0);
      } finally {
        harness.endProcess();
        await session.close();
      }
    });
  }

  describe("mid-stream failover escalation", () => {
    const stall = (duringStartup: boolean): PlayerPlaybackEvent => ({
      type: "stream-stalled",
      stallKind: "network-read-dead",
      secondsWithoutProgress: 8,
      duringStartup,
    });

    async function startSession(
      maxAttempts: number,
      harnessOptions: Parameters<typeof createHarness>[0] = {},
    ) {
      const events: PlayerPlaybackEvent[] = [];
      const harness = createHarness(harnessOptions);
      const waits: { readonly ms: number; readonly end: () => void }[] = [];
      harness.runtime.sleep = (ms) =>
        new Promise((resolve) => {
          waits.push({ ms, end: resolve });
        });
      let emitWatchdog!: (event: PlayerPlaybackEvent) => void;
      harness.runtime.createPlaybackWatchdog = (emit) => {
        emitWatchdog = emit;
        return { observe() {}, stop() {}, reset() {} };
      };
      const session = await PersistentMpvSession.create({
        stream: createStream(),
        options: {
          displayTitle: "Episode 1",
          primarySubtitle: null,
          onPlaybackEvent: (event) => {
            events.push(event);
          },
        },
        // SAFETY: this fixture only supplies the reconnect and script options it exercises.
        kitsuneConfig: {
          mpvInProcessStreamReconnect: maxAttempts > 0,
          mpvInProcessStreamReconnectMaxAttempts: maxAttempts,
          mpvKunaiScriptOpts: "",
        } as never,
        onControlReady() {},
        runtime: harness.runtime,
      });
      harness.callbacks().onFileLoaded?.({ observedAt: 1 });
      harness.callbacks().onPropertyUpdate({ name: "duration", value: 600, observedAt: 2 });
      harness.callbacks().onPropertyUpdate({ name: "time-pos", value: 100, observedAt: 3 });
      const loads = () => harness.commands.filter((command) => command[0] === "loadfile").length;
      const escalations = () => events.filter((event) => event.type === "stream-unrecoverable");
      return {
        harness,
        session,
        emit: (event: PlayerPlaybackEvent) => emitWatchdog(event),
        loads,
        escalations,
        /** Lets the wait of this length pass. */
        endWait: async (ms: number) => {
          await waitFor(() => waits.some((wait) => wait.ms === ms));
          for (const wait of waits) if (wait.ms === ms) wait.end();
          await flushAsyncWork();
        },
      };
    }

    test("a reload mpv accepted but never opened ends in source failover, once", async () => {
      const run = await startSession(1);
      try {
        run.emit(stall(false));
        await run.endWait(30_000);
        expect(run.escalations()).toHaveLength(1);
        expect(pendingLoadOwners(run.session)).toBe(0);
      } finally {
        run.harness.endProcess();
        await run.session.close();
      }
    });

    test("a reload that did open is left alone by its deadline", async () => {
      const run = await startSession(1);
      try {
        run.emit(stall(false));
        await flushAsyncWork();
        run.harness.callbacks().onFileLoaded?.({ observedAt: 5 });
        await run.endWait(30_000);
        expect(run.escalations()).toEqual([]);
      } finally {
        run.harness.endProcess();
        await run.session.close();
      }
    });

    test("a reload mpv refuses goes to source failover instead of a frozen picture", async () => {
      let loadfileCalls = 0;
      const run = await startSession(2, {
        refuse: (command) => command[0] === "loadfile" && ++loadfileCalls > 1,
      });
      try {
        run.emit(stall(false));
        await waitFor(() => run.escalations().length > 0);
        expect(run.escalations()).toHaveLength(1);
      } finally {
        run.harness.endProcess();
        await run.session.close();
      }
    });

    test("a dropped control link is opened again, and playback goes on", async () => {
      const run = await startSession(0);
      try {
        run.harness.callbacks().onClose?.("dropped");
        expect(run.session.isReusable()).toBe(false);
        await run.endWait(1_000);
        expect(run.session.isReusable()).toBe(true);
        expect(run.escalations()).toEqual([]);
      } finally {
        run.harness.endProcess();
        await run.session.close();
      }
    });

    test("a control link that stays gone hands the stream on; an mpv that quit does not", async () => {
      for (const quits of [false, true]) {
        const run = await startSession(0);
        try {
          run.harness.runtime.openIpcSession = () => Promise.reject(new Error("no answer"));
          run.harness.callbacks().onClose?.("dropped");
          if (quits) run.harness.endProcess();
          await run.endWait(1_000);
          expect(run.escalations()).toHaveLength(quits ? 0 : 1);
        } finally {
          run.harness.endProcess();
          await run.session.close();
        }
      }
    });

    test("with the in-place reload off, a post-start stall goes straight to source failover", async () => {
      const run = await startSession(0);
      try {
        const before = run.loads();
        run.emit(stall(false));
        await Promise.resolve();
        expect(run.escalations()).toEqual([
          {
            type: "stream-unrecoverable",
            stallKind: "network-read-dead",
            secondsWithoutProgress: 8,
          },
        ]);
        expect(run.loads()).toBe(before);
      } finally {
        run.harness.endProcess();
        await run.session.close();
      }
    });

    test("the session forwards a startup-flagged stall too; the app decides whether playback had started", async () => {
      const run = await startSession(0);
      try {
        run.emit(stall(true));
        await Promise.resolve();
        // After a reload the watchdog restarts, so a mid-episode stall can carry
        // duringStartup; the app layer gates on its own confirmed start instead.
        expect(run.escalations()).toHaveLength(1);
      } finally {
        run.harness.endProcess();
        await run.session.close();
      }
    });

    test("the first post-start stall reloads in place; a stall after the spent reload escalates", async () => {
      const run = await startSession(1);
      try {
        const before = run.loads();
        run.emit(stall(false));
        await flushAsyncWork();
        expect(run.loads()).toBe(before + 1);
        expect(run.escalations()).toEqual([]);
        run.harness.callbacks().onEndFile({ reason: "stop", observedAt: 4 });
        run.harness.callbacks().onFileLoaded?.({ observedAt: 5 });
        await flushAsyncWork();
        run.emit(stall(false));
        await Promise.resolve();
        expect(run.escalations()).toHaveLength(1);
      } finally {
        run.harness.endProcess();
        await run.session.close();
      }
    });
  });

  test("updates autoskip policy during an active intro without leaving a stale automatic skip", async () => {
    const harness = createHarness();
    const partialTiming = {
      intro: [{ startMs: 10_000, endMs: 20_000 }],
    } as unknown as PlaybackTimingMetadata;
    const session = await PersistentMpvSession.create({
      stream: createStream(),
      options: {
        displayTitle: "Episode 1",
        primarySubtitle: null,
        autoSkipEnabled: true,
        timing: partialTiming,
      },
      kitsuneConfig: {
        mpvInProcessStreamReconnect: false,
        mpvInProcessStreamReconnectMaxAttempts: 0,
        // Long enough that a slow machine cannot end the prompt before the checks below.
        mpvKunaiScriptOpts: { prompt_seconds: "60" },
      } as never,
      onControlReady: () => {},
      runtime: harness.runtime,
    });

    harness.callbacks().onFileLoaded?.({ observedAt: 1 });
    harness.callbacks().onPropertyUpdate({ name: "time-pos", value: 12, observedAt: 2 });
    await flushAsyncWork();
    expect(harness.commands).toContainEqual(["set_property", "user-data/kunai-skip-auto", "1"]);

    harness.commands.length = 0;
    session.getControl().updateAutoSkipEnabled?.(false);
    await flushAsyncWork();
    expect(harness.commands).toContainEqual(["set_property", "user-data/kunai-skip-auto", "0"]);
    expect(harness.commands.some((command) => command[0] === "seek")).toBe(false);

    harness.commands.length = 0;
    session.getControl().updateAutoSkipEnabled?.(true);
    await flushAsyncWork();
    expect(harness.commands).toContainEqual(["set_property", "user-data/kunai-skip-auto", "1"]);

    await session.close();
  });

  test("drives first-play readiness, progress, end-file result, and cleanup through fake mpv IPC", async () => {
    const harness = createHarness();
    const events: string[] = [];
    const session = await PersistentMpvSession.create({
      stream: createStream(),
      options: {
        displayTitle: "Episode 1",
        primarySubtitle: null,
        onPlaybackEvent: (event) => events.push(event.type),
      },
      kitsuneConfig: {
        mpvInProcessStreamReconnect: false,
        mpvInProcessStreamReconnectMaxAttempts: 0,
        mpvKunaiScriptOpts: "",
      } as never,
      onControlReady: () => {},
      runtime: harness.runtime,
    });

    harness.callbacks().onFileLoaded?.({ observedAt: 1 });
    harness.callbacks().onPropertyUpdate({ name: "duration", value: 600, observedAt: 2 });
    harness.callbacks().onPropertyUpdate({ name: "time-pos", value: 120, observedAt: 3 });
    // With no track list yet, start waits for mpv's answer to a direct read,
    // which real mpv sends within milliseconds — before the file could end.
    await flushAsyncWork();
    const playbackResult = session.waitForCurrentPlayback();
    harness.callbacks().onEndFile({ reason: "eof", observedAt: 4 });
    const result = await playbackResult;

    expect(events).toContain("player-ready");
    expect(events).toContain("playback-started");
    expect(result.endReason).toBe("eof");
    expect(result.watchedSeconds).toBe(600);
    expect(result.duration).toBe(600);
  });

  test("ignores playback property flood before episode-transition ready work but keeps subtitle cleanup cache", async () => {
    const harness = createHarness();
    const session = await PersistentMpvSession.create({
      stream: createStream(),
      options: { displayTitle: "Episode 1", primarySubtitle: null },
      kitsuneConfig: {
        mpvInProcessStreamReconnect: false,
        mpvInProcessStreamReconnectMaxAttempts: 0,
        mpvKunaiScriptOpts: "",
      } as never,
      onControlReady: () => {},
      runtime: harness.runtime,
    });
    harness.callbacks().onFileLoaded?.({ observedAt: 1 });
    const firstPlayback = session.waitForCurrentPlayback();
    harness.callbacks().onEndFile({ reason: "eof", observedAt: 2 });
    await firstPlayback;

    const subtitleAttached = Promise.withResolvers<void>();
    const nextPlayback = session.play(
      createStream({ url: "https://video.example/episode-2.m3u8" }),
      {
        displayTitle: "Episode 2",
        primarySubtitle: "https://subs.example/episode-2.vtt",
        onPlaybackEvent(event) {
          if (event.type === "subtitle-attached") subtitleAttached.resolve();
        },
      },
    );
    await waitFor(() =>
      harness.commands.some(
        (command) =>
          command[0] === "loadfile" && command[1] === "https://video.example/episode-2.m3u8",
      ),
    );
    harness.callbacks().onPropertyUpdate({
      name: "track-list",
      value: [{ id: 9, type: "sub", external: true }],
      observedAt: 3,
    });
    harness.callbacks().onPropertyUpdate({ name: "time-pos", value: 444, observedAt: 4 });
    await flushAsyncWork();
    harness.callbacks().onFileLoaded?.({ observedAt: 5 });
    await subtitleAttached.promise;
    harness.callbacks().onPropertyUpdate({ name: "duration", value: 800, observedAt: 6 });
    harness.callbacks().onPropertyUpdate({ name: "time-pos", value: 20, observedAt: 7 });
    harness.callbacks().onEndFile({ reason: "eof", observedAt: 8 });
    const result = await nextPlayback;

    expect(harness.commands).toContainEqual(["sub-remove", 9]);
    expect(harness.commands).toContainEqual(["sub-add", ownedSubtitlePath, "select", "", ""]);
    expect(result.watchedSeconds).toBe(20);
  });

  test("applies per-episode HTTP headers on autoplay-chain loadfile", async () => {
    const harness = createHarness();
    const session = await PersistentMpvSession.create({
      stream: createStream({
        headers: {
          referer: "https://www.cineplay.to/tv/99/1/1",
          origin: "https://www.cineplay.to",
          "user-agent": "kunai-test",
        },
      }),
      options: { displayTitle: "Episode 1", primarySubtitle: null },
      kitsuneConfig: {
        mpvInProcessStreamReconnect: false,
        mpvInProcessStreamReconnectMaxAttempts: 0,
        mpvKunaiScriptOpts: "",
      } as never,
      onControlReady: () => {},
      runtime: harness.runtime,
    });
    harness.callbacks().onFileLoaded?.({ observedAt: 1 });
    const firstPlayback = session.waitForCurrentPlayback();
    harness.callbacks().onEndFile({ reason: "eof", observedAt: 2 });
    await firstPlayback;

    const nextHeaders = {
      referer: "https://www.cineplay.to/tv/99/1/2",
      origin: "https://www.cineplay.to",
      "user-agent": "kunai-test",
    };
    const nextPlayback = session.play(
      createStream({
        url: "https://video.example/episode-2.m3u8",
        headers: nextHeaders,
      }),
      { displayTitle: "Episode 2", primarySubtitle: null },
    );
    await waitFor(() =>
      harness.commands.some(
        (command) =>
          command[0] === "loadfile" && command[1] === "https://video.example/episode-2.m3u8",
      ),
    );
    harness.callbacks().onFileLoaded?.({ observedAt: 3 });
    harness.callbacks().onPropertyUpdate({ name: "duration", value: 600, observedAt: 4 });
    harness.callbacks().onPropertyUpdate({ name: "time-pos", value: 12, observedAt: 5 });
    harness.callbacks().onEndFile({ reason: "eof", observedAt: 6 });
    await nextPlayback;

    expect(harness.commands).toContainEqual([
      "loadfile",
      "https://video.example/episode-2.m3u8",
      "replace",
      -1,
      {
        start: "none",
        referrer: nextHeaders.referer,
        "user-agent": nextHeaders["user-agent"],
        "http-header-fields": "Origin: https://www.cineplay.to",
        ytdl: "no",
        "demuxer-lavf-o-clr": "",
      },
    ]);
  });

  test("curl backend reaches spawn argv and autoplay loadfile without lavf reconnect hints", async () => {
    const harness = createHarness();
    const session = await PersistentMpvSession.create({
      stream: createStream(),
      options: { displayTitle: "Episode 1", primarySubtitle: null },
      mpv: { networkBackend: "curl", startupPriority: "fast" },
      // SAFETY: deliberately partial config stub — this test only exercises mpv option plumbing.
      kitsuneConfig: {
        mpvInProcessStreamReconnect: false,
        mpvInProcessStreamReconnectMaxAttempts: 0,
        mpvKunaiScriptOpts: "",
      } as never,
      onControlReady: () => {},
      runtime: harness.runtime,
    });
    try {
      expect(harness.argv).not.toContain("--curl-enabled=yes");
      expect(harness.argv.some((arg) => arg.includes("reconnect="))).toBe(false);

      harness.callbacks().onFileLoaded?.({ observedAt: 1 });
      const firstPlayback = session.waitForCurrentPlayback();
      harness.callbacks().onEndFile({ reason: "eof", observedAt: 2 });
      await firstPlayback;

      const nextPlayback = session.play(
        createStream({ url: "https://video.example/episode-2.m3u8" }),
        { displayTitle: "Episode 2", primarySubtitle: null },
      );
      await waitFor(() =>
        harness.commands.some(
          (command) =>
            command[0] === "loadfile" && command[1] === "https://video.example/episode-2.m3u8",
        ),
      );
      const load = harness.commands.find((command) => command[0] === "loadfile");
      expect(load?.[4]).toMatchObject({ "demuxer-lavf-o-clr": "" });
      expect(load?.[4]).not.toHaveProperty("curl-max-retries");
      expect(JSON.stringify(load?.[4])).not.toContain("reconnect=");

      harness.callbacks().onFileLoaded?.({ observedAt: 3 });
      harness.callbacks().onEndFile({ reason: "eof", observedAt: 4 });
      await nextPlayback;
    } finally {
      harness.endProcess();
      await session.close();
    }
  });

  test("swaps origin across provider profiles on autoplay-chain loadfile", async () => {
    const harness = createHarness();
    const session = await PersistentMpvSession.create({
      stream: createStream({
        url: "https://video.example/episode-1.m3u8",
        headers: {
          referer: "https://www.cineplay.to/tv/99/1/1",
          origin: "https://www.cineplay.to",
          "user-agent": "kunai-test",
        },
      }),
      options: { displayTitle: "Episode 1", primarySubtitle: null },
      kitsuneConfig: {
        mpvInProcessStreamReconnect: false,
        mpvInProcessStreamReconnectMaxAttempts: 0,
        mpvKunaiScriptOpts: "",
      } as never,
      onControlReady: () => {},
      runtime: harness.runtime,
    });
    harness.callbacks().onFileLoaded?.({ observedAt: 1 });
    const firstPlayback = session.waitForCurrentPlayback();
    harness.callbacks().onEndFile({ reason: "eof", observedAt: 2 });
    await firstPlayback;

    const providerHeaders = {
      referer: "https://player.videasy.to/",
      origin: "https://player.videasy.to",
      "user-agent": "kunai-test",
    };
    const nextPlayback = session.play(
      createStream({
        url: "https://video.example/episode-2.m3u8",
        headers: providerHeaders,
      }),
      { displayTitle: "Episode 2", primarySubtitle: null },
    );
    await waitFor(() =>
      harness.commands.some(
        (command) =>
          command[0] === "loadfile" && command[1] === "https://video.example/episode-2.m3u8",
      ),
    );
    harness.callbacks().onFileLoaded?.({ observedAt: 3 });
    harness.callbacks().onPropertyUpdate({ name: "duration", value: 600, observedAt: 4 });
    harness.callbacks().onPropertyUpdate({ name: "time-pos", value: 8, observedAt: 5 });
    harness.callbacks().onEndFile({ reason: "eof", observedAt: 6 });
    await nextPlayback;

    expect(harness.commands).toContainEqual([
      "loadfile",
      "https://video.example/episode-2.m3u8",
      "replace",
      -1,
      {
        start: "none",
        referrer: providerHeaders.referer,
        "user-agent": providerHeaders["user-agent"],
        "http-header-fields": "Origin: https://player.videasy.to",
        ytdl: "no",
        "demuxer-lavf-o-clr": "",
      },
    ]);
    expect(session.isReusable()).toBe(true);
  });

  test("loads materialized local HLS after a remote manifest in the same session", async () => {
    const harness = createHarness();
    const session = await PersistentMpvSession.create({
      stream: createStream({ url: "https://video.example/episode-1.m3u8" }),
      options: { displayTitle: "Episode 1", primarySubtitle: null },
      kitsuneConfig: {
        mpvInProcessStreamReconnect: false,
        mpvInProcessStreamReconnectMaxAttempts: 0,
        mpvKunaiScriptOpts: "",
      } as never,
      onControlReady: () => {},
      runtime: harness.runtime,
    });
    harness.callbacks().onFileLoaded?.({ observedAt: 1 });
    const firstPlayback = session.waitForCurrentPlayback();
    harness.callbacks().onEndFile({ reason: "eof", observedAt: 2 });
    await firstPlayback;

    const localPlaylist = "/tmp/kunai-hls/episode-2/playlist.m3u8";
    const nextPlayback = session.play(
      createStream({
        url: localPlaylist,
        headers: {
          referer: "https://cdn.example/page",
          origin: "https://cdn.example",
          "user-agent": "kunai-test",
        },
      }),
      { displayTitle: "Episode 2", primarySubtitle: null, urlKind: "local" },
    );
    await waitFor(() =>
      harness.commands.some((command) => command[0] === "loadfile" && command[1] === localPlaylist),
    );
    harness.callbacks().onFileLoaded?.({ observedAt: 3 });
    harness.callbacks().onPropertyUpdate({ name: "duration", value: 500, observedAt: 4 });
    harness.callbacks().onPropertyUpdate({ name: "time-pos", value: 4, observedAt: 5 });
    harness.callbacks().onEndFile({ reason: "eof", observedAt: 6 });
    await nextPlayback;

    expect(harness.commands).toContainEqual([
      "loadfile",
      localPlaylist,
      "replace",
      -1,
      {
        start: "none",
        referrer: "https://cdn.example/page",
        "user-agent": "kunai-test",
        "http-header-fields": "Origin: https://cdn.example",
        "demuxer-lavf-o": LOCAL_HLS_DEMUXER_LAVF_OPTIONS,
      },
    ]);
  });

  test("does not classify subtitle command timeouts as player stalls", async () => {
    const harness = createHarness();
    const events: unknown[] = [];
    await PersistentMpvSession.create({
      stream: createStream(),
      options: {
        displayTitle: "Episode 1",
        primarySubtitle: null,
        onPlaybackEvent: (event) => events.push(event),
      },
      kitsuneConfig: {
        mpvInProcessStreamReconnect: false,
        mpvInProcessStreamReconnectMaxAttempts: 0,
        mpvKunaiScriptOpts: "",
      } as never,
      onControlReady: () => {},
      runtime: harness.runtime,
    });

    harness.callbacks().onCommandResult?.({
      ok: false,
      command: ["sub-add", "https://subs.example/main.vtt"],
      requestId: 99,
      error: "timeout",
    });

    expect(events).toContainEqual({
      type: "ipc-command-failed",
      command: "sub-add",
      error: "timeout",
    });
    expect(events).not.toContainEqual({
      type: "ipc-stalled",
      command: "sub-add",
      error: "timeout",
    });
  });

  test("resume prompt waits for mpv choice and seeks only after the user chooses resume", async () => {
    const harness = createHarness();
    const session = await PersistentMpvSession.create({
      stream: createStream(),
      options: { displayTitle: "Episode 1", primarySubtitle: null },
      kitsuneConfig: {
        mpvInProcessStreamReconnect: false,
        mpvInProcessStreamReconnectMaxAttempts: 0,
        mpvKunaiScriptOpts: "",
      } as never,
      onControlReady: () => {},
      runtime: harness.runtime,
    });
    harness.callbacks().onFileLoaded?.({ observedAt: 1 });
    const firstPlayback = session.waitForCurrentPlayback();
    harness.callbacks().onEndFile({ reason: "eof", observedAt: 2 });
    await firstPlayback;

    const nextPlayback = session.play(
      createStream({ url: "https://video.example/episode-2.m3u8" }),
      {
        displayTitle: "Episode 2",
        primarySubtitle: null,
        startAt: 0,
        resumePromptAt: 90,
        offerResumeStartChoice: true,
      },
    );
    await waitFor(() =>
      harness.commands.some(
        (command) =>
          command[0] === "loadfile" && command[1] === "https://video.example/episode-2.m3u8",
      ),
    );
    harness.callbacks().onFileLoaded?.({ observedAt: 3 });
    await waitFor(() =>
      harness.commands.some(
        (command) => command[0] === "set_property" && command[1] === "user-data/kunai-resume-at",
      ),
    );
    expect(harness.commands).not.toContainEqual(["seek", 90, "absolute"]);
    harness.callbacks().onPropertyUpdate({
      name: "user-data/kunai-resume-choice",
      value: "resume",
      observedAt: 4,
    });
    await waitFor(() => harness.commands.some((command) => command[0] === "seek"));
    harness.callbacks().onPropertyUpdate({ name: "duration", value: 600, observedAt: 5 });
    harness.callbacks().onPropertyUpdate({ name: "time-pos", value: 91, observedAt: 6 });
    await flushAsyncWork();
    harness.callbacks().onEndFile({ reason: "eof", observedAt: 7 });

    expect(await nextPlayback).toMatchObject({ endReason: "eof", watchedSeconds: 600 });
    expect(harness.commands).toContainEqual(["seek", 90, "absolute"]);
  });

  test("a resume prompt nobody answers resumes", async () => {
    const harness = createHarness();
    const session = await PersistentMpvSession.create({
      stream: createStream(),
      options: { displayTitle: "Episode 1", primarySubtitle: null },
      kitsuneConfig: {
        mpvInProcessStreamReconnect: false,
        mpvInProcessStreamReconnectMaxAttempts: 0,
        mpvKunaiScriptOpts: "",
      } as never,
      onControlReady: () => {},
      runtime: harness.runtime,
      resumeChoiceTimeoutMs: 5,
    });
    harness.callbacks().onFileLoaded?.({ observedAt: 1 });
    const firstPlayback = session.waitForCurrentPlayback();
    harness.callbacks().onEndFile({ reason: "eof", observedAt: 2 });
    await firstPlayback;

    const nextPlayback = session.play(
      createStream({ url: "https://video.example/episode-2.m3u8" }),
      {
        displayTitle: "Episode 2",
        primarySubtitle: null,
        startAt: 0,
        resumePromptAt: 90,
        offerResumeStartChoice: true,
      },
    );
    await waitFor(() =>
      harness.commands.some(
        (command) =>
          command[0] === "loadfile" && command[1] === "https://video.example/episode-2.m3u8",
      ),
    );
    harness.callbacks().onFileLoaded?.({ observedAt: 3 });
    await waitFor(() =>
      harness.commands.some(
        (command) => command[0] === "set_property" && command[1] === "user-data/kunai-resume-at",
      ),
    );
    // The 5ms resumeChoiceTimeoutMs fires on a real timer: finishResumeChoiceWait
    // issues a second kunai-resume-at clear when the offer lapses, which is the
    // observable "prompt timed out" — polling commands survives slow runners
    // where a fixed sleep under or overshoots.
    await waitUntil(
      () =>
        harness.commands.filter(
          (command) => command[0] === "set_property" && command[1] === "user-data/kunai-resume-at",
        ).length >= 2,
      { label: "resume offer timed out" },
    );
    await flushAsyncWork();
    harness.callbacks().onPropertyUpdate({ name: "duration", value: 600, observedAt: 5 });
    harness.callbacks().onPropertyUpdate({ name: "time-pos", value: 5, observedAt: 6 });
    harness.callbacks().onEndFile({ reason: "eof", observedAt: 7 });

    expect(await nextPlayback).toMatchObject({ endReason: "eof" });
    expect(harness.commands).toContainEqual(["seek", 90, "absolute"]);
  });

  test("in-process reconnect reloads the stream and restores subtitles after file-loaded", async () => {
    const harness = createHarness();
    const events: unknown[] = [];
    const session = await PersistentMpvSession.create({
      stream: createStream({ url: "https://video.example/reconnect.m3u8" }),
      options: {
        displayTitle: "Episode 1",
        primarySubtitle: "https://subs.example/episode-1.vtt",
        onPlaybackEvent: (event) => events.push(event),
      },
      kitsuneConfig: {
        mpvInProcessStreamReconnect: true,
        mpvInProcessStreamReconnectMaxAttempts: 1,
        mpvKunaiScriptOpts: "",
      } as never,
      onControlReady: () => {},
      runtime: harness.runtime,
    });
    harness.callbacks().onFileLoaded?.({ observedAt: 1 });
    harness.callbacks().onPropertyUpdate({ name: "duration", value: 600, observedAt: 2 });
    harness.callbacks().onPropertyUpdate({ name: "time-pos", value: 100, observedAt: 3 });
    harness
      .callbacks()
      .onPropertyUpdate({ name: "demuxer-via-network", value: true, observedAt: 4 });
    harness.callbacks().onPropertyUpdate({
      name: "demuxer-cache-state",
      value: { "fw-bytes": 0 },
      observedAt: 5,
    });
    harness.callbacks().onEndFile({ reason: "error", observedAt: 6 });
    await waitUntil(() => harness.commands.some(([name]) => name === "loadfile"), {
      label: "reconnect requested a reload",
    });
    harness.callbacks().onFileLoaded?.({ observedAt: 18_100 });
    // Restoring subtitles writes a real file. Event-loop turns do not bound disk latency.
    await waitUntil(() => harness.commands.some(([name]) => name === "sub-add"), {
      label: "reconnect attached the subtitle",
    });
    await flushAsyncWork();

    expect(harness.commands).toContainEqual([
      "loadfile",
      "https://video.example/reconnect.m3u8",
      "replace",
      -1,
      {
        start: "100",
        referrer: "https://video.example",
        "http-header-fields-clr": "",
        ytdl: "no",
        "demuxer-lavf-o-clr": "",
      },
    ]);
    expect(harness.commands).toContainEqual(["sub-add", ownedSubtitlePath, "select", "", ""]);
    expect(events).toContainEqual(
      expect.objectContaining({ type: "mpv-in-process-reconnect", phase: "complete" }),
    );
    const playbackResult = session.waitForCurrentPlayback();
    harness.callbacks().onEndFile({ reason: "quit", observedAt: 18_200 });
    await playbackResult;
    // Still closing: the next video must get a window of its own.
    expect(session.isReusable()).toBe(false);
  });

  for (const fileError of ["loading failed", "unrecognized file format"]) {
    test(`an error end with "${fileError}" goes to failover without reloading the same URL`, async () => {
      // Measured on mpv 0.42: 403, 404, refused and unknown-host all end as
      // "loading failed"; reloading that URL only spends the reconnect budget.
      const harness = createHarness();
      const events: unknown[] = [];
      const session = await PersistentMpvSession.create({
        stream: createStream({ url: "https://video.example/dead.m3u8" }),
        options: {
          displayTitle: "Episode 1",
          primarySubtitle: null,
          onPlaybackEvent: (event) => events.push(event),
        },
        // SAFETY: partial config pins just the reconnect policy this fixture exercises.
        kitsuneConfig: {
          mpvInProcessStreamReconnect: true,
          mpvInProcessStreamReconnectMaxAttempts: 2,
          mpvKunaiScriptOpts: "",
        } as never,
        onControlReady: () => {},
        runtime: harness.runtime,
      });
      harness.callbacks().onFileLoaded?.({ observedAt: 1 });
      harness.callbacks().onPropertyUpdate({ name: "duration", value: 600, observedAt: 2 });
      harness.callbacks().onPropertyUpdate({ name: "time-pos", value: 100, observedAt: 3 });
      harness
        .callbacks()
        .onPropertyUpdate({ name: "demuxer-via-network", value: true, observedAt: 4 });
      await flushAsyncWork();
      const playbackResult = session.waitForCurrentPlayback();
      harness.callbacks().onEndFile({ reason: "error", fileError, observedAt: 6 });
      const result = await playbackResult;

      expect(result.endReason).toBe("error");
      expect(events).not.toContainEqual(
        expect.objectContaining({ type: "mpv-in-process-reconnect" }),
      );
      const reloads = harness.commands.filter(
        (command) => command[0] === "loadfile" && command[1] === "https://video.example/dead.m3u8",
      );
      expect(reloads.length).toBeLessThanOrEqual(1);
    });
  }

  test("an in-process reconnect on a live stream never seeks back to the drop position", async () => {
    // Nulling the loadfile `start` was not enough: the completion step issued its own
    // absolute seek, which on a live broadcast lands in the DVR window or fails.
    const harness = createHarness();
    const session = await PersistentMpvSession.create({
      stream: createStream({
        url: "https://www.youtube.com/watch?v=liveid",
        headers: {},
        requiresYtdl: true,
        isLive: true,
      }),
      options: { displayTitle: "Live broadcast", primarySubtitle: null, onPlaybackEvent: () => {} },
      kitsuneConfig: {
        mpvInProcessStreamReconnect: true,
        mpvInProcessStreamReconnectMaxAttempts: 1,
        mpvKunaiScriptOpts: "",
      } as never,
      onControlReady: () => {},
      runtime: harness.runtime,
    });
    harness.callbacks().onFileLoaded?.({ observedAt: 1 });
    harness.callbacks().onPropertyUpdate({ name: "duration", value: 600, observedAt: 2 });
    harness.callbacks().onPropertyUpdate({ name: "time-pos", value: 100, observedAt: 3 });
    harness
      .callbacks()
      .onPropertyUpdate({ name: "demuxer-via-network", value: true, observedAt: 4 });
    harness.callbacks().onPropertyUpdate({
      name: "demuxer-cache-state",
      value: { "fw-bytes": 0 },
      observedAt: 5,
    });
    harness.callbacks().onEndFile({ reason: "error", observedAt: 6 });
    await flushAsyncWork();
    harness.callbacks().onFileLoaded?.({ observedAt: 18_100 });
    await flushAsyncWork();

    const reload = harness.commands.find(
      (command) =>
        command[0] === "loadfile" && command[1] === "https://www.youtube.com/watch?v=liveid",
    );
    expect(reload).toBeDefined();
    expect((reload as [string, string, string, number, Record<string, string>])[4].start).toBe(
      "none",
    );
    expect(harness.commands.some((command) => command[0] === "seek")).toBe(false);

    const playbackResult = session.waitForCurrentPlayback();
    harness.callbacks().onEndFile({ reason: "quit", observedAt: 18_200 });
    await playbackResult;
  });

  test("a replacement during reconnect subtitle cleanup blocks stale subtitle attachment", async () => {
    let releaseRemoval!: () => void;
    let removalStarted!: () => void;
    const removalReached = new Promise<void>((resolve) => {
      removalStarted = resolve;
    });
    const removalGate = new Promise<void>((resolve) => {
      releaseRemoval = resolve;
    });
    const events: unknown[] = [];
    const harness = createHarness({
      beforeSend: async (command) => {
        if (command[0] !== "sub-remove") return;
        removalStarted();
        await removalGate;
      },
    });
    const session = await PersistentMpvSession.create({
      stream: createStream({ url: "https://video.example/reconnect-subtitle-race.m3u8" }),
      options: {
        displayTitle: "Episode 1",
        primarySubtitle: "https://subs.example/episode-1.vtt",
        onPlaybackEvent: (event) => events.push(event),
      },
      kitsuneConfig: {
        mpvInProcessStreamReconnect: true,
        mpvInProcessStreamReconnectMaxAttempts: 1,
        mpvKunaiScriptOpts: "",
      } as never,
      onControlReady: () => {},
      runtime: harness.runtime,
    });
    harness.callbacks().onFileLoaded?.({ observedAt: 1 });
    await flushAsyncWork();
    harness.callbacks().onPropertyUpdate({
      name: "track-list",
      value: [{ id: 9, type: "sub", external: true }],
      observedAt: 2,
    });
    harness.callbacks().onPropertyUpdate({ name: "duration", value: 600, observedAt: 3 });
    harness.callbacks().onPropertyUpdate({ name: "time-pos", value: 100, observedAt: 4 });
    harness
      .callbacks()
      .onPropertyUpdate({ name: "demuxer-via-network", value: true, observedAt: 5 });
    harness.callbacks().onPropertyUpdate({
      name: "demuxer-cache-state",
      value: { "fw-bytes": 0 },
      observedAt: 6,
    });
    harness.callbacks().onEndFile({ reason: "error", observedAt: 7 });
    await flushAsyncWork();
    harness.callbacks().onFileLoaded?.({ observedAt: 8 });
    await removalReached;

    (session as unknown as { advanceCycleGeneration(): unknown }).advanceCycleGeneration();
    const commandCountAtReplacement = harness.commands.length;
    releaseRemoval();
    await flushAsyncWork();

    expect(harness.commands.slice(commandCountAtReplacement)).toEqual([]);
    expect(events).not.toContainEqual(
      expect.objectContaining({ type: "mpv-in-process-reconnect", phase: "complete" }),
    );
  });

  test("a replacement during reconnect backoff prevents the stale reload", async () => {
    const harness = createHarness();
    const events: unknown[] = [];
    const session = await PersistentMpvSession.create({
      stream: createStream({ url: "https://video.example/backoff-race.m3u8" }),
      options: {
        displayTitle: "Episode 1",
        primarySubtitle: null,
        onPlaybackEvent: (event) => events.push(event),
      },
      kitsuneConfig: {
        mpvInProcessStreamReconnect: true,
        mpvInProcessStreamReconnectMaxAttempts: 2,
        mpvKunaiScriptOpts: "",
        tuningOverrides: { mpvReconnectBaseBackoffMs: 100, mpvReconnectMaxBackoffMs: 100 },
      } as never,
      onControlReady: () => {},
      runtime: harness.runtime,
    });
    const markNetworkable = (base: number) => {
      harness.callbacks().onPropertyUpdate({ name: "duration", value: 600, observedAt: base });
      harness.callbacks().onPropertyUpdate({ name: "time-pos", value: 100, observedAt: base + 1 });
      harness
        .callbacks()
        .onPropertyUpdate({ name: "demuxer-via-network", value: true, observedAt: base + 2 });
      harness.callbacks().onPropertyUpdate({
        name: "demuxer-cache-state",
        value: { "fw-bytes": 0 },
        observedAt: base + 3,
      });
    };

    harness.callbacks().onFileLoaded?.({ observedAt: 1 });
    markNetworkable(2);
    harness.callbacks().onEndFile({ reason: "error", observedAt: 6 });
    await flushAsyncWork();
    markNetworkable(7);
    harness.callbacks().onEndFile({ reason: "error", observedAt: 12 });
    await flushAsyncWork();
    (session as unknown as { advanceCycleGeneration(): unknown }).advanceCycleGeneration();
    const commandCountAtReplacement = harness.commands.length;
    // Negative window: must exceed the real 100ms reconnect backoff plus
    // scheduler margin — a shorter wait proves nothing on a loaded runner.
    // sleep-allow: must outlast the session's real 100ms reconnect backoff
    await Bun.sleep(400);
    await flushAsyncWork();

    expect(
      harness.commands
        .slice(commandCountAtReplacement)
        .some((command) => command[0] === "loadfile"),
    ).toBe(false);
    expect(
      events.filter(
        (event) =>
          (event as { type?: string }).type === "mpv-in-process-reconnect" &&
          (event as { phase?: string }).phase === "started",
      ),
    ).toHaveLength(1);
  });

  test("reconnect that dies before file-loaded does not block a retry within budget", async () => {
    const harness = createHarness();
    const events: unknown[] = [];
    const session = await PersistentMpvSession.create({
      stream: createStream({ url: "https://video.example/flaky.m3u8" }),
      options: {
        displayTitle: "Episode 1",
        primarySubtitle: null,
        onPlaybackEvent: (event) => events.push(event),
      },
      kitsuneConfig: {
        mpvInProcessStreamReconnect: true,
        mpvInProcessStreamReconnectMaxAttempts: 2,
        mpvKunaiScriptOpts: "",
        tuningOverrides: { mpvReconnectBaseBackoffMs: 100, mpvReconnectMaxBackoffMs: 1000 },
      } as never,
      onControlReady: () => {},
      runtime: harness.runtime,
    });

    const markNetworkable = (base: number) => {
      harness.callbacks().onPropertyUpdate({ name: "duration", value: 600, observedAt: base });
      harness.callbacks().onPropertyUpdate({ name: "time-pos", value: 100, observedAt: base + 1 });
      harness
        .callbacks()
        .onPropertyUpdate({ name: "demuxer-via-network", value: true, observedAt: base + 2 });
      harness.callbacks().onPropertyUpdate({
        name: "demuxer-cache-state",
        value: { "fw-bytes": 0 },
        observedAt: base + 3,
      });
    };

    const startedCount = () =>
      events.filter(
        (e) =>
          (e as { type?: string }).type === "mpv-in-process-reconnect" &&
          (e as { phase?: string }).phase === "started",
      ).length;

    // First play, then a networkish error -> reconnect attempt 1 (loadfile ACKed).
    harness.callbacks().onFileLoaded?.({ observedAt: 1 });
    markNetworkable(2);
    harness.callbacks().onEndFile({ reason: "error", observedAt: 6 });
    await flushAsyncWork();
    expect(startedCount()).toBe(1);

    // The reloaded stream ACKed loadfile but errors again before file-loaded.
    // The stale reconnectInFlight flag must not block reconnect attempt 2.
    markNetworkable(7);
    harness.callbacks().onEndFile({ reason: "error", observedAt: 12 });
    await waitUntil(() => startedCount() === 2, { label: "reconnect attempt 2 started" });
    expect(startedCount()).toBe(2);

    const playbackResult = session.waitForCurrentPlayback();
    harness.callbacks().onEndFile({ reason: "quit", observedAt: 99_000 });
    await playbackResult;
  });
});

test("persistent Off survives late subtitles and a new file carries its own language choice", async () => {
  const harness = createHarness();
  let control: import("@/infra/player/PlayerControlService").ActivePlayerControl | null = null;
  const session = await PersistentMpvSession.create({
    stream: createStream(),
    options: { displayTitle: "Episode 1", primarySubtitle: null, subtitlePreference: "none" },
    // SAFETY: minimal config fixture; the harness supplies runtime and playback options used here.
    kitsuneConfig: { mpvInProcessStreamReconnect: false } as never,
    onControlReady: (value) => {
      control = value;
    },
    runtime: harness.runtime,
  });
  harness.callbacks().onFileLoaded?.({ observedAt: 1 });
  await flushAsyncWork();
  if (!control) throw new Error("No active player control");
  // SAFETY: onControlReady supplies this declared control type before the fixture uses it.
  const active = control as import("@/infra/player/PlayerControlService").ActivePlayerControl;
  await active.attachSubtitles?.({ primarySubtitle: "https://subs.example/en.vtt" });
  expect(harness.commands).toContainEqual(["sub-add", ownedSubtitlePath, "auto", "", ""]);
  expect(harness.commands).toContainEqual(["set_property", "sid", "no"]);
  harness.callbacks().onEndFile({ reason: "eof", observedAt: 2 });
  await flushAsyncWork();
  void session.play(createStream({ url: "https://video.example/episode-2.m3u8" }), {
    displayTitle: "Episode 2",
    primarySubtitle: null,
    subtitlePreference: "en",
  });
  await flushAsyncWork();
  const load = harness.commands.findLast((command) => command[0] === "loadfile");
  expect(load?.[4]).toMatchObject({ slang: "en", sid: "auto" });
  harness.endProcess();
});

describe("live subtitle facts", () => {
  test("native sid Off/On and visibility are reported without rewriting the startup preference", async () => {
    const events: PlayerPlaybackEvent[] = [];
    const harness = createHarness();
    const session = await PersistentMpvSession.create({
      stream: createStream(),
      options: {
        displayTitle: "Native",
        primarySubtitle: null,
        subtitlePreference: "none",
        onPlaybackEvent: (e) => events.push(e),
      },
      // SAFETY: minimal config fixture; the harness supplies runtime and playback options used here.
      kitsuneConfig: { mpvInProcessStreamReconnect: false } as never,
      onControlReady: () => {},
      runtime: harness.runtime,
    });
    const update = (
      name: string,
      value: Parameters<ReturnType<typeof harness.callbacks>["onPropertyUpdate"]>[0]["value"],
    ) => harness.callbacks().onPropertyUpdate({ name, value, observedAt: 1 });
    harness.callbacks().onFileLoaded?.({ observedAt: 1 });
    await flushAsyncWork();
    update("track-list", [{ id: 1, type: "sub", lang: "en", title: "Embedded" }]);
    update("sid", false);
    update("sub-visibility", true);
    update("sid", 1);
    update("sub-visibility", false);
    update("sub-visibility", true);
    update("sid", "no");
    const snapshots = events.filter((e) => e.type === "track-changed" && e.trackType === "sub");
    expect(snapshots).toContainEqual(
      expect.objectContaining({
        id: 1,
        subtitleState: { id: 1, visible: true, language: "en", title: "Embedded" },
      }),
    );
    expect(snapshots).toContainEqual(
      expect.objectContaining({
        id: 1,
        subtitleState: { id: 1, visible: false, language: "en", title: "Embedded" },
      }),
    );
    expect(snapshots.at(-1)).toMatchObject({ id: 0, subtitleState: { id: 0, visible: true } });
    expect(session["currentOptions"].subtitlePreference).toBe("none");
    await session.close();
  });

  test("native On under startup Off is preserved by late attachment, and late inventory never selects", async () => {
    const harness = createHarness();
    let control: import("@/infra/player/PlayerControlService").ActivePlayerControl | null = null;
    const session = await PersistentMpvSession.create({
      stream: createStream(),
      options: { displayTitle: "Native", primarySubtitle: null, subtitlePreference: "none" },
      // SAFETY: minimal config fixture; the harness supplies runtime and playback options used here.
      kitsuneConfig: { mpvInProcessStreamReconnect: false } as never,
      onControlReady: (value) => {
        control = value;
      },
      runtime: harness.runtime,
    });
    harness.callbacks().onFileLoaded?.({ observedAt: 1 });
    await flushAsyncWork();
    harness.callbacks().onPropertyUpdate({ name: "sid", value: 1, observedAt: 2 });
    const start = harness.commands.length;
    // SAFETY: onControlReady supplies this declared control type before the fixture uses it.
    const nativeControl = control as
      | import("@/infra/player/PlayerControlService").ActivePlayerControl
      | null;
    await nativeControl?.attachSubtitles?.({ primarySubtitle: "https://subs.example/late.vtt" });
    expect(harness.commands.slice(start)).toContainEqual([
      "sub-add",
      ownedSubtitlePath,
      "auto",
      "",
      "",
    ]);
    expect(harness.commands.slice(start)).not.toContainEqual(["set_property", "sid", "no"]);
    await session.close();
  });
});

test("native subtitle selection and visibility are observed as file-local facts", async () => {
  const harness = createHarness();
  const events: PlayerPlaybackEvent[] = [];
  const session = await PersistentMpvSession.create({
    stream: createStream(),
    options: {
      displayTitle: "Episode",
      primarySubtitle: null,
      subtitlePreference: "none",
      onPlaybackEvent: (event) => events.push(event),
    },
    // SAFETY: minimal config fixture; the harness supplies runtime and playback options used here.
    kitsuneConfig: { mpvInProcessStreamReconnect: false } as never,
    onControlReady: () => {},
    runtime: harness.runtime,
  });
  harness.callbacks().onFileLoaded?.({ observedAt: 1 });
  await flushAsyncWork();
  harness.callbacks().onPropertyUpdate({
    name: "track-list",
    value: [{ id: 3, type: "sub", lang: "ja", title: "Embedded Japanese", selected: true }],
    observedAt: 2,
  });
  harness.callbacks().onPropertyUpdate({ name: "sub-visibility", value: true, observedAt: 3 });
  harness.callbacks().onPropertyUpdate({ name: "sid", value: 3, observedAt: 4 });
  expect(events).toContainEqual({
    type: "track-changed",
    trackType: "sub",
    id: 3,
    subtitleState: { id: 3, visible: true, language: "ja", title: "Embedded Japanese" },
  });
  harness.callbacks().onPropertyUpdate({ name: "sub-visibility", value: false, observedAt: 5 });
  expect(events.at(-1)).toMatchObject({
    type: "track-changed",
    subtitleState: { id: 3, visible: false },
  });
  harness.callbacks().onPropertyUpdate({ name: "sid", value: false, observedAt: 6 });
  expect(events.at(-1)).toMatchObject({
    type: "track-changed",
    subtitleState: { id: 0, visible: false },
  });
  harness.callbacks().onEndFile({ reason: "eof", observedAt: 7 });
  await flushAsyncWork();
  events.length = 0;
  void session.play(createStream({ url: "https://video.example/next.m3u8" }), {
    displayTitle: "Next",
    primarySubtitle: null,
    onPlaybackEvent: (event) => events.push(event),
  });
  await flushAsyncWork();
  harness.callbacks().onPropertyUpdate({ name: "sid", value: 3, observedAt: 8 });
  expect(events.some((event) => event.type === "track-changed")).toBe(false);
  harness.endProcess();
});

test("a late Off acknowledgement cannot overwrite the next file's subtitle preference", async () => {
  let releaseOff!: () => void;
  let offSent!: () => void;
  const offStarted = new Promise<void>((resolve) => {
    offSent = resolve;
  });
  const offPending = new Promise<void>((resolve) => {
    releaseOff = resolve;
  });
  let holdOff = false;
  const harness = createHarness({
    beforeSend: async (command) => {
      if (holdOff && command[0] === "set_property" && command[1] === "sid" && command[2] === "no") {
        offSent();
        await offPending;
      }
    },
  });
  let control: import("@/infra/player/PlayerControlService").ActivePlayerControl | null = null;
  const session = await PersistentMpvSession.create({
    stream: createStream(),
    options: { displayTitle: "First", primarySubtitle: null, subtitlePreference: "en" },
    // SAFETY: minimal config fixture; the harness supplies runtime and playback options used here.
    kitsuneConfig: { mpvInProcessStreamReconnect: false } as never,
    onControlReady: (value) => {
      control = value;
    },
    runtime: harness.runtime,
  });
  try {
    harness.callbacks().onFileLoaded?.({ observedAt: 1 });
    await flushAsyncWork();
    holdOff = true;
    const activeControl = control as
      | import("@/infra/player/PlayerControlService").ActivePlayerControl
      | null;
    const selectingOff = activeControl?.selectSubtitle?.({ subtitleUrl: null });
    await offStarted;
    harness.callbacks().onEndFile({ reason: "eof", observedAt: 2 });
    void session.play(createStream({ url: "https://video.example/second.m3u8" }), {
      displayTitle: "Second",
      primarySubtitle: null,
      subtitlePreference: "fr",
    });
    await waitFor(() =>
      harness.commands.some(
        (command) =>
          command[0] === "loadfile" && command[1] === "https://video.example/second.m3u8",
      ),
    );
    releaseOff();
    expect(await selectingOff).toBe(false);
    expect(session["currentOptions"].subtitlePreference).toBe("fr");
  } finally {
    releaseOff();
    harness.endProcess();
  }
});

test("a preferred late subtitle activates when the file initially has no subtitle track", async () => {
  const harness = createHarness();
  let control: import("@/infra/player/PlayerControlService").ActivePlayerControl | null = null;
  await PersistentMpvSession.create({
    stream: createStream(),
    options: { displayTitle: "Late English", primarySubtitle: null, subtitlePreference: "en" },
    // SAFETY: minimal config fixture; the harness supplies runtime and playback options used here.
    kitsuneConfig: { mpvInProcessStreamReconnect: false } as never,
    onControlReady: (value) => {
      control = value;
    },
    runtime: harness.runtime,
  });
  try {
    harness.callbacks().onFileLoaded?.({ observedAt: 1 });
    await flushAsyncWork();
    harness.callbacks().onPropertyUpdate({ name: "track-list", value: [], observedAt: 2 });
    harness.callbacks().onPropertyUpdate({ name: "sid", value: false, observedAt: 3 });
    const start = harness.commands.length;
    const active = control as
      | import("@/infra/player/PlayerControlService").ActivePlayerControl
      | null;
    await active?.attachSubtitles?.({ primarySubtitle: "https://subs.example/en.vtt" });
    expect(harness.commands.slice(start)).toContainEqual([
      "sub-add",
      ownedSubtitlePath,
      "select",
      "",
      "",
    ]);
    expect(harness.commands.slice(start)).not.toContainEqual(["set_property", "sid", "no"]);
  } finally {
    harness.endProcess();
  }
});

test("replacement subtitles retain unchanged process visibility without a second visibility event", async () => {
  const harness = createHarness();
  const events: PlayerPlaybackEvent[] = [];
  const session = await PersistentMpvSession.create({
    stream: createStream(),
    options: { displayTitle: "First", primarySubtitle: null },
    // SAFETY: minimal config fixture; the harness supplies runtime and playback options used here.
    kitsuneConfig: { mpvInProcessStreamReconnect: false } as never,
    onControlReady: () => {},
    runtime: harness.runtime,
  });
  try {
    harness.callbacks().onFileLoaded?.({ observedAt: 1 });
    await flushAsyncWork();
    harness.callbacks().onPropertyUpdate({ name: "sub-visibility", value: true, observedAt: 2 });
    harness.callbacks().onPropertyUpdate({ name: "sid", value: false, observedAt: 3 });
    harness.callbacks().onEndFile({ reason: "eof", observedAt: 4 });
    void session.play(createStream({ url: "https://video.example/second.m3u8" }), {
      displayTitle: "Second",
      primarySubtitle: null,
      onPlaybackEvent: (event) => events.push(event),
    });
    await waitFor(() =>
      harness.commands.some(
        (command) =>
          command[0] === "loadfile" && command[1] === "https://video.example/second.m3u8",
      ),
    );
    harness.callbacks().onFileLoaded?.({ observedAt: 5 });
    await flushAsyncWork();
    harness.callbacks().onPropertyUpdate({
      name: "track-list",
      value: [{ type: "sub", id: 5, lang: "fr" }],
      observedAt: 6,
    });
    harness.callbacks().onPropertyUpdate({ name: "sid", value: 5, observedAt: 7 });
    expect(events).toContainEqual({
      type: "track-changed",
      trackType: "sub",
      id: 5,
      subtitleState: { id: 5, visible: true, language: "fr" },
    });
  } finally {
    harness.endProcess();
  }
});

test.each(["es", "de"])(
  "subtitle picker reuses %s or attaches only that track without growing the inventory",
  async (language) => {
    const harness = createHarness();
    const events: PlayerPlaybackEvent[] = [];
    const tracks = ["en", "es", "fr", "de"].map((lang) => ({
      url: `https://subs.example/${lang}.vtt`,
      language: lang,
      display: lang,
    }));
    const session = await PersistentMpvSession.create({
      stream: createStream(),
      options: {
        displayTitle: "Subtitle pick",
        primarySubtitle: null,
        subtitlePreference: "en",
        onPlaybackEvent: (event) => events.push(event),
      },
      // SAFETY: the harness supplies runtime; no user config is loaded.
      kitsuneConfig: { mpvInProcessStreamReconnect: false } as never,
      onControlReady: () => {},
      runtime: harness.runtime,
    });
    try {
      harness.callbacks().onFileLoaded?.({ observedAt: 1 });
      await flushAsyncWork();
      const control = session.getControl();
      await control.attachSubtitles?.({ subtitleTracks: tracks.slice(0, 3) });
      const attachedPaths = harness.commands.filter((command) => command[0] === "sub-add");
      harness.callbacks().onPropertyUpdate({
        name: "track-list",
        observedAt: 2,
        value: tracks.slice(0, 3).map((track, index) => ({
          id: index + 1,
          type: "sub",
          external: true,
          "external-filename": attachedPaths[index]?.[1],
          lang: track.language,
        })),
      });
      const start = harness.commands.length;
      const eventStart = events.length;
      expect(
        await control.selectSubtitle?.({
          subtitleUrl: `https://subs.example/${language}.vtt`,
          subtitleTracks: tracks,
        }),
      ).toBe(true);
      const additions = harness.commands.slice(start).filter((command) => command[0] === "sub-add");
      if (language === "es") {
        expect(additions).toEqual([]);
        expect(harness.commands.slice(start)).toContainEqual(["set_property", "sid", 2]);
      } else {
        expect(additions.map((command) => command[1])).toEqual([ownedSubtitlePath]);
      }
      expect(
        events.slice(eventStart).filter((event) => event.type === "late-subtitles-attached"),
      ).toEqual([]);
      if (language === "es") {
        // Selecting an already-active ID may not emit another mpv sid event.
        // Its acknowledgement must still protect that choice from late lookup.
        const afterPick = harness.commands.length;
        await control.attachSubtitles?.({ primarySubtitle: "https://subs.example/late.vtt" });
        expect(
          harness.commands.slice(afterPick).find((command) => command[0] === "sub-add")?.[2],
        ).toBe("auto");
      }
    } finally {
      await session.close();
    }
  },
);

describe("PersistentMpvSession addon strict preflight", () => {
  function addonStream(overrides: Partial<StreamInfo> = {}): StreamInfo {
    return createStream({
      url: "https://cdn.example/episode.mp4",
      // SAFETY: the strict path only reads providerResolveResult.providerId.
      providerResolveResult: {
        providerId: "stremio-addon-example-deadbeef",
      } as never,
      ...overrides,
    });
  }

  test("a replacement holds loadfile until the strict preflight resolves", async () => {
    const harness = createHarness();
    const gate = Promise.withResolvers<
      | { readonly status: "reachable" }
      | { readonly status: "unreachable"; readonly reason: string; readonly definitive: boolean }
      | { readonly status: "timeout" }
    >();
    const preflightUrls: string[] = [];
    harness.runtime.checkAddonPreflight = async (stream) => {
      preflightUrls.push(stream.url);
      return gate.promise;
    };
    const session = await PersistentMpvSession.create({
      stream: createStream(),
      options: { displayTitle: "Episode 1", primarySubtitle: null },
      // SAFETY: fixture supplies only the reconnect flag it exercises.
      kitsuneConfig: { mpvInProcessStreamReconnect: false } as never,
      onControlReady: () => {},
      runtime: harness.runtime,
    });
    try {
      harness.callbacks().onFileLoaded?.({ observedAt: 1 });
      harness.callbacks().onEndFile({ reason: "eof", observedAt: 2 });
      await flushAsyncWork();
      harness.commands.length = 0;
      const playback = session.play(addonStream(), {
        displayTitle: "Addon episode",
        primarySubtitle: null,
      });
      // The seam was entered but loadfile must not be on the wire yet.
      await waitFor(() => preflightUrls.length === 1);
      expect(preflightUrls).toEqual(["https://cdn.example/episode.mp4"]);
      expect(harness.commands.some((command) => command[0] === "loadfile")).toBe(false);

      gate.resolve({ status: "unreachable", reason: "redirect-refused", definitive: true });
      const result = await playback;
      expect(result.endReason).toBe("error");
      expect(harness.commands.some((command) => command[0] === "loadfile")).toBe(false);
    } finally {
      harness.endProcess();
      await session.close();
    }
  });

  test("a timed-out addon preflight sends no loadfile", async () => {
    const harness = createHarness();
    harness.runtime.checkAddonPreflight = async () => ({ status: "timeout" });
    const session = await PersistentMpvSession.create({
      stream: createStream(),
      options: { displayTitle: "Episode 1", primarySubtitle: null },
      // SAFETY: fixture supplies only the reconnect flag it exercises.
      kitsuneConfig: { mpvInProcessStreamReconnect: false } as never,
      onControlReady: () => {},
      runtime: harness.runtime,
    });
    try {
      harness.callbacks().onFileLoaded?.({ observedAt: 1 });
      harness.callbacks().onEndFile({ reason: "eof", observedAt: 2 });
      await flushAsyncWork();
      harness.commands.length = 0;
      const result = await session.play(addonStream(), {
        displayTitle: "Addon episode",
        primarySubtitle: null,
      });
      expect(result.endReason).toBe("error");
      expect(harness.commands.some((command) => command[0] === "loadfile")).toBe(false);
    } finally {
      harness.endProcess();
      await session.close();
    }
  });

  test("a reachable strict preflight sends exactly one loadfile with a loopback gateway URL", async () => {
    const harness = createHarness();
    harness.runtime.checkAddonPreflight = async () => ({ status: "reachable" });
    const session = await PersistentMpvSession.create({
      stream: createStream(),
      mpv: { networkBackend: "curl" },
      options: { displayTitle: "Episode 1", primarySubtitle: null },
      // SAFETY: fixture supplies only the reconnect flag it exercises.
      kitsuneConfig: { mpvInProcessStreamReconnect: false } as never,
      onControlReady: () => {},
      runtime: harness.runtime,
    });
    try {
      harness.callbacks().onFileLoaded?.({ observedAt: 1 });
      harness.callbacks().onEndFile({ reason: "eof", observedAt: 2 });
      await flushAsyncWork();
      harness.commands.length = 0;
      const playback = session.play(
        addonStream({ headers: { Authorization: "Bearer addon-secret" } }),
        {
          displayTitle: "Addon episode",
          primarySubtitle: null,
        },
      );
      await waitFor(() => harness.commands.some((command) => command[0] === "loadfile"));
      const loads = harness.commands.filter((command) => command[0] === "loadfile");
      expect(loads).toHaveLength(1);
      expect(loads[0]?.[1]).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/g\/[0-9a-f]{32}\/media$/);
      expect(loads[0]?.[1]).not.toContain("cdn.example");
      expect(loads[0]?.[4]).toMatchObject({ ytdl: "no" });
      expect(JSON.stringify(loads[0])).not.toContain("addon-secret");
      harness.callbacks().onFileLoaded?.({ observedAt: 3 });
      harness.callbacks().onEndFile({ reason: "eof", observedAt: 4 });
      await playback;
    } finally {
      harness.endProcess();
      await session.close();
    }
  });

  test("a non-addon replacement still takes the lenient concurrent preflight", async () => {
    const harness = createHarness();
    let addonCalls = 0;
    harness.runtime.checkAddonPreflight = async () => {
      addonCalls++;
      return { status: "unreachable", reason: "redirect-refused", definitive: true };
    };
    const session = await PersistentMpvSession.create({
      stream: createStream(),
      options: { displayTitle: "Episode 1", primarySubtitle: null },
      // SAFETY: fixture supplies only the reconnect flag it exercises.
      kitsuneConfig: { mpvInProcessStreamReconnect: false } as never,
      onControlReady: () => {},
      runtime: harness.runtime,
    });
    try {
      harness.callbacks().onFileLoaded?.({ observedAt: 1 });
      harness.callbacks().onEndFile({ reason: "eof", observedAt: 2 });
      await flushAsyncWork();
      const playback = session.play(createStream({ url: "https://video.example/episode-2.m3u8" }), {
        displayTitle: "Episode 2",
        primarySubtitle: null,
      });
      await waitFor(() =>
        harness.commands.some(
          (command) =>
            command[0] === "loadfile" && command[1] === "https://video.example/episode-2.m3u8",
        ),
      );
      expect(addonCalls).toBe(0);
      harness.callbacks().onFileLoaded?.({ observedAt: 2 });
      harness.callbacks().onEndFile({ reason: "eof", observedAt: 3 });
      await playback;
    } finally {
      harness.endProcess();
      await session.close();
    }
  });

  test("a quit during a stalled addon preflight loads nothing after the verdict arrives", async () => {
    const entered = Promise.withResolvers<void>();
    const gate = Promise.withResolvers<
      | { readonly status: "reachable" }
      | { readonly status: "unreachable"; readonly reason: string; readonly definitive: boolean }
      | { readonly status: "timeout" }
    >();
    const harness = createHarness();
    let preflightCalls = 0;
    harness.runtime.checkAddonPreflight = async () => {
      preflightCalls++;
      if (preflightCalls === 1) return { status: "reachable" };
      entered.resolve();
      return gate.promise;
    };
    let emitWatchdog!: (event: PlayerPlaybackEvent) => void;
    harness.runtime.createPlaybackWatchdog = (emit) => {
      emitWatchdog = emit;
      return { observe() {}, stop() {}, reset() {} };
    };
    const session = await PersistentMpvSession.create({
      stream: addonStream(),
      options: { displayTitle: "Addon episode", primarySubtitle: null },
      // SAFETY: fixture supplies only the reconnect policy it exercises.
      kitsuneConfig: {
        mpvInProcessStreamReconnect: true,
        mpvInProcessStreamReconnectMaxAttempts: 1,
        mpvKunaiScriptOpts: "",
      } as never,
      onControlReady: () => {},
      runtime: harness.runtime,
    });
    try {
      harness.callbacks().onFileLoaded?.({ observedAt: 1 });
      const playback = session.waitForCurrentPlayback();
      harness.commands.length = 0;
      emitWatchdog({
        type: "stream-stalled",
        stallKind: "network-read-dead",
        secondsWithoutProgress: 8,
      });
      // The reconnect preflight is in flight; the cycle ends before it resolves.
      await entered.promise;
      harness.callbacks().onEndFile({ reason: "quit", observedAt: 2 });
      expect(await playback).toMatchObject({ endReason: "quit" });
      gate.resolve({ status: "reachable" });
      await flushAsyncWork();
      expect(harness.commands.some((command) => command[0] === "loadfile")).toBe(false);
      expect(pendingLoadOwners(session)).toBe(0);
    } finally {
      gate.resolve({ status: "reachable" });
      harness.endProcess();
      await session.close();
    }
  });

  test("a start cancelled before spawn never spawns mpv", async () => {
    const cancel = new AbortController();
    cancel.abort();
    const harness = createHarness();
    let spawned = 0;
    const innerSpawn = harness.runtime.spawn;
    harness.runtime.spawn = (command, options) => {
      spawned++;
      return innerSpawn(command, options);
    };
    const session = await PersistentMpvSession.create({
      stream: createStream(),
      options: {
        displayTitle: "Episode 1",
        primarySubtitle: "https://subs.example/episode.vtt",
        abortSignal: cancel.signal,
      },
      // SAFETY: fixture supplies only the reconnect flag it exercises.
      kitsuneConfig: { mpvInProcessStreamReconnect: false } as never,
      onControlReady: () => {},
      runtime: harness.runtime,
    });
    try {
      expect(cancel.signal.aborted).toBe(true);
      expect(spawned).toBe(0);
    } finally {
      harness.endProcess();
      await session.close().catch(() => {});
    }
  });

  test("a refused addon initial stream never spawns mpv", async () => {
    const harness = createHarness();
    let spawned = 0;
    harness.runtime.checkAddonPreflight = async () => ({
      status: "unreachable",
      reason: "redirect-refused",
      definitive: true,
    });
    const innerSpawn = harness.runtime.spawn;
    harness.runtime.spawn = (command, options) => {
      spawned++;
      return innerSpawn(command, options);
    };
    const session = await PersistentMpvSession.create({
      stream: addonStream(),
      options: { displayTitle: "Addon episode", primarySubtitle: null },
      // SAFETY: fixture supplies only the reconnect flag it exercises.
      kitsuneConfig: { mpvInProcessStreamReconnect: false } as never,
      onControlReady: () => {},
      runtime: harness.runtime,
    });
    try {
      expect(spawned).toBe(0);
    } finally {
      harness.endProcess();
      await session.close().catch(() => {});
    }
  });
});
function nextTurn(): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, 0);
  });
}

function createSubtitleGuardHarness() {
  const requests: string[] = [];
  const harness = createHarness({
    downloadSubtitle: (url, options) =>
      fetchRemoteSubtitle(url, {
        ...options,
        resolveAddresses: async (host) => {
          if (host === "loopback.example") return ["127.0.0.1"];
          if (host === "private.example") return ["10.0.0.5"];
          return ["93.184.216.34"];
        },
        fetchImpl: async (target) => {
          requests.push(target);
          if (target.endsWith("/redirect.vtt")) {
            return new Response(null, {
              status: 302,
              headers: { location: "https://private.example/en.vtt" },
            });
          }
          return new Response(TEST_SUBTITLE);
        },
      }),
  });
  return { ...harness, requests };
}

const providerSubtitleTracks = [
  { url: "https://loopback.example/en.vtt", language: "en", sourceName: "provider" },
  { url: "https://private.example/es.vtt", language: "es", sourceName: "provider" },
  { url: "https://public.example/redirect.vtt", language: "fr", sourceName: "provider" },
  { url: "https://public.example/ja.vtt", language: "ja", sourceName: "provider" },
];

test("bundled provider startup argv contains only guarded, owned subtitle files", async () => {
  const attached = Promise.withResolvers<void>();
  const harness = createSubtitleGuardHarness();
  const session = await PersistentMpvSession.create({
    stream: createStream(),
    options: {
      displayTitle: "Provider subtitles",
      primarySubtitle: providerSubtitleTracks[0]!.url,
      subtitleTracks: providerSubtitleTracks,
      onPlaybackEvent: (event) => {
        if (event.type === "subtitle-attached") attached.resolve();
      },
    },
    // SAFETY: the harness supplies runtime; no user config is loaded.
    kitsuneConfig: { mpvInProcessStreamReconnect: false } as never,
    onControlReady: () => {},
    runtime: harness.runtime,
  });
  let path: string | undefined;
  try {
    // The window opens without waiting for the download; the subtitle joins it.
    expect(harness.argv.filter((arg) => arg.startsWith("--sub-file="))).toEqual([]);
    harness.callbacks().onFileLoaded?.({ observedAt: 1 });
    await attached.promise;
    const additions = harness.commands.filter((command) => command[0] === "sub-add");
    expect(additions).toHaveLength(1);
    path = String(additions[0]?.[1]);
    expect(path && isAbsolute(path)).toBe(true);
    expect(await Bun.file(path!).text()).toBe(TEST_SUBTITLE);
    expect(harness.requests.sort()).toEqual([
      "https://93.184.216.34/ja.vtt",
      "https://93.184.216.34/redirect.vtt",
    ]);
  } finally {
    harness.endProcess();
    await session.close();
  }
  expect(await Bun.file(path!).exists()).toBe(false);
});

test("persistent late attach and interactive selection guard bundled provider subtitle URLs", async () => {
  const harness = createSubtitleGuardHarness();
  const session = await PersistentMpvSession.create({
    stream: createStream(),
    options: { displayTitle: "Provider subtitles", primarySubtitle: null },
    // SAFETY: the harness supplies runtime; no user config is loaded.
    kitsuneConfig: { mpvInProcessStreamReconnect: false } as never,
    onControlReady: () => {},
    runtime: harness.runtime,
  });
  try {
    harness.callbacks().onFileLoaded?.({ observedAt: 1 });
    const control = session.getControl();
    await control.attachSubtitles?.({
      primarySubtitle: providerSubtitleTracks[0]!.url,
      subtitleTracks: providerSubtitleTracks,
    });
    const additions = harness.commands.filter((command) => command[0] === "sub-add");
    expect(additions).toHaveLength(1);
    const path = String(additions[0]?.[1]);
    expect(isAbsolute(path)).toBe(true);
    expect(await Bun.file(path).text()).toBe(TEST_SUBTITLE);
    expect(
      await control.selectSubtitle?.({
        subtitleUrl: providerSubtitleTracks[1]!.url,
        subtitleTracks: providerSubtitleTracks,
      }),
    ).toBe(false);
    expect(
      await control.selectSubtitle?.({
        subtitleUrl: providerSubtitleTracks[3]!.url,
        subtitleTracks: providerSubtitleTracks,
      }),
    ).toBe(true);
    expect(
      harness.commands.filter((command) => command[0] === "sub-add").map((cmd) => cmd[1]),
    ).toEqual([path, path]);
    expect(harness.requests).toEqual([
      "https://93.184.216.34/redirect.vtt",
      "https://93.184.216.34/ja.vtt",
    ]);
  } finally {
    harness.endProcess();
    await session.close();
  }
});

test("verified local-library subtitles attach over IPC without network fetches or argv exposure", async () => {
  const attached = Promise.withResolvers<void>();
  const harness = createSubtitleGuardHarness();
  const subtitlePath = join(sandbox, "library.en.vtt");
  const session = await PersistentMpvSession.create({
    stream: createStream(),
    options: {
      displayTitle: "Local subtitle",
      primarySubtitle: subtitlePath,
      subtitleUrlKind: "local",
      onPlaybackEvent: (event) => {
        if (event.type === "subtitle-attached") attached.resolve();
      },
    },
    // SAFETY: the harness supplies runtime; no user config is loaded.
    kitsuneConfig: { mpvInProcessStreamReconnect: false } as never,
    onControlReady: () => {},
    runtime: harness.runtime,
  });
  try {
    expect(harness.argv.filter((arg) => arg.startsWith("--sub-file="))).toEqual([]);
    expect(harness.argv.some((arg) => arg.includes("episode-1.m3u8"))).toBe(false);
    harness.callbacks().onFileLoaded?.({ observedAt: 1 });
    await attached.promise;
    expect(harness.commands).toContainEqual(["sub-add", subtitlePath, "select", "", ""]);
    expect(harness.requests).toEqual([]);
  } finally {
    harness.endProcess();
    await session.close();
  }
});

describe("PersistentMpvSession avsync drift recovery", () => {
  function drivePlaybackOutput(
    harness: ReturnType<typeof createHarness>,
    positionSeconds = 100,
    observedAt = 2,
  ) {
    harness.callbacks().onPropertyUpdate({ name: "duration", value: 600, observedAt });
    harness
      .callbacks()
      .onPropertyUpdate({ name: "vo-configured", value: true, observedAt: observedAt + 1 });
    harness
      .callbacks()
      .onPropertyUpdate({ name: "time-pos", value: positionSeconds, observedAt: observedAt + 2 });
  }

  async function createAvsyncSession(
    harness: ReturnType<typeof createHarness>,
    options: {
      avsyncRecovery?: boolean;
      live?: boolean;
      startOutput?: boolean;
      onPlaybackEvent?: (event: PlayerPlaybackEvent) => void;
    } = {},
  ) {
    const session = await PersistentMpvSession.create({
      stream: createStream({
        url: `https://video.example/${options.live ? "live" : "vod"}-avsync.m3u8`,
        isLive: options.live === true,
      }),
      options: {
        displayTitle: "Episode 1",
        primarySubtitle: null,
        ...(options.avsyncRecovery !== undefined
          ? { avsyncRecovery: options.avsyncRecovery }
          : null),
        ...(options.onPlaybackEvent ? { onPlaybackEvent: options.onPlaybackEvent } : null),
      },
      // SAFETY: the session reads only these playback-recovery keys in this
      // harness; the rest of the persisted config shape is intentionally absent.
      kitsuneConfig: {
        mpvInProcessStreamReconnect: false,
        mpvInProcessStreamReconnectMaxAttempts: 0,
        mpvKunaiScriptOpts: "",
      } as never,
      onControlReady() {},
      runtime: harness.runtime,
    });
    harness.callbacks().onFileLoaded?.({ observedAt: 1 });
    if (options.startOutput !== false) drivePlaybackOutput(harness);
    await flushAsyncWork();
    return session;
  }

  function seekCommands(harness: ReturnType<typeof createHarness>) {
    return harness.commands.filter((command) => command[0] === "seek");
  }

  test("sustained drift past 300ms across three samples seeks once to the current position", async () => {
    let now = 20_000;
    const harness = createHarness();
    harness.runtime.now = () => now;
    const playbackEvents: PlayerPlaybackEvent[] = [];
    const session = await createAvsyncSession(harness, {
      onPlaybackEvent: (event) => playbackEvents.push(event),
    });
    now = 21_100;
    try {
      harness.callbacks().onPropertyUpdate({ name: "avsync", value: 0.5, observedAt: 21_100 });
      harness.callbacks().onPropertyUpdate({ name: "avsync", value: -0.41, observedAt: 21_200 });
      expect(seekCommands(harness)).toEqual([]);

      harness.callbacks().onPropertyUpdate({ name: "avsync", value: 0.35, observedAt: 21_400 });
      await waitFor(() => seekCommands(harness).length === 1);
      expect(seekCommands(harness)).toEqual([["seek", 100, "absolute"]]);
      expect(playbackEvents).toContainEqual({
        type: "avsync-resync",
        positionSeconds: 100,
        driftSeconds: 0.35,
        attempt: 1,
      });
    } finally {
      harness.endProcess();
      await session.close();
    }
  });

  test("pause, seeking, live playback, and the off switch suppress recovery", async () => {
    for (const scenario of ["paused", "seeking", "live", "off"] as const) {
      let now = 20_000;
      const harness = createHarness();
      harness.runtime.now = () => now;
      const session = await createAvsyncSession(harness, {
        avsyncRecovery: scenario === "off" ? false : undefined,
        live: scenario === "live",
      });
      now = 21_100;
      try {
        if (scenario === "paused") {
          harness.callbacks().onPropertyUpdate({ name: "pause", value: true, observedAt: 4 });
        }
        if (scenario === "seeking") {
          harness.callbacks().onPropertyUpdate({ name: "seeking", value: true, observedAt: 4 });
        }
        for (const observedAt of [21_100, 21_200, 21_400]) {
          harness.callbacks().onPropertyUpdate({ name: "avsync", value: 0.5, observedAt });
        }
        await flushAsyncWork();
        expect(seekCommands(harness)).toEqual([]);
        now += 1;
      } finally {
        harness.endProcess();
        await session.close();
      }
    }
  });

  test("drift returning soon after a resync gives up instead of seek looping", async () => {
    let now = 20_000;
    const harness = createHarness();
    harness.runtime.now = () => now;
    const session = await createAvsyncSession(harness);
    now = 21_100;
    try {
      for (const observedAt of [21_100, 21_200, 21_400]) {
        harness.callbacks().onPropertyUpdate({ name: "avsync", value: 0.5, observedAt });
      }
      await waitFor(() => seekCommands(harness).length === 1);
      await flushAsyncWork();

      now = 22_100;
      for (const observedAt of [22_100, 22_200, 22_400]) {
        harness.callbacks().onPropertyUpdate({ name: "avsync", value: 0.5, observedAt });
      }
      await flushAsyncWork();
      expect(seekCommands(harness)).toHaveLength(1);

      now = 27_100;
      for (const observedAt of [27_100, 27_200, 27_400]) {
        harness.callbacks().onPropertyUpdate({ name: "avsync", value: 0.5, observedAt });
      }
      await flushAsyncWork();
      expect(seekCommands(harness)).toEqual([["seek", 100, "absolute"]]);
    } finally {
      harness.endProcess();
      await session.close();
    }
  });

  test("output-start grace survives a delayed network first frame", async () => {
    let now = 20_000;
    const harness = createHarness();
    harness.runtime.now = () => now;
    const session = await createAvsyncSession(harness, { startOutput: false });
    try {
      // Spawn/episode creation is 1.5 s behind us, but mpv has only now produced
      // output after the slow network startup. The grace must start here.
      now = 21_500;
      drivePlaybackOutput(harness);
      await flushAsyncWork();

      now = 21_600;
      for (const observedAt of [21_600, 21_700, 21_900]) {
        harness.callbacks().onPropertyUpdate({ name: "avsync", value: 0.5, observedAt });
      }
      await flushAsyncWork();
      expect(seekCommands(harness)).toEqual([]);

      now = 22_600;
      for (const observedAt of [22_600, 22_700, 22_900]) {
        harness.callbacks().onPropertyUpdate({ name: "avsync", value: 0.5, observedAt });
      }
      await waitFor(() => seekCommands(harness).length === 1);
      expect(seekCommands(harness)).toEqual([["seek", 100, "absolute"]]);
    } finally {
      harness.endProcess();
      await session.close();
    }
  });

  test("a second play on the reused persistent session restores the recovery budget", async () => {
    let now = 20_000;
    const harness = createHarness();
    harness.runtime.now = () => now;
    const playbackEvents: PlayerPlaybackEvent[] = [];
    const session = await createAvsyncSession(harness, {
      onPlaybackEvent: (event) => playbackEvents.push(event),
    });
    try {
      const drift = (at: number) => {
        for (const observedAt of [at, at + 100, at + 300]) {
          harness.callbacks().onPropertyUpdate({ name: "avsync", value: 0.5, observedAt });
        }
      };

      now = 21_000;
      drift(21_000);
      await waitFor(() => seekCommands(harness).length === 1);
      await flushAsyncWork();
      now = 27_000;
      drift(27_000);
      await waitFor(() => seekCommands(harness).length === 2);
      await flushAsyncWork();
      now = 33_000;
      drift(33_000);
      await flushAsyncWork();
      expect(seekCommands(harness)).toHaveLength(2);
      expect(playbackEvents).toContainEqual({
        type: "avsync-recovery-exhausted",
        reason: "budget-exhausted",
        resyncCount: 2,
      });

      const firstPlayback = session.waitForCurrentPlayback();
      harness.callbacks().onEndFile({ reason: "eof", observedAt: 33_500 });
      await firstPlayback;

      const secondPlayback = session.play(
        createStream({ url: "https://video.example/episode-2.m3u8" }),
        {
          displayTitle: "Episode 2",
          primarySubtitle: null,
          onPlaybackEvent: (event) => playbackEvents.push(event),
        },
      );
      await waitFor(() =>
        harness.commands.some(
          (command) =>
            command[0] === "loadfile" && command[1] === "https://video.example/episode-2.m3u8",
        ),
      );
      harness.callbacks().onFileLoaded?.({ observedAt: 34_000 });
      drivePlaybackOutput(harness, 200, 34_100);
      await flushAsyncWork();

      now = 35_400;
      drift(35_400);
      await waitFor(() => seekCommands(harness).length === 3);
      expect(seekCommands(harness).at(-1)).toEqual(["seek", 200, "absolute"]);
      expect(harness.spawnCount()).toBe(1);
      const resyncEvents = playbackEvents.filter((event) => event.type === "avsync-resync");
      expect(resyncEvents).toHaveLength(3);
      expect(resyncEvents.at(-1)).toMatchObject({ attempt: 1, positionSeconds: 200 });

      harness.callbacks().onEndFile({ reason: "eof", observedAt: 36_000 });
      await secondPlayback;
    } finally {
      harness.endProcess();
      await session.close();
    }
  });

  test("starting core-idle clears stale drift evidence and requires a fresh window", async () => {
    let now = 20_000;
    const harness = createHarness();
    harness.runtime.now = () => now;
    const session = await createAvsyncSession(harness);
    now = 21_100;
    try {
      harness.callbacks().onPropertyUpdate({ name: "avsync", value: 0.5, observedAt: 21_100 });
      harness.callbacks().onPropertyUpdate({ name: "avsync", value: 0.5, observedAt: 21_200 });
      harness.callbacks().onPropertyUpdate({ name: "core-idle", value: true, observedAt: 21_250 });
      harness.callbacks().onPropertyUpdate({ name: "core-idle", value: false, observedAt: 21_300 });

      harness.callbacks().onPropertyUpdate({ name: "avsync", value: 0.5, observedAt: 21_400 });
      await flushAsyncWork();
      expect(seekCommands(harness)).toEqual([]);

      harness.callbacks().onPropertyUpdate({ name: "avsync", value: 0.5, observedAt: 21_500 });
      harness.callbacks().onPropertyUpdate({ name: "avsync", value: 0.5, observedAt: 21_700 });
      await waitFor(() => seekCommands(harness).length === 1);
      expect(seekCommands(harness)).toEqual([["seek", 100, "absolute"]]);
    } finally {
      harness.endProcess();
      await session.close();
    }
  });

  test("zero-position drift never charges the recovery budget before playback can seek", async () => {
    let now = 20_000;
    const harness = createHarness();
    harness.runtime.now = () => now;
    const playbackEvents: PlayerPlaybackEvent[] = [];
    const session = await PersistentMpvSession.create({
      stream: createStream({ url: "https://video.example/zero-position-avsync.m3u8" }),
      options: {
        displayTitle: "Episode 1",
        primarySubtitle: null,
        onPlaybackEvent: (event) => playbackEvents.push(event),
      },
      kitsuneConfig: {
        mpvInProcessStreamReconnect: false,
        mpvInProcessStreamReconnectMaxAttempts: 0,
        mpvKunaiScriptOpts: "",
      } as never,
      onControlReady() {},
      runtime: harness.runtime,
    });
    harness.callbacks().onFileLoaded?.({ observedAt: 1 });
    drivePlaybackOutput(harness, 0);
    await flushAsyncWork();

    try {
      for (const at of [21_000, 27_000]) {
        now = at;
        for (const observedAt of [at, at + 100, at + 300]) {
          harness.callbacks().onPropertyUpdate({ name: "avsync", value: 0.5, observedAt });
        }
        await flushAsyncWork();
      }
      expect(seekCommands(harness)).toEqual([]);
      expect(playbackEvents.filter((event) => event.type === "avsync-resync")).toEqual([]);

      harness.callbacks().onPropertyUpdate({ name: "time-pos", value: 100, observedAt: 32_900 });
      now = 33_000;
      for (const observedAt of [33_000, 33_100, 33_300]) {
        harness.callbacks().onPropertyUpdate({ name: "avsync", value: 0.5, observedAt });
      }
      await waitFor(() => seekCommands(harness).length === 1);
      expect(seekCommands(harness)).toEqual([["seek", 100, "absolute"]]);
      expect(playbackEvents).toContainEqual({
        type: "avsync-resync",
        positionSeconds: 100,
        driftSeconds: 0.5,
        attempt: 1,
      });
    } finally {
      harness.endProcess();
      await session.close();
    }
  });

  test("a non-finite drift sample resets the sustained-drift evidence", async () => {
    let now = 20_000;
    const harness = createHarness();
    harness.runtime.now = () => now;
    const session = await createAvsyncSession(harness);
    now = 21_100;
    try {
      harness.callbacks().onPropertyUpdate({ name: "avsync", value: 0.5, observedAt: 21_100 });
      harness.callbacks().onPropertyUpdate({ name: "avsync", value: 0.5, observedAt: 21_200 });
      harness
        .callbacks()
        .onPropertyUpdate({ name: "avsync", value: "unavailable", observedAt: 21_300 });
      harness.callbacks().onPropertyUpdate({ name: "avsync", value: 0.5, observedAt: 21_400 });
      harness.callbacks().onPropertyUpdate({ name: "avsync", value: 0.5, observedAt: 21_500 });
      await flushAsyncWork();
      expect(seekCommands(harness)).toEqual([]);

      harness.callbacks().onPropertyUpdate({ name: "avsync", value: 0.5, observedAt: 21_600 });
      await flushAsyncWork();
      expect(seekCommands(harness)).toEqual([]);
      harness.callbacks().onPropertyUpdate({ name: "avsync", value: 0.5, observedAt: 21_800 });
      await waitFor(() => seekCommands(harness).length === 1);
    } finally {
      harness.endProcess();
      await session.close();
    }
  });

  test("retired sessions ignore late avsync property events", async () => {
    let now = 20_000;
    const harness = createHarness();
    harness.runtime.now = () => now;
    const session = await createAvsyncSession(harness);
    harness.endProcess();
    await session.close();
    const commandCount = harness.commands.length;

    for (const observedAt of [1_000, 1_100, 1_300]) {
      harness.callbacks().onPropertyUpdate({ name: "avsync", value: 0.5, observedAt });
    }
    await flushAsyncWork();
    expect(harness.commands).toHaveLength(commandCount);
    expect(seekCommands(harness)).toEqual([]);
  });
});

describe("PersistentMpvSession process exit signals", () => {
  test("preserves signalCode when a process crashes with killed=true", async () => {
    let resolveExit!: (code: number) => void;
    let callbacks!: CapturedCallbacks;
    const proc = {
      exited: new Promise<number>((resolve) => {
        resolveExit = resolve;
      }),
      killed: true,
      exitCode: null,
      signalCode: "SIGSEGV",
      kill() {},
    } satisfies ReturnType<PersistentMpvSessionRuntime["spawn"]> & {
      signalCode: NodeJS.Signals | null;
    };
    const runtime: PersistentMpvSessionRuntime = {
      which: () => "/usr/bin/mpv",
      spawn: () => proc,
      waitForIpcEndpoint: async () => true,
      async openIpcSession(options) {
        callbacks = options;
        return {
          async send(command) {
            return { ok: true, command, requestId: 1, response: {} };
          },
          sendUnchecked() {},
          async close() {},
        };
      },
    };
    const session = await PersistentMpvSession.create({
      stream: createStream(),
      options: {
        displayTitle: "Crash test",
        primarySubtitle: null,
        onPlaybackEvent: () => {},
      },
      kitsuneConfig: testDouble<KitsuneConfig>({
        mpvInProcessStreamReconnect: false,
        mpvInProcessStreamReconnectMaxAttempts: 0,
        mpvKunaiScriptOpts: {},
      }),
      onControlReady() {},
      runtime,
    });
    callbacks.onFileLoaded?.({ observedAt: Date.now() });
    resolveExit(139);
    const result = await session.waitForCurrentPlayback();
    expect(result.playerExitSignal).toBe("SIGSEGV");
    await session.close();
  });

  test("does not report SIGTERM when a process exits cleanly with killed=true and signalCode=null", async () => {
    let resolveExit!: (code: number) => void;
    let callbacks!: CapturedCallbacks;
    const proc = {
      exited: new Promise<number>((resolve) => {
        resolveExit = resolve;
      }),
      killed: true,
      exitCode: 0,
      signalCode: null,
      kill() {},
    } satisfies ReturnType<PersistentMpvSessionRuntime["spawn"]> & {
      signalCode: NodeJS.Signals | null;
    };
    const runtime: PersistentMpvSessionRuntime = {
      which: () => "/usr/bin/mpv",
      spawn: () => proc,
      waitForIpcEndpoint: async () => true,
      async openIpcSession(options) {
        callbacks = options;
        return {
          async send(command) {
            return { ok: true, command, requestId: 1, response: {} };
          },
          sendUnchecked() {},
          async close() {},
        };
      },
    };
    const session = await PersistentMpvSession.create({
      stream: createStream(),
      options: {
        displayTitle: "Clean exit test",
        primarySubtitle: null,
        onPlaybackEvent: () => {},
      },
      kitsuneConfig: testDouble<KitsuneConfig>({
        mpvInProcessStreamReconnect: false,
        mpvInProcessStreamReconnectMaxAttempts: 0,
        mpvKunaiScriptOpts: {},
      }),
      onControlReady() {},
      runtime,
    });
    callbacks.onFileLoaded?.({ observedAt: Date.now() });
    resolveExit(0);
    const result = await session.waitForCurrentPlayback();
    expect(result.playerExitSignal).toBeNull();
    expect(result.playerExitedCleanly).toBe(true);
    await session.close();
  });
});

describe("PersistentMpvSession IPC socket drop", () => {
  test("isReusable becomes false when the IPC socket closes while mpv is still alive", async () => {
    const harness = createHarness();
    const session = await PersistentMpvSession.create({
      stream: createStream({ url: "https://video.example/ipc-drop.m3u8" }),
      options: {
        displayTitle: "IPC drop test",
        primarySubtitle: null,
        onPlaybackEvent: () => {},
      },
      kitsuneConfig: testDouble<KitsuneConfig>({
        mpvInProcessStreamReconnect: false,
        mpvInProcessStreamReconnectMaxAttempts: 0,
        mpvKunaiScriptOpts: {},
      }),
      onControlReady() {},
      runtime: harness.runtime,
    });
    try {
      expect(session.isReusable()).toBe(true);
      harness.callbacks().onClose?.("session closed");
      expect(session.isReusable()).toBe(false);
    } finally {
      harness.endProcess();
      await session.close();
    }
  });

  test("closing survives mpv going away on the first goodbye", async () => {
    let closing = false;
    const harness = createHarness({
      beforeSend() {
        if (closing) harness.callbacks().onClose?.("session closed");
      },
    });
    const session = await PersistentMpvSession.create({
      stream: createStream(),
      options: { displayTitle: "Goodbye", primarySubtitle: null, onPlaybackEvent: () => {} },
      kitsuneConfig: testDouble<KitsuneConfig>({
        mpvInProcessStreamReconnect: false,
        mpvInProcessStreamReconnectMaxAttempts: 0,
        mpvKunaiScriptOpts: {},
      }),
      onControlReady() {},
      runtime: harness.runtime,
    });
    closing = true;
    harness.endProcess();
    await session.close();
    expect(harness.commands.at(-1)).toEqual(["quit"]);
    expect(session.isAlive()).toBe(false);
  });
});
