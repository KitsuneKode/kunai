import { afterEach, describe, expect, test } from "bun:test";
import { readFile } from "node:fs/promises";

import { orderFallbackProviders } from "@/app/playback/playback-provider-fallback";
import type { EpisodeInfo, StreamInfo, TitleInfo } from "@/domain/types";
import type { CacheStore } from "@/services/persistence/CacheStore";
import { materializeHlsManifestForPlayback } from "@/services/playback/hls-manifest-materializer";
import { PlaybackResolveService } from "@/services/playback/PlaybackResolveService";
import { resolveEffectiveProviderHealth } from "@/services/playback/provider-health-policy";
import {
  forgetPublishedCheckForTest,
  loadPublishedCheck,
  peekPublishedCheck,
} from "@/services/playback/published-check";
import { recordPlaybackStreamOutcome } from "@/services/playback/record-source-outcome";
import { createProviderEngine, defineProviderManifest, type CoreProviderModule } from "@kunai/core";
import { inspectPlaybackPlaylist, resolveDirectStreamSource } from "@kunai/providers";
import { ProviderHttpError, type ProviderHealth, type ProviderId } from "@kunai/types";

const TITLE: TitleInfo = { id: "438631", name: "Dune", type: "movie", year: "2021" };
const EPISODE: EpisodeInfo = { season: 1, episode: 1 };

/** Valid 10-packet MPEG-TS payload (188-byte sync cadence, >1 KiB) for real verifyCandidateStream. */
function fakeTsSegmentBytes(): Uint8Array {
  const bytes = new Uint8Array(188 * 8);
  for (let packet = 0; packet < 8; packet += 1) {
    bytes[packet * 188] = 0x47;
  }
  return bytes;
}

const VALID_PLAYLIST = "#EXTM3U\n#EXT-X-TARGETDURATION:6\n#EXTINF:6.0,\nseg0.ts\n#EXT-X-ENDLIST\n";

type FakeSiteRoute = {
  readonly apiUrl: string;
  readonly streamUrl: string;
  readonly segmentStatus?: number;
};

/**
 * Fake HTTP transport implementing a real provider API + HLS playlist + MPEG-TS
 * segment host, so `resolveDirectStreamSource` runs the real `verifyCandidateStream`
 * gate without any live network.
 */
