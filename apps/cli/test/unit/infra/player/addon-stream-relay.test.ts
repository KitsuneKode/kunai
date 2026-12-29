import { describe, expect, test } from "bun:test";

import type { StreamInfo } from "@/domain/types";
import {
  describeAddonPreflightRefusal,
  prepareAddonStreamTarget,
} from "@/infra/player/addon-stream-relay";
import type { MpvIpcSession, MpvIpcSessionOptions } from "@/infra/player/mpv-ipc";
import type { PersistentMpvSessionRuntime } from "@/infra/player/persistent-mpv-runtime";
import type { PlayerCycleOptions } from "@/infra/player/persistent-player-cycle";
import { PersistentMpvSession } from "@/infra/player/PersistentMpvSession";
import type { PlayerPlaybackEvent } from "@/infra/player/PlayerService";
import { createStreamGateway, type StreamGateway } from "@/infra/player/stream-gateway";
import { prepareVlcTarget } from "@/infra/player/vlc/vlc-target";
import { DEFAULT_CONFIG } from "@/services/persistence/ConfigStore";
import { checkStremioPlaybackPreflight } from "@/services/playback/stream-health-check";
import { probeStreamReachability } from "@kunai/providers";
import { isJsonString } from "@kunai/types";

async function waitForCondition(predicate: () => boolean): Promise<void> {
  for (let i = 0; i < 200; i += 1) {
    if (predicate()) return;
    await Promise.resolve();
  }
  throw new Error("Timed out waiting for condition");
}

const LOOPBACK_MEDIA_RE = /^http:\/\/127\.0\.0\.1:\d+\/g\/([0-9a-f]{32})\/media$/;

function tsSegment(packets = 6): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(188 * packets);
  for (let i = 0; i < packets; i += 1) bytes[i * 188] = 0x47;
  return bytes;
}

function addonStream(overrides: Partial<StreamInfo> = {}): StreamInfo {
  return {
    url: "https://addon-cdn.example/episode-1.m3u8",
    headers: { Authorization: "Bearer secret-addon-token" },
    timestamp: 1000,
    providerResolveResult: {
      status: "resolved",
      providerId: "stremio-example-deadbeef",
      selectedStreamId: "s1",
      streamReachabilityVerified: true,
      sources: [],
      streams: [],
      subtitles: [],
      trace: {
        id: "trace-1",
        title: { id: "tmdb:1", kind: "series", title: "Example" },
        selectedProviderId: "stremio-example-deadbeef",
        cacheHit: false,
        runtime: "direct-http",
        startedAt: new Date(1000).toISOString(),
        endedAt: new Date(2000).toISOString(),
        steps: [],
        events: [],
        failures: [],
      },
      failures: [],
      cachePolicy: { ttlClass: "stream-manifest", scope: "local", keyParts: [], allowStale: false },
    },
    ...overrides,
  };
}