function createFakeSitesFetch(sites: Readonly<Record<string, FakeSiteRoute>>) {
  const hits: string[] = [];
  const fetchImpl = async (input: string | URL | Request): Promise<Response> => {
    const url = input instanceof Request ? input.url : String(input);
    hits.push(url);
    for (const site of Object.values(sites)) {
      if (url === site.apiUrl) {
        return new Response(JSON.stringify({ url: site.streamUrl }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      if (url === site.streamUrl) {
        return new Response(VALID_PLAYLIST, {
          status: 200,
          headers: { "content-type": "application/vnd.apple.mpegurl" },
        });
      }
      if (url === new URL("seg0.ts", site.streamUrl).href) {
        const status = site.segmentStatus ?? 200;
        if (status >= 400) return new Response("denied", { status });
        return new Response(fakeTsSegmentBytes(), {
          status: 206,
          headers: { "content-type": "video/mp2t" },
        });
      }
    }
    return new Response("not found", { status: 404 });
  };
  return { fetchImpl, hits };
}

function createFakeSiteModule(id: string, route: FakeSiteRoute): CoreProviderModule {
  return {
    providerId: id,
    manifest: defineProviderManifest({
      id,
      displayName: id,
      description: "Fake site",
      domain: new URL(route.apiUrl).hostname,
      recommended: true,
      mediaKinds: ["movie", "series"],
      capabilities: ["source-resolve"],
      runtimePorts: [
        {
          runtime: "direct-http",
          operations: ["resolve-stream"],
          browserSafe: false,
          relaySafe: false,
          localOnly: true,
        },
      ],
      cachePolicy: {
        ttlClass: "stream-manifest",
        scope: "local",
        keyParts: ["provider", id, "media-kind", "title", "season", "episode"],
      },
      browserSafe: false,
      relaySafe: false,
    }),
    resolve(input, context) {
      return resolveDirectStreamSource({
        providerId: id,
        host: new URL(route.apiUrl).hostname,
        label: id,
        input,
        context,
        resolveGateProbe: true,
        async fetchPayload({ context: ctx }) {
          const fetcher = ctx.fetch?.fetch ?? fetch;
          const res = await fetcher(route.apiUrl, { signal: ctx.signal });
          if (!res.ok) return null;
          const json = (await res.json()) as { url?: string };
          return json.url ? { streams: [{ url: json.url, qualityHint: "1080p" }] } : null;
        },
      });
    },
  };
}

function createMemoryCache(): CacheStore {
  const map = new Map<string, StreamInfo>();
  return {
    get: async (key) => map.get(key) ?? null,
    set: async (key, value) => {
      map.set(key, value);
    },
    delete: async (key) => {
      map.delete(key);
    },
    clear: async () => {
      map.clear();
    },
    prune: async () => {},
    ttl: 60_000,
  };
}

function createHealthStore(initial: readonly ProviderHealth[] = []) {
  const map = new Map<ProviderId, ProviderHealth>(initial.map((row) => [row.providerId, row]));
  return {
    get: (id: ProviderId) => map.get(id),
    set: (row: ProviderHealth) => {
      map.set(row.providerId, row);
    },
  };
}

afterEach(forgetPublishedCheckForTest);

describe("source resilience behaviour (fake sites + real verifyCandidateStream)", () => {
  test("blocked dead stream URL falls through to a working backup fake site instead of returning null", async () => {
    const sites = {
      "site-a": {
        apiUrl: "https://api-a.invalid/movie/438631",
        streamUrl: "https://cdn-a.invalid/placeholder/master.m3u8",
      },
      "site-b": {
        apiUrl: "https://api-b.invalid/movie/438631",
        streamUrl: "https://cdn-b.invalid/real/master.m3u8",
      },
    } as const;
    const { fetchImpl } = createFakeSitesFetch(sites);
    const engine = createProviderEngine({
      modules: [
        createFakeSiteModule("site-a", sites["site-a"]),
        createFakeSiteModule("site-b", sites["site-b"]),
      ],
      fetch: { runtime: "direct-http", fetch: fetchImpl, probeFetch: fetchImpl },
      maxAttempts: 2,
      retryDelayMs: 0,
    });
    const service = new PlaybackResolveService({
      engine,
      cacheStore: createMemoryCache(),
    });

    // Site A already returned a placeholder/dead URL that failed in mpv and was
    // recorded in blockedStreamUrls. Re-resolving must move on to Site B.
    const resolved = await service.resolve({
      title: TITLE,
      episode: EPISODE,
      mode: "series",
      providerId: "site-a",
      audioPreference: "original",
      subtitlePreference: "none",
      blockedStreamUrls: [sites["site-a"].streamUrl],
      signal: new AbortController().signal,
    });

    expect(resolved.providerId).toBe("site-b");
    expect(resolved.stream?.url).toBe(sites["site-b"].streamUrl);
    expect(resolved.stream?.providerResolveResult?.streamReachabilityVerified).toBe(true);
  });

  test("repeated player-side failures demote a fake site across titles even when its API keeps resolving", async () => {
    const sites = {
      "site-a": {
        apiUrl: "https://api-a.invalid/movie/438631",
        streamUrl: "https://cdn-a.invalid/notice-clip/master.m3u8",
      },
      "site-b": {
        apiUrl: "https://api-b.invalid/movie/438631",
        streamUrl: "https://cdn-b.invalid/real/master.m3u8",
      },
    } as const;
    const { fetchImpl, hits } = createFakeSitesFetch(sites);
    const health = createHealthStore();
    const nowIso = () => new Date().toISOString();

    const engine = createProviderEngine({
      modules: [
        createFakeSiteModule("site-a", sites["site-a"]),
        createFakeSiteModule("site-b", sites["site-b"]),
      ],
      fetch: { runtime: "direct-http", fetch: fetchImpl, probeFetch: fetchImpl },
      maxAttempts: 1,
      retryDelayMs: 0,
    });
    const service = new PlaybackResolveService({
      engine,
      cacheStore: createMemoryCache(),
      providerHealth: health,
    });

    // Site A resolves on both the initial start and a deliberate retry,
    // then mpv rejects the clip (e.g. 15s placeholder notice) and records a
    // player-side stream failure.
    for (let play = 1; play <= 2; play += 1) {
      const out = await service.resolve({
        title: { ...TITLE, id: String(100 + play) },
        keepPrimaryFirst: play === 2,
        episode: EPISODE,
        mode: "series",
        providerId: "site-a",
        audioPreference: "original",
        subtitlePreference: "none",
        signal: new AbortController().signal,
      });
      expect(out.providerId).toBe("site-a");
      recordPlaybackStreamOutcome(health, {
        providerId: "site-a",
        survived: false,
        at: nowIso(),
      });
      if (play === 1) {
        const next = await service.resolve({
          title: { ...TITLE, id: "101" },
          episode: EPISODE,
          mode: "series",
          providerId: "site-a",
          audioPreference: "original",
          subtitlePreference: "none",
          signal: new AbortController().signal,
        });
        // A fresh cached answer from the failed provider must not take the lead.
        expect(next.providerId).toBe("site-b");
        expect(next.stream?.url).toBe(sites["site-b"].streamUrl);
      }
    }

    // Two player failures dropped streamSurvivalRate to 0.35 -> degraded, even
    // though resolve kept returning success in between.
    expect(resolveEffectiveProviderHealth(health.get("site-a"))?.effectiveStatus).toBe("degraded");

    // Play 3: Site B now leads automatically, without wasting a request on Site A.
    hits.length = 0;
    const third = await service.resolve({
      title: { ...TITLE, id: "103" },
      episode: EPISODE,
      mode: "series",
      providerId: "site-a",
      audioPreference: "original",
      subtitlePreference: "none",
      signal: new AbortController().signal,
    });
    expect(third.providerId).toBe("site-b");
    expect(third.stream?.url).toBe(sites["site-b"].streamUrl);
    expect(hits.some((url) => new URL(url).hostname === "api-a.invalid")).toBe(false);

    // One real play on Site A heals it back to healthy.
    recordPlaybackStreamOutcome(health, {
      providerId: "site-a",
      survived: true,
      at: nowIso(),
    });
    expect(resolveEffectiveProviderHealth(health.get("site-a"))?.effectiveStatus).toBe("healthy");
  });

  test("today's daily published check steers a fresh install past a site that died upstream", async () => {
    const nowMs = Date.now();
    const generatedAt = new Date(nowMs - 60_000).toISOString();
    await loadPublishedCheck(
      async () =>
        new Response(
          JSON.stringify({
            generatedAt,
            providers: [
              { id: "site-a", effectiveStatus: "down" },
              { id: "site-b", effectiveStatus: "healthy" },
              { id: "site-c", effectiveStatus: "blocked" },
            ],
          }),
          { status: 200 },
        ),
      nowMs,
    );
    expect(peekPublishedCheck(nowMs)?.check.get("site-a")).toBe(false);

    const sites = {
      "site-a": {
        apiUrl: "https://api-a.invalid/movie/438631",
        streamUrl: "https://cdn-a.invalid/master.m3u8",
        segmentStatus: 404,
      },
      "site-b": {
        apiUrl: "https://api-b.invalid/movie/438631",
        streamUrl: "https://cdn-b.invalid/master.m3u8",
      },
      "site-c": {
        apiUrl: "https://api-c.invalid/movie/438631",
        streamUrl: "https://cdn-c.invalid/master.m3u8",
      },
    } as const;
    const { fetchImpl, hits } = createFakeSitesFetch(sites);
    const health = createHealthStore();
    const engine = createProviderEngine({
      modules: [
        createFakeSiteModule("site-a", sites["site-a"]),
        createFakeSiteModule("site-b", sites["site-b"]),
        createFakeSiteModule("site-c", sites["site-c"]),
      ],
      fetch: { runtime: "direct-http", fetch: fetchImpl, probeFetch: fetchImpl },
      maxAttempts: 1,
      retryDelayMs: 0,
    });
    const service = new PlaybackResolveService({
      engine,
      cacheStore: createMemoryCache(),
      providerHealth: health,
    });

    // Fresh install has no local health yet: daily sweep already knows site-a is
    // down, so site-b leads on the very first play without touching site-a.
    const first = await service.resolve({
      title: TITLE,
      episode: EPISODE,
      mode: "series",
      providerId: "site-a",
      audioPreference: "original",
      subtitlePreference: "none",
      signal: new AbortController().signal,
    });
    expect(first.providerId).toBe("site-b");
    expect(hits.some((url) => new URL(url).hostname === "api-a.invalid")).toBe(false);

    // Explicit user choice (keepPrimaryFirst) still leads even when daily check says down.
    const explicit = await service.resolve({
      title: { ...TITLE, id: "438632" },
      episode: EPISODE,
      mode: "series",
      providerId: "site-a",
      audioPreference: "original",
      subtitlePreference: "none",
      keepPrimaryFirst: true,
      signal: new AbortController().signal,
    });
    expect(explicit.attempts[0]?.providerId).toBe("site-a");
    expect(explicit.providerId).toBe("site-b");

    // Post-playback failover ordering also puts healthy site-b and runner-blocked
    // site-c ahead of sweep-down site-a.
    const ordered = orderFallbackProviders({ providerHealth: health }, [
      { metadata: { id: "site-a" } },
      { metadata: { id: "site-c" } },
      { metadata: { id: "site-b" } },
    ]);
    expect(ordered.map((p) => p.metadata.id)).toEqual(["site-b", "site-c", "site-a"]);

    // Local evidence newer than the sweep overrides it (e.g. site-a works on
    // this user's network).
    health.set({
      providerId: "site-a",
      status: "healthy",
      checkedAt: new Date(nowMs + 60_000).toISOString(),
      consecutiveFailures: 0,
      medianResolveMs: 1,
    });
    const orderedAfterLocal = orderFallbackProviders({ providerHealth: health }, [
      { metadata: { id: "site-a" } },
      { metadata: { id: "site-c" } },
    ]);
    expect(orderedAfterLocal[0]?.metadata.id).toBe("site-a");

    // So does a play from the day before the check: the check ran on one
    // server, and a source that works here must not be passed over.
    const plays = [{ metadata: { id: "site-a" } }, { metadata: { id: "site-c" } }];
    const seenAt = (hoursAgo: number) =>
      health.set({
        providerId: "site-a",
        status: "healthy",
        checkedAt: new Date(Date.now() - hoursAgo * 3_600_000).toISOString(),
        consecutiveFailures: 0,
      });
    seenAt(24);
    expect(orderFallbackProviders({ providerHealth: health }, plays)[0]?.metadata.id).toBe(
      "site-a",
    );
    seenAt(24 * 4);
    expect(orderFallbackProviders({ providerHealth: health }, plays)[0]?.metadata.id).toBe(
      "site-c",
    );
  });

  test("a film that plays clears an old verdict instead of renewing it", () => {
    const health = createHealthStore();
    health.set({
      providerId: "site-a",
      status: "down",
      checkedAt: new Date(Date.now() - 3 * 3_600_000).toISOString(),
      consecutiveFailures: 6,
      streamSurvivalRate: 0.2,
    });
    recordPlaybackStreamOutcome(health, {
      providerId: "site-a",
      survived: true,
      at: new Date().toISOString(),
    });
    expect(resolveEffectiveProviderHealth(health.get("site-a"))?.effectiveStatus).toBe("healthy");
  });
});

test("playback consumes the exact playlist read for verification just once", async () => {
  const site = { apiUrl: "https://a.invalid/api", streamUrl: "https://a.invalid/movie.m3u8" };
  const { fetchImpl, hits } = createFakeSitesFetch({ site });
  const first = createFakeSiteModule("a", site);
  const engine = createProviderEngine({
    modules: [
      {
        ...first,
        async resolve(input, context) {
          await inspectPlaybackPlaylist(context, {
            masterUrl: site.streamUrl,
            signal: context.signal,
          });
          return first.resolve(input, context);
        },
      },
      createFakeSiteModule("b", site),
    ],
    fetch: { runtime: "direct-http", fetch: fetchImpl, probeFetch: fetchImpl },
    hedgeDelayMs: 650,
    maxAttempts: 1,
  });
  const service = new PlaybackResolveService({ engine, cacheStore: createMemoryCache() });
  const resolve = (id: string) =>
    service.resolve({
      title: { ...TITLE, id },
      episode: EPISODE,
      mode: "series",
      providerId: "a",
      audioPreference: "original",
      subtitlePreference: "none",
      signal: new AbortController().signal,
    });
  const original = globalThis.fetch;
  const reads: string[] = [];
  globalThis.fetch = Object.assign(
    async () => {
      reads.push("refetch");
      return new Response("refused", { status: 403 });
    },
    { preconnect: original.preconnect },
  );
  try {
    const { stream } = await resolve("1");
    if (!stream) throw new Error("no stream");
    expect(hits.filter((url) => url === site.streamUrl)).toHaveLength(1);
    expect(hits.some((url) => url.endsWith("seg0.ts"))).toBe(true);
    const firstPlay = await materializeHlsManifestForPlayback(stream);
    await firstPlay?.cleanup();
    expect(firstPlay).not.toBeNull();
    expect(reads).toHaveLength(0);
    expect(await materializeHlsManifestForPlayback(stream)).toBeNull();
    const next = await resolve("2");
    if (!next.stream) throw new Error("no stream");
    expect(
      await materializeHlsManifestForPlayback({
        ...next.stream,
        headers: { Referer: "https://other.invalid/" },
      }),
    ).toBeNull();
    expect(reads).toHaveLength(2);
  } finally {
    globalThis.fetch = original;
  }
});

test("recovery keeps the person's configured backups ahead of a faster one", () => {
  const providerHealth = createHealthStore([
    {
      providerId: "second",
      status: "healthy",
      checkedAt: new Date().toISOString(),
      medianResolveMs: 200,
    },
  ]);
  const backups = [{ metadata: { id: "first" } }, { metadata: { id: "second" } }];
  expect(
    orderFallbackProviders(
      {
        providerHealth,
        config: { providerPriority: ["first", "second"], animeProviderPriority: [] },
      },
      backups,
    ),
  ).toEqual(backups);
});

test("materialization reuses both master and variant playlists from the resolve probe with zero extra fetches", async () => {
  const apiUrl = "https://api-a.example/resolve";
  const masterUrl = "https://cdn.example/ep1/master.m3u8";
  const variantUrl = "https://cdn.example/ep1/1080/index.m3u8";
  const segmentUrl = "https://cdn.example/ep1/1080/seg0.ts";
  const hits: string[] = [];
  const fetchImpl = async (input: string | URL | Request) => {
    const url = input instanceof Request ? input.url : String(input);
    hits.push(url);
    if (url === apiUrl) {
      return new Response(JSON.stringify({ url: masterUrl }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }
    if (url === masterUrl) {
      return new Response(
        [
          "#EXTM3U",
          "#EXT-X-STREAM-INF:BANDWIDTH=800000,RESOLUTION=640x360",
          "360/index.m3u8",
          "#EXT-X-STREAM-INF:BANDWIDTH=4000000,RESOLUTION=1920x1080",
          "1080/index.m3u8",
        ].join("\n"),
      );
    }
    if (url === variantUrl) {
      return new Response(["#EXTM3U", "#EXTINF:4.0,", "seg0.ts", "#EXT-X-ENDLIST"].join("\n"));
    }
    return new Response(fakeTsSegmentBytes(), { status: 206 });
  };
  const route = { apiUrl, streamUrl: masterUrl };
  const engine = createProviderEngine({
    modules: [createFakeSiteModule("a", route), createFakeSiteModule("b", route)],
    fetch: { runtime: "direct-http", fetch: fetchImpl, probeFetch: fetchImpl },
    hedgeDelayMs: 500,
    maxAttempts: 1,
  });
  const service = new PlaybackResolveService({ engine, cacheStore: createMemoryCache() });
  const original = globalThis.fetch;
  const materializerFetches: string[] = [];
  globalThis.fetch = Object.assign(
    async (input: string | URL | Request) => {
      materializerFetches.push(String(input));
      return new Response("refused", { status: 403 });
    },
    { preconnect: original.preconnect },
  );
  try {
    const { stream } = await service.resolve({
      title: TITLE,
      episode: EPISODE,
      mode: "series",
      providerId: "a",
      audioPreference: "original",
      subtitlePreference: "none",
      signal: new AbortController().signal,
    });
    if (!stream) throw new Error("expected resolved stream");
    expect(hits).toEqual([apiUrl, masterUrl, variantUrl, segmentUrl]);
    const materialized = await materializeHlsManifestForPlayback(stream);
    expect(materialized).not.toBeNull();
    const written = await readFile(materialized!.stream.url, "utf8");
    await materialized!.cleanup();
    expect(materializerFetches).toEqual([]);
    expect(written).toContain(segmentUrl);
    expect(written).not.toContain("#EXT-X-STREAM-INF");
  } finally {
    globalThis.fetch = original;
  }
});

test.each(["anime", "series"] as const)(
  "a thrown HTTP 429 is recorded and moves that source behind healthy ones on the next %s play",
  async (mode) => {
    const providerHealth = createHealthStore();
    const calls: string[] = [];
    const baseThrottled = createFakeSiteModule("throttled", {
      apiUrl: "https://throttled.example/api",
      streamUrl: "https://throttled.example/a.m3u8",
    });
    const throttled: CoreProviderModule = {
      ...baseThrottled,
      manifest: {
        ...baseThrottled.manifest,
        mediaKinds: ["movie", "series", "anime"],
      },
      async resolve() {
        calls.push("throttled");
        throw new ProviderHttpError({
          providerId: "throttled",
          status: 429,
          code: "rate-limited",
          retryable: true,
          message: "HTTP 429 Too Many Requests",
        });
      },
    };
    const backupApi = "https://backup.example/api";
    const backupStream = "https://backup.example/b.m3u8";
    const backupBase = createFakeSiteModule("backup", {
      apiUrl: backupApi,
      streamUrl: backupStream,
    });
    const backup: CoreProviderModule = {
      ...backupBase,
      manifest: { ...backupBase.manifest, mediaKinds: ["movie", "series", "anime"] },
      async resolve(input, context) {
        calls.push("backup");
        if (mode === "series") return backupBase.resolve(input, context);
        return {
          status: "resolved",
          providerId: "backup",
          selectedStreamId: "stream:backup:1",
          streamReachabilityVerified: true,
          streams: [
            {
              id: "stream:backup:1",
              providerId: "backup",
              url: backupStream,
              protocol: "hls",
              confidence: 0.9,
              cachePolicy: { ttlClass: "stream-manifest", scope: "local", keyParts: ["backup"] },
            },
          ],
          subtitles: [],
          trace: {
            id: "trace:backup",
            startedAt: context.now(),
            title: input.title,
            cacheHit: false,
            steps: [],
            failures: [],
          },
          failures: [],
          healthDelta: { providerId: "backup", outcome: "success", at: context.now() },
        };
      },
    };
    const fetchImpl = async (input: string | URL | Request) => {
      const url = input instanceof Request ? input.url : String(input);
      if (url === backupApi) {
        return new Response(JSON.stringify({ url: backupStream }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      if (url.endsWith(".m3u8")) {
        return new Response("#EXTM3U\n#EXTINF:4.0,\nseg0.ts\n#EXT-X-ENDLIST");
      }
      return new Response(fakeTsSegmentBytes(), { status: 206 });
    };
    const engine = createProviderEngine({
      modules: [throttled, backup],
      fetch: { runtime: "direct-http", fetch: fetchImpl, probeFetch: fetchImpl },
      hedgeDelayMs: 0,
      maxAttempts: 2,
    });
    const service = new PlaybackResolveService({
      engine,
      cacheStore: createMemoryCache(),
      providerHealth,
    });
    const play = (id: string) =>
      service.resolve({
        title: { ...TITLE, id },
        episode: EPISODE,
        mode,
        providerId: "throttled",
        audioPreference: "original",
        subtitlePreference: "none",
        signal: new AbortController().signal,
      });

    const first = await play("101");
    expect(first.providerId).toBe("backup");
    expect(providerHealth.get("throttled")?.consecutiveFailures).toBe(1);
    expect(calls).toEqual(["throttled", "backup"]);

    calls.length = 0;
    const second = await play("102");
    expect(second.providerId).toBe("backup");
    // The 429'd source went behind the healthy backup, so it was never asked on the next play.
    expect(calls).toEqual(["backup"]);
  },
);