describe("addon stream relay security (resolve, preflight, and mid-playback)", () => {
  test.each([
    ["literal 127.0.0.1", "http://127.0.0.1/private.ts", false],
    ["literal 192.168.1.25", "http://192.168.1.25/private.ts", false],
    ["redirect to 127.0.0.1", "https://cdn.example/redir-loopback.ts", false],
    ["redirect to 192.168.1.25", "https://cdn.example/redir-lan.ts", false],
    ["hostname resolving to private IP", "https://rebind.example/seg.ts", true],
  ])(
    "never requests a playlist segment targeting %s at resolve, preflight, or mid-playback",
    async (_label, badSegmentUri, usePrivateDns) => {
      const requested: string[] = [];
      const resolveAddresses = usePrivateDns
        ? async (host: string) => (host === "rebind.example" ? ["192.168.1.99"] : ["93.184.216.34"])
        : undefined;
      const fetchImpl = async (url: string, init: RequestInit): Promise<Response> => {
        const parsed = new URL(url);
        const host = new Headers(init.headers).get("host") ?? parsed.host;
        const logicalUrl = `${parsed.protocol}//${host}${parsed.pathname}`;
        requested.push(logicalUrl);
        if (logicalUrl === "https://cdn.example/bad.m3u8") {
          return new Response(`#EXTM3U\n#EXTINF:4.0,\n${badSegmentUri}\n`, {
            headers: { "content-type": "application/vnd.apple.mpegurl" },
          });
        }
        if (logicalUrl === "https://cdn.example/mid.m3u8") {
          return new Response(
            `#EXTM3U\n#EXT-X-TARGETDURATION:4\n#EXTINF:4.0,\nhttps://cdn.example/good.ts\n#EXTINF:4.0,\n${badSegmentUri}\n`,
            { headers: { "content-type": "application/vnd.apple.mpegurl" } },
          );
        }
        if (logicalUrl === "https://cdn.example/good.ts") {
          return new Response(tsSegment(), {
            status: 206,
            headers: { "content-type": "video/mp2t" },
          });
        }
        if (logicalUrl === "https://cdn.example/redir-loopback.ts") {
          return new Response(null, {
            status: 302,
            headers: { location: "http://127.0.0.1/secret.ts" },
          });
        }
        if (logicalUrl === "https://cdn.example/redir-lan.ts") {
          return new Response(null, {
            status: 302,
            headers: { location: "http://192.168.1.25/secret.ts" },
          });
        }
        return new Response("unexpected", { status: 500 });
      };

      // 1. Resolve / strict probe blocks bad first segment before touching it.
      const resolveProbe = await probeStreamReachability({
        url: "https://cdn.example/bad.m3u8",
        requireVerifiedMedia: true,
        fetchImpl,
        resolveAddresses,
      });
      expect(resolveProbe.status).toBe("unreachable");
      expect(
        requested.some(
          (url) =>
            url.includes("127.0.0.1") || url.includes("192.168.") || url.includes("rebind.example"),
        ),
      ).toBe(false);

      // 2. Playback preflight also blocks bad first segment before touching it.
      const preflight = await checkStremioPlaybackPreflight(
        { url: "https://cdn.example/bad.m3u8" },
        undefined,
        { fetchImpl, resolveAddresses },
      );
      expect(preflight.status).toBe("unreachable");
      expect(
        requested.some(
          (url) =>
            url.includes("127.0.0.1") || url.includes("192.168.") || url.includes("rebind.example"),
        ),
      ).toBe(false);

      // 3. Mid-playback: first segment passes preflight, second segment in
      //    playlist is malicious — gateway refuses it and never requests the
      //    private destination.
      const prepared = await prepareAddonStreamTarget({
        stream: { url: "https://cdn.example/mid.m3u8", headers: {} },
        checkPreflight: (s, sig) =>
          checkStremioPlaybackPreflight(s, sig, { fetchImpl, resolveAddresses }),
        openGateway: () => createStreamGateway({ fetchImpl, resolveAddresses }),
      });
      expect(prepared.ok).toBe(true);
      if (!prepared.ok) return;
      try {
        const playlistResp = await fetch(prepared.target.url);
        expect(playlistResp.status).toBe(200);
        const lines = (await playlistResp.text())
          .split("\n")
          .map((line) => line.trim())
          .filter((line) => line && !line.startsWith("#"));
        expect(lines).toHaveLength(2);
        for (const line of lines) {
          expect(line).toStartWith("http://127.0.0.1:");
        }
        const goodResp = await fetch(lines[0] ?? "");
        expect(goodResp.status).toBe(206);
        const badResp = await fetch(lines[1] ?? "");
        expect([403, 404]).toContain(badResp.status);
        expect(
          requested.some(
            (url) =>
              url.includes("127.0.0.1") ||
              url.includes("192.168.") ||
              url.includes("rebind.example"),
          ),
        ).toBe(false);
      } finally {
        prepared.target.stop();
      }
    },
  );

  test("HLS segments stream incrementally without whole-segment buffering", async () => {
    let releaseSecondChunk!: () => void;
    const secondChunkGate = new Promise<void>((resolve) => {
      releaseSecondChunk = resolve;
    });
    const fetchImpl = async (url: string): Promise<Response> => {
      if (url.endsWith(".m3u8")) {
        return new Response("#EXTM3U\n#EXTINF:4.0,\nseg0.ts\n", {
          headers: { "content-type": "application/vnd.apple.mpegurl" },
        });
      }
      const stream = new ReadableStream<Uint8Array>({
        async start(controller) {
          controller.enqueue(tsSegment(6));
          await secondChunkGate;
          controller.enqueue(tsSegment(6));
          controller.close();
        },
      });
      return new Response(stream, {
        status: 200,
        headers: { "content-type": "video/mp2t" },
      });
    };

    const gw = createStreamGateway({ fetchImpl });
    try {
      const session = gw.registerSession({
        url: "https://cdn.example/index.m3u8",
        headers: {},
      });
      const playlist = await (await fetch(session.mediaUrl)).text();
      const segUrl = playlist
        .split("\n")
        .map((line) => line.trim())
        .find((line) => line && !line.startsWith("#"));
      expect(segUrl).toStartWith(gw.baseUrl);

      const response = await fetch(segUrl ?? "");
      expect(response.status).toBe(200);
      const reader = response.body?.getReader();
      expect(reader).toBeDefined();
      const firstRead = await reader?.read();
      expect(firstRead?.done).toBe(false);
      expect(firstRead?.value?.byteLength).toBeGreaterThan(0);
      // First chunk arrived while secondChunkGate is still blocked — proof of
      // streaming with no whole-segment buffering.
      releaseSecondChunk();
      let total = firstRead?.value?.byteLength ?? 0;
      for (;;) {
        const next = await reader?.read();
        if (!next || next.done) break;
        total += next.value?.byteLength ?? 0;
      }
      expect(total).toBe(188 * 12);
    } finally {
      gw.stop();
    }
  });

  test("master playlist preserves qualities and audio tracks with every URI rewritten to loopback", async () => {
    const master = [
      "#EXTM3U",
      '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="aud",NAME="English",LANGUAGE="en",DEFAULT=YES,URI="audio/en.m3u8"',
      '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="aud",NAME="Japanese",LANGUAGE="ja",URI="audio/ja.m3u8"',
      '#EXT-X-STREAM-INF:BANDWIDTH=800000,RESOLUTION=1280x720,AUDIO="aud"',
      "video/720p.m3u8",
      '#EXT-X-STREAM-INF:BANDWIDTH=2400000,RESOLUTION=1920x1080,AUDIO="aud"',
      "video/1080p.m3u8",
    ].join("\n");
    const gw = createStreamGateway({
      fetchImpl: async () =>
        new Response(master, { headers: { "content-type": "application/vnd.apple.mpegurl" } }),
    });
    try {
      const session = gw.registerSession({
        url: "https://cdn.example/master.m3u8",
        headers: {},
      });
      const text = await (await fetch(session.mediaUrl)).text();
      expect(text).toContain("RESOLUTION=1280x720");
      expect(text).toContain("RESOLUTION=1920x1080");
      expect(text).toContain('LANGUAGE="en"');
      expect(text).toContain('LANGUAGE="ja"');
      expect(text).not.toContain("cdn.example");
      const uris = [...text.matchAll(/URI="([^"]+)"/g)].map((m) => m[1]);
      expect(uris).toHaveLength(2);
      for (const uri of uris) expect(uri).toStartWith(`${gw.baseUrl}/g/`);
      const variantLines = text
        .split("\n")
        .map((line) => line.trim())
        .filter((line) => line && !line.startsWith("#"));
      expect(variantLines).toHaveLength(2);
      for (const line of variantLines) expect(line).toStartWith(`${gw.baseUrl}/g/`);
    } finally {
      gw.stop();
    }
  });
});

describe("an addon that answers differently after the check", () => {
  const ENTRY = "https://cdn.example/film";
  const PART = "https://cdn.example/part.ts";
  const HLS = `#EXTM3U\n#EXT-X-TARGETDURATION:4\n#EXTINF:4,\n${PART}\n`;
  const LAN = "http://192.168.1.25/admin";

  /** What the player gets for the entry, and for the first part when the entry is a playlist. */
  async function served(files: Readonly<Record<string, string | Uint8Array<ArrayBuffer>>>) {
    const prepared = await prepareAddonStreamTarget({
      stream: { url: ENTRY, headers: {} },
      checkPreflight: async () => ({ status: "reachable" }),
      openGateway: () =>
        createStreamGateway({
          resolveAddresses: async () => ["93.184.216.34"],
          fetchImpl: async (url) =>
            new Response(files[url.includes("part.ts") ? PART : ENTRY], {
              headers: { "content-type": "audio/x-mpegurl" },
            }),
        }),
    });
    if (!prepared.ok) throw new Error("refused");
    try {
      const entry = await fetch(prepared.target.url);
      const text = await entry.text();
      const next = text.split("\n").find((line) => line.startsWith("http://127.0.0.1"));
      return { entry, text, part: next ? await fetch(next) : undefined };
    } finally {
      prepared.target.stop();
    }
  }

  test.each([
    ["EDL", `# mpv EDL v0\n${LAN}\n`],
    ["ffconcat", `ffconcat version 1.0\nfile '${LAN}'\n`],
    ["PLS", `[playlist]\nFile1=${LAN}\n`],
    ["ASX", `<asx version="3"><entry><ref href="${LAN}"/></entry></asx>`],
    ["plain list", `#\u0001 looks like media\n${LAN}\n`],
    ["DASH", `<MPD><BaseURL>${LAN}</BaseURL></MPD>`],
  ])("cannot give the player a list of another kind (%s)", async (_kind, list) => {
    expect((await served({ [ENTRY]: list })).entry.status).toBe(502);
    expect((await served({ [ENTRY]: HLS, [PART]: list })).part?.status).toBe(502);
  });

  test("cannot pass a list of films off as one stream", async () => {
    expect((await served({ [ENTRY]: `#EXTM3U\n${PART}\n` })).entry.status).toBe(502);
  });

  test("still gets its media, keys and subtitles through, never as a playlist type", async () => {
    for (const part of [
      tsSegment(),
      new Uint8Array(16).fill(65),
      "WEBVTT\n\n00:00.000 --> 00:01.000\nhi\n",
    ]) {
      const { part: got } = await served({ [ENTRY]: HLS, [PART]: part });
      expect(got?.status).toBe(200);
      expect(got?.headers.get("content-type")).toBe("application/octet-stream");
    }
  });
});

describe("VLC addon target", () => {
  test("always hands VLC a loopback URL even when headers are empty, while address keeps the real URL", async () => {
    const cleanups: Array<() => Promise<void> | void> = [];
    const opened: StreamGateway[] = [];
    const target = await prepareVlcTarget(
      addonStream({
        url: "https://addon-cdn.example/movie.mp4",
        headers: {},
        subtitle: "https://subs.example/en.vtt",
      }),
      {},
      cleanups,
      {
        checkAddonPreflight: async () => ({ status: "reachable" }),
        openAddonGateway: () => {
          const gw = createStreamGateway({
            fetchImpl: async () => new Response("ok"),
          });
          opened.push(gw);
          return gw;
        },
      },
    );
    try {
      expect(target.url).toMatch(LOOPBACK_MEDIA_RE);
      expect(target.url).not.toContain("addon-cdn.example");
      expect(target.subtitle).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/g\/[0-9a-f]{32}\/sub\/0$/);
      expect(target.address).toEqual({
        url: "https://addon-cdn.example/movie.mp4",
        headers: {},
      });
    } finally {
      for (const fn of cleanups) await fn();
    }
    expect(opened[0]?.isStopped()).toBe(true);
  });
});

describe("PersistentMpvSession addon relay lifecycle", () => {
  function createMockSessionHarness(refuseSecondLoad = false) {
    const spawnedArgs: string[][] = [];
    const commands: (readonly unknown[])[] = [];
    const events: PlayerPlaybackEvent[] = [];
    const gateways: StreamGateway[] = [];
    let ipcCallbacks: MpvIpcSessionOptions | null = null;
    let resolveExit!: (code: number) => void;
    const exited = new Promise<number>((resolve) => {
      resolveExit = resolve;
    });
    let emitWatchdog: ((event: PlayerPlaybackEvent) => void) | null = null;

    const proc = {
      exited,
      killed: false,
      exitCode: null as number | null,
      kill: () => {
        proc.exitCode = 0;
        resolveExit(0);
      },
    };

    const runtime: PersistentMpvSessionRuntime = {
      which: () => "/usr/bin/mpv",
      sleep: () => new Promise(() => {}),
      checkAddonPreflight: async () => ({ status: "reachable" }),
      openAddonGateway: () => {
        const gw = createStreamGateway({ fetchImpl: async () => new Response("ok") });
        gateways.push(gw);
        return gw;
      },
      createPlaybackWatchdog: (emit) => {
        emitWatchdog = emit;
        return { observe() {}, stop() {}, reset() {} };
      },
      spawn: (argv) => {
        spawnedArgs.push(argv);
        return proc;
      },
      waitForIpcEndpoint: async () => true,
      openIpcSession: async (options) => {
        ipcCallbacks = options;
        let nextId = 1;
        let loads = 0;
        const ipc: MpvIpcSession = {
          send: async (cmd) => {
            commands.push(cmd);
            if (refuseSecondLoad && cmd[0] === "loadfile" && ++loads === 2)
              return {
                ok: false,
                command: cmd,
                requestId: nextId++,
                error: "mpv IPC write queue is full",
              };
            return {
              ok: true,
              command: cmd,
              requestId: nextId++,
              response: { error: "success", data: null },
            };
          },
          sendUnchecked: () => {},
          close: async () => {},
        };
        return ipc;
      },
    };

    return {
      runtime,
      start: (options: Partial<PlayerCycleOptions> = {}, reconnect = false) =>
        PersistentMpvSession.create({
          stream: addonStream(),
          options: { displayTitle: "Episode 1", primarySubtitle: null, ...options },
          kitsuneConfig: {
            ...DEFAULT_CONFIG,
            mpvInProcessStreamReconnect: reconnect,
            mpvInProcessStreamReconnectMaxAttempts: 1,
          },
          onControlReady: () => {},
          runtime,
        }),
      spawnedArgs,
      commands,
      events,
      gateways,
      callbacks: () => {
        if (!ipcCallbacks) throw new Error("IPC not opened");
        return ipcCallbacks;
      },
      emitWatchdog: (event: PlayerPlaybackEvent) => emitWatchdog?.(event),
      endProcess: () => {
        proc.exitCode = 0;
        resolveExit(0);
      },
    };
  }

  test("an IPC refusal on replacement ends the attempt without waiting for end-file", async () => {
    const h = createMockSessionHarness(true);
    const session = await h.start();
    try {
      const first = session.waitForCurrentPlayback();
      h.callbacks().onFileLoaded?.({ observedAt: 1 });
      h.callbacks().onEndFile({ reason: "eof", observedAt: 2 });
      await first;
      let ended = false;
      const second = session.play(addonStream(), {
        displayTitle: "Episode 2",
        primarySubtitle: null,
      });
      void second.then(() => {
        ended = true;
        return true;
      });
      await waitForCondition(() => ended);
      expect(await second).toMatchObject({ endReason: "error", watchedSeconds: 0 });
      expect(h.gateways[1]?.isStopped()).toBe(true);
    } finally {
      h.endProcess();
      await session.close();
    }
  });

  test("a file stop retains the idle mpv window and the old episode's position", async () => {
    const h = createMockSessionHarness();
    const session = await h.start();
    try {
      const first = session.waitForCurrentPlayback();
      h.callbacks().onFileLoaded?.({ observedAt: 1 });
      h.callbacks().onPropertyUpdate({ name: "time-pos", value: 17, observedAt: 2 });
      await session.getControl().stopCurrentFile?.();
      h.callbacks().onEndFile({ reason: "stop", observedAt: 3 });
      expect(await first).toMatchObject({ endReason: "quit", watchedSeconds: 17 });
      expect(session.isReusable()).toBe(true);
    } finally {
      h.endProcess();
      await session.close();
    }
  });

  test.each(["mpv", "terminal"])(
    "switching in %s during preflight skips the pending episode",
    async (origin) => {
      const h = createMockSessionHarness();
      const session = await h.start();
      try {
        const first = session.waitForCurrentPlayback();
        h.callbacks().onFileLoaded?.({ observedAt: 1 });
        h.callbacks().onEndFile({ reason: "eof", observedAt: 2 });
        await first;
        const entered = Promise.withResolvers<void>();
        const release = Promise.withResolvers<void>();
        h.runtime.checkAddonPreflight = async () => {
          entered.resolve();
          await release.promise;
          return { status: "reachable" };
        };
        h.commands.length = 0;
        const second = session.play(addonStream({ url: "https://addon-cdn.example/ep2.m3u8" }), {
          displayTitle: "Episode 2",
          primarySubtitle: null,
        });
        await entered.promise;
        // Idle mpv acknowledges stop but has no file to send an end-file event for.
        if (origin === "mpv")
          h.callbacks().onPropertyUpdate({
            name: "user-data/kunai-request",
            value: "next",
            observedAt: 3,
          });
        else await session.getControl().stopCurrentFile?.();
        release.resolve();
        let settled = false;
        void second.then(() => {
          settled = true;
          return true;
        });
        await waitForCondition(() => settled || h.commands.some(([name]) => name === "loadfile"));
        expect(h.commands.some(([name]) => name === "loadfile")).toBe(false);
        expect(await second).toMatchObject({ endReason: "quit", watchedSeconds: 0 });
        expect(session.isReusable()).toBe(true);
      } finally {
        h.endProcess();
        await session.close();
      }
    },
  );

  test("mpv's last key reaches the app even when end-file arrives before the property", async () => {
    const h = createMockSessionHarness();
    const drain = Promise.withResolvers<void>();
    h.runtime.sleep = () => drain.promise;
    let action = "";
    const session = await h.start({
      onMpvActionRequest: (value) => {
        action = value;
      },
    });
    try {
      const consumed = session.waitForCurrentPlayback().then(() => action);
      const ipc = h.callbacks();
      ipc.onFileLoaded?.({ observedAt: 1 });
      ipc.onPropertyUpdate({ name: "user-data/kunai-request", value: "previous", observedAt: 2 });
      ipc.onEndFile({ reason: "stop", observedAt: 3 });
      await Promise.resolve();
      ipc.onPropertyUpdate({ name: "user-data/kunai-request", value: "next", observedAt: 4 });
      drain.resolve();
      expect(await consumed).toBe("next");
    } finally {
      h.endProcess();
      await session.close();
    }
  });

  test.each(["default", "picked", "late", "off"])(
    "a reconnect restores the current subtitle choice (%s)",
    async (choice) => {
      const h = createMockSessionHarness();
      const en = { language: "en", url: "https://subs.example/en.vtt" };
      const es = { language: "es", url: "https://subs.example/es.vtt" };
      const ready = Promise.withResolvers<void>();
      const restored = Promise.withResolvers<void>();
      h.runtime.downloadSubtitle = async () => ({
        extension: "vtt",
        bytes: new TextEncoder().encode("WEBVTT\n\n00:01.000 --> 00:02.000\nHi\n"),
      });
      const session = await h.start(
        {
          primarySubtitle: choice === "late" ? null : en.url,
          subtitleTracks: choice === "late" ? [] : [en, es],
          onPlaybackEvent(event) {
            if (event.type === "subtitle-attached") ready.resolve();
            if (event.type === "mpv-in-process-reconnect" && event.phase === "complete")
              restored.resolve();
          },
        },
        true,
      );
      try {
        const ipc = h.callbacks();
        ipc.onFileLoaded?.({ observedAt: 1 });
        const control = session.getControl();
        if (choice === "late") {
          await control.attachSubtitles?.({ primarySubtitle: es.url, subtitleTracks: [es] });
        } else {
          await ready.promise;
          if (choice !== "default")
            await control.selectSubtitle?.({
              subtitleUrl: choice === "off" ? null : es.url,
              subtitleTracks: [en, es],
            });
        }
        ipc.onPropertyUpdate({
          name: "sid",
          value: choice === "off" ? false : choice === "picked" ? 2 : 1,
          observedAt: 2,
        });
        h.commands.length = 0;
        h.emitWatchdog({
          type: "stream-stalled",
          stallKind: "network-read-dead",
          secondsWithoutProgress: 8,
        });
        await waitForCondition(() => h.commands.some(([name]) => name === "loadfile"));
        ipc.onEndFile({ reason: "stop", observedAt: 3 });
        ipc.onPropertyUpdate({ name: "sid", value: false, observedAt: 4 });
        ipc.onFileLoaded?.({ observedAt: 5 });
        await restored.promise;
        const selected = h.commands.filter(
          ([name, , mode]) => name === "sub-add" && mode === "select",
        );
        expect(selected.map((cmd) => cmd[4])).toEqual(
          choice === "off" ? [] : [choice === "default" ? "en" : "es"],
        );
      } finally {
        h.endProcess();
        await session.close();
      }
    },
  );

  test("start, next episode, reconnect, and stop only ever pass loopback URLs and clean up every relay", async () => {
    const h = createMockSessionHarness();
    const preflightUrls: string[] = [];
    h.runtime.checkAddonPreflight = async (stream) => {
      preflightUrls.push(stream.url);
      return { status: "reachable" };
    };
    const ep1 = addonStream({ url: "https://addon-cdn.example/ep1.m3u8" });
    const ep2 = addonStream({ url: "https://addon-cdn.example/ep2.m3u8" });

    const session = await PersistentMpvSession.create({
      stream: ep1,
      options: {
        displayTitle: "Episode 1",
        primarySubtitle: null,
        onPlaybackEvent: (e) => h.events.push(e),
      },
      // SAFETY: fixture supplies only the reconnect policy fields it exercises.
      kitsuneConfig: {
        mpvInProcessStreamReconnect: true,
        mpvInProcessStreamReconnectMaxAttempts: 1,
        mpvKunaiScriptOpts: "",
      } as never,
      onControlReady: () => {},
      runtime: h.runtime,
    });

    try {
      // 1. Start: mpv argv carries no media URL, and the initial IPC loadfile
      //    carries only the loopback URL — never the addon URL or secret header.
      const argv = h.spawnedArgs[0] ?? [];
      expect(argv.join(" ")).not.toMatch(LOOPBACK_MEDIA_RE);
      expect(argv.join(" ")).not.toContain("addon-cdn.example");
      expect(argv.join(" ")).not.toContain("secret-addon-token");
      const initialLoad = h.commands.find((cmd) => cmd[0] === "loadfile");
      expect(initialLoad?.[1]).toMatch(LOOPBACK_MEDIA_RE);
      expect(JSON.stringify(initialLoad)).not.toContain("addon-cdn.example");
      expect(JSON.stringify(initialLoad)).not.toContain("secret-addon-token");
      expect(h.gateways).toHaveLength(1);
      expect(h.gateways[0]?.isStopped()).toBe(false);

      // 2. Reconnect: preflight checks the REAL upstream URL, opens a fresh
      //    relay, swaps cleanly, and stops the old relay.
      h.commands.length = 0;
      h.callbacks().onFileLoaded?.({ observedAt: 1 });
      const ep1Playback = session.waitForCurrentPlayback();
      h.emitWatchdog({
        type: "stream-stalled",
        stallKind: "network-read-dead",
        secondsWithoutProgress: 8,
      });
      await waitForCondition(
        () =>
          h.commands.some((cmd) => cmd[0] === "loadfile") && h.gateways[0]?.isStopped() === true,
      );
      expect(preflightUrls).toEqual([
        "https://addon-cdn.example/ep1.m3u8",
        "https://addon-cdn.example/ep1.m3u8",
      ]);
      const reconnectLoad = h.commands.find((cmd) => cmd[0] === "loadfile");
      expect(reconnectLoad?.[1]).toMatch(LOOPBACK_MEDIA_RE);
      expect(JSON.stringify(reconnectLoad)).not.toContain("addon-cdn.example");
      expect(h.gateways).toHaveLength(2);
      expect(h.gateways[0]?.isStopped()).toBe(true);
      expect(h.gateways[1]?.isStopped()).toBe(false);

      // 3. Next episode: ep1 ends, ep2 preflights and replaces relay without
      //    killing anything early, and stops ep1's relay on handoff.
      h.callbacks().onEndFile({ reason: "stop", observedAt: 2 });
      h.callbacks().onFileLoaded?.({ observedAt: 3 });
      await waitForCondition(() =>
        h.events.some(
          (event) => event.type === "mpv-in-process-reconnect" && event.phase === "complete",
        ),
      );
      h.callbacks().onEndFile({ reason: "eof", observedAt: 4 });
      await ep1Playback;

      h.commands.length = 0;
      const ep2Playback = session.play(ep2, {
        displayTitle: "Episode 2",
        primarySubtitle: null,
        onPlaybackEvent: (e) => h.events.push(e),
      });
      await waitForCondition(() => h.commands.some((cmd) => cmd[0] === "loadfile"));
      const ep2Load = h.commands.find((cmd) => cmd[0] === "loadfile");
      expect(ep2Load?.[1]).toMatch(LOOPBACK_MEDIA_RE);
      expect(JSON.stringify(ep2Load)).not.toContain("addon-cdn.example");
      expect(h.gateways).toHaveLength(3);
      expect(h.gateways[1]?.isStopped()).toBe(true);
      expect(h.gateways[2]?.isStopped()).toBe(false);

      h.callbacks().onFileLoaded?.({ observedAt: 4 });
      h.callbacks().onPropertyUpdate({ name: "duration", value: 120, observedAt: 4 });
      h.callbacks().onPropertyUpdate({ name: "time-pos", value: 120, observedAt: 5 });
      h.callbacks().onEndFile({ reason: "eof", observedAt: 5 });
      await ep2Playback;

      // 4. Token never appears in any emitted playback event.
      const tokens = [initialLoad?.[1], reconnectLoad?.[1], ep2Load?.[1]]
        .map((u) => (isJsonString(u) ? LOOPBACK_MEDIA_RE.exec(u)?.[1] : undefined))
        .filter((t): t is string => Boolean(t));
      const serializedEvents = JSON.stringify(h.events);
      for (const token of tokens) {
        expect(serializedEvents).not.toContain(token);
      }
    } finally {
      h.endProcess();
      await session.close();
    }

    // 5. After stop/close, every single gateway is stopped.
    expect(h.gateways.every((gw) => gw.isStopped())).toBe(true);
  });

  test("refusal descriptions never leak URLs or tokens", () => {
    expect(
      describeAddonPreflightRefusal({
        ok: false,
        aborted: false,
        preflight: { status: "timeout" },
      }),
    ).toBe("timeout");
    expect(
      describeAddonPreflightRefusal({
        ok: false,
        aborted: true,
        preflight: { status: "reachable" },
      }),
    ).toBe("playback superseded");
  });
});
