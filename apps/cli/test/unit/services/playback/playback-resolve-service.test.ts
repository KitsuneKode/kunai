import { expect, test } from "bun:test";

import { MAX_IN_MEMORY_STREAM_REPLAY_AGE_MS } from "@/domain/playback/in-memory-stream-replay-policy";
import { bindNetworkObserver } from "@/services/network/network-observation";
import type { CacheStore } from "@/services/persistence/CacheStore";
import { PlaybackResolveService } from "@/services/playback/PlaybackResolveService";
import type { ProviderHealthEvidence } from "@/services/playback/ProviderHealthEvidence";
import { StreamHealthService } from "@/services/playback/StreamHealthService";
import {
  TitleProviderHealthService,
  type CountableTitleProviderFailure,
} from "@/services/playback/TitleProviderHealthService";
import type { ProviderEngine, ProviderEngineResolveOutput } from "@kunai/core";
import type { TitleProviderHealthRecord } from "@kunai/storage";
import type {
  ProviderHealth,
  ProviderId,
  ProviderResolveInput,
  ProviderResolveResult,
} from "@kunai/types";

const title = {
  id: "12345",
  type: "movie" as const,
  name: "Test Movie",
  year: "2025",
};

const stream = {
  url: "https://example.com/stream.m3u8",
  headers: {},
  subtitle: undefined,
  subtitleList: [],
  subtitleSource: "none" as const,
  subtitleEvidence: {
    directSubtitleObserved: false,
    wyzieSearchObserved: false,
    reason: "not-observed" as const,
  },
  title: "Test Movie",
  timestamp: Date.now(),
};

function createMemoryCache(value: typeof stream | null): CacheStore & { setKeys: string[] } {
  let stored: typeof stream | null = value;
  const setKeys: string[] = [];
  // SAFETY: the cache stub truncates CacheStore to the members under test.
  return {
    get: async () => stored,
    set: async <T>(_key: string, val: T) => {
      setKeys.push(_key);
      // SAFETY: the cache stub round-trips the stream fixture; the store only
      // persists what its own tests hand it.
      stored = val as typeof stream;
    },
    setKeys,
    delete: async () => {
      stored = null;
    },
    clear: async () => {},
    prune: async () => {},
    ttl: () => 0,
  } as never;
}

function createMemoryProviderHealth(initial: ProviderHealth[] = []) {
  const stored = new Map(initial.map((health) => [health.providerId, health]));
  return {
    get: (providerId: ProviderId) => stored.get(providerId),
    set: (health: ProviderHealth) => {
      stored.set(health.providerId, health);
    },
    entries: () => Array.from(stored.values()),
  };
}

function createEmptyProviderResult(providerId: ProviderId): ProviderResolveResult {
  return {
    status: "exhausted",
    providerId,
    streams: [],
    subtitles: [],
    trace: {
      id: `trace:${providerId}`,
      startedAt: new Date().toISOString(),
      title: { id: "12345", kind: "movie", title: "Test Movie" },
      cacheHit: false,
      steps: [],
      failures: [],
    },
    failures: [],
  };
}

function createResolvedProviderResult(providerId: ProviderId = "fallback"): ProviderResolveResult {
  return {
    status: "resolved",
    providerId,
    selectedStreamId: `stream:${providerId}:1`,
    streams: [
      {
        id: `stream:${providerId}:1`,
        providerId,
        url: `https://${providerId}.example/stream.m3u8`,
        protocol: "hls",
        confidence: 0.9,
        cachePolicy: { ttlClass: "stream-manifest", scope: "local", keyParts: [] },
      },
    ],
    subtitles: [],
    trace: {
      id: `trace:${providerId}`,
      startedAt: new Date().toISOString(),
      title: { id: "12345", kind: "movie", title: "Test Movie" },
      cacheHit: false,
      steps: [],
      failures: [],
    },
    failures: [],
  };
}

function createResolvedEngineOutput(
  providerId: ProviderId = "fallback",
): ProviderEngineResolveOutput {
  return {
    result: createResolvedProviderResult(providerId),
    providerId,
    attempts: [{ providerId, result: undefined }],
  };
}

function createManifest(
  providerId: ProviderId,
  mediaKinds: readonly string[],
  catalogIdentity?: string,
) {
  return {
    id: providerId,
    displayName: providerId,
    aliases: [],
    description: providerId,
    domain: `${providerId}.example`,
    recommended: true,
    mediaKinds,
    capabilities: [],
    runtimePorts: [],
    cachePolicy: { ttlClass: "metadata", scope: "local", keyParts: [] as string[] },
    browserSafe: true,
    relaySafe: true,
    catalogIdentity,
  };
}

function createMockEngine(
  resolveWithFallbackResult: ProviderEngineResolveOutput,
  options: {
    readonly modules?: readonly {
      readonly providerId: ProviderId;
      readonly manifest: ReturnType<typeof createManifest>;
    }[];
    readonly onCandidateIds?: (candidateIds: readonly ProviderId[]) => void;
    readonly onResolveInput?: (input: ProviderResolveInput) => void;
  } = {},
): ProviderEngine {
  // SAFETY: the engine stub below truncates ProviderEngine to the members
  // the service under test invokes.
  return {
    modules: options.modules ?? [],
    get: () => undefined,
    getProviderIds: () => [],
    getManifest: (providerId: ProviderId) =>
      options.modules?.find((module) => module.providerId === providerId)?.manifest,
    resolve: async () => ({}) as ProviderResolveResult,
    resolveWithFallback: async (
      input: ProviderResolveInput,
      candidateIds: readonly ProviderId[],
    ) => {
      options.onResolveInput?.(input);
      options.onCandidateIds?.(candidateIds);
      return resolveWithFallbackResult;
    },
  } as never;
}

test("PlaybackResolveService returns cached stream without provider resolve", async () => {
  const cache = createMemoryCache(stream);
  const engine = createMockEngine({ result: null, providerId: null, attempts: [] });
  const service = new PlaybackResolveService({ engine, cacheStore: cache });

  const result = await service.resolve({
    title,
    episode: { season: 1, episode: 2 },
    mode: "series",
    providerId: "vidking",
    audioPreference: "original",
    subtitlePreference: "none",
    signal: new AbortController().signal,
  });

  expect(result.cacheStatus).toBe("hit");
  expect(result.stream?.cacheProvenance).toBe("cached");
});

test("PlaybackResolveService falls back to engine on cache miss", async () => {
  const cache = createMemoryCache(null);
  const fallbackStream = { ...stream, url: "https://fallback.example/stream.m3u8" };
  let observedResolveInput: ProviderResolveInput | null = null;
  const engine = createMockEngine(
    {
      result: {
        status: "resolved",
        providerId: "fallback",
        streams: [
          {
            id: "stream:fallback:1",
            providerId: "fallback",
            url: "https://fallback.example/stream.m3u8",
            protocol: "hls" as const,
            confidence: 0.9,
            cachePolicy: { ttlClass: "stream-manifest", scope: "local", keyParts: [] },
          },
        ],
        subtitles: [],
        trace: {
          id: "trace:1",
          startedAt: new Date().toISOString(),
          title: { id: "12345", kind: "movie", title: "Test Movie" },
          cacheHit: false,
          steps: [],
          failures: [],
        },
        failures: [],
      },
      providerId: "fallback",
      attempts: [{ providerId: "fallback", result: undefined }],
    },
    {
      onResolveInput: (input) => {
        observedResolveInput = input;
      },
    },
  );
  const service = new PlaybackResolveService({ engine, cacheStore: cache });

  const result = await service.resolve({
    title,
    episode: { season: 1, episode: 2 },
    mode: "series",
    providerId: "primary",
    audioPreference: "original",
    subtitlePreference: "none",
    startupPriority: "fast",
    signal: new AbortController().signal,
  });

  expect(result.providerId).toBe("fallback");
  expect(result.stream).not.toBeNull();
  expect(result.stream!.url).toBe(fallbackStream.url);
  // SAFETY: the observer captured the exact input object the service passed.
  expect((observedResolveInput as ProviderResolveInput | null)?.startupPriority).toBe("fast");
});

test("PlaybackResolveService degrades to a live resolve when the cache read fails", async () => {
  const cache = createMemoryCache(null);
  cache.get = async () => {
    throw new Error("cache database unavailable");
  };
  const engine = createMockEngine({ result: null, providerId: null, attempts: [] });
  const service = new PlaybackResolveService({ engine, cacheStore: cache });

  const result = await service.resolve({
    title,
    episode: { season: 1, episode: 2 },
    mode: "series",
    providerId: "primary",
    audioPreference: "original",
    subtitlePreference: "none",
    signal: new AbortController().signal,
  });

  expect(result.cacheStatus).toBe("miss");
});

test("PlaybackResolveService degrades through shared stream and inventory cache failures", async () => {
  const cache = createMemoryCache(null);
  cache.get = async () => {
    throw new Error("cache database unavailable");
  };
  const inventoryCalls: string[] = [];
  const service = new PlaybackResolveService({
    engine: createMockEngine(createResolvedEngineOutput()),
    cacheStore: cache,
    sourceInventory: {
      get: async () => {
        inventoryCalls.push("get");
        throw new Error("shared cache database unavailable");
      },
      set: async () => {
        inventoryCalls.push("set");
        throw new Error("shared cache database unavailable");
      },
      delete: async () => {
        inventoryCalls.push("delete");
        throw new Error("shared cache database unavailable");
      },
    },
  });

  const result = await service.resolve({
    title,
    episode: { season: 1, episode: 2 },
    mode: "series",
    providerId: "primary",
    audioPreference: "original",
    subtitlePreference: "none",
    signal: new AbortController().signal,
  });

  expect(result.stream?.url).toBe("https://fallback.example/stream.m3u8");
  expect(result.cacheStatus).toBe("miss");
  expect(inventoryCalls).toEqual(["get", "set"]);
});

test("PlaybackResolveService continues when stale inventory deletion fails", async () => {
  const deferredInventory: ProviderResolveResult = {
    ...createResolvedProviderResult("primary"),
    selectedStreamId: "stream:primary:deferred",
    streams: [
      {
        id: "stream:primary:deferred",
        providerId: "primary",
        deferredLocator: "opaque:deferred",
        protocol: "dash",
        confidence: 0.9,
        cachePolicy: { ttlClass: "stream-manifest", scope: "local", keyParts: [] },
      },
    ],
  };
  let deletes = 0;
  const service = new PlaybackResolveService({
    engine: createMockEngine(createResolvedEngineOutput()),
    cacheStore: createMemoryCache(null),
    sourceInventory: {
      get: async () => deferredInventory,
      set: async () => {},
      delete: async () => {
        deletes += 1;
        throw new Error("shared cache database unavailable");
      },
    },
  });

  const result = await service.resolve({
    title,
    episode: { season: 1, episode: 2 },
    mode: "series",
    providerId: "primary",
    audioPreference: "original",
    subtitlePreference: "none",
    signal: new AbortController().signal,
  });

  expect(deletes).toBe(1);
  expect(result.stream?.url).toBe("https://fallback.example/stream.m3u8");
});

test("PlaybackResolveService preserves a cached stream when its health probe is cancelled", async () => {
  const cached = { ...stream, timestamp: Date.now() - 3 * 60 * 60 * 1000 };
  const cache = createMemoryCache(cached);
  let deletes = 0;
  cache.delete = async () => {
    deletes++;
  };
  const controller = new AbortController();
  const engine = createMockEngine({ result: null, providerId: null, attempts: [] });
  const service = new PlaybackResolveService({
    engine,
    cacheStore: cache,
    streamHealth: async () => {
      controller.abort();
      return true;
    },
  });

  const result = await service.resolve({
    title,
    episode: { season: 1, episode: 2 },
    mode: "series",
    providerId: "vidking",
    audioPreference: "original",
    subtitlePreference: "none",
    forceHealthCheck: true,
    signal: controller.signal,
  });

  expect(deletes).toBe(0);
  expect(result.cacheStatus).toBe("hit");
});

test("PlaybackResolveService does not cache deferred media locators", async () => {
  const cache = createMemoryCache(null);
  const engine = createMockEngine({
    result: {
      status: "resolved",
      providerId: "allanime",
      streams: [
        {
          id: "stream:allanime:ak:1",
          providerId: "allanime",
          deferredLocator: "allmanga-ak:test-locator",
          protocol: "dash" as const,
          container: "mpd" as const,
          confidence: 0.9,
          cachePolicy: { ttlClass: "stream-manifest", scope: "local", keyParts: [] },
        },
      ],
      subtitles: [],
      trace: {
        id: "trace:deferred",
        startedAt: new Date().toISOString(),
        title: { id: "12345", kind: "movie", title: "Test Movie" },
        cacheHit: false,
        steps: [],
        failures: [],
      },
      failures: [],
    },
    providerId: "allanime",
    attempts: [{ providerId: "allanime", result: undefined }],
  });
  const service = new PlaybackResolveService({ engine, cacheStore: cache });

  const result = await service.resolve({
    title,
    episode: { season: 1, episode: 2 },
    mode: "anime",
    providerId: "allanime",
    audioPreference: "sub",
    subtitlePreference: "none",
    signal: new AbortController().signal,
  });

  expect(result.stream?.deferredLocator).toBe("allmanga-ak:test-locator");
  expect(cache.setKeys).toHaveLength(0);
});

test("PlaybackResolveService forwards quality preference to source inventory get and set", async () => {
  const reads: Array<{ qualityPreference?: string }> = [];
  const writes: Array<{ qualityPreference?: string }> = [];
  const engine = createMockEngine({
    result: {
      status: "resolved",
      providerId: "primary",
      streams: [
        {
          id: "stream:primary:1",
          providerId: "primary",
          url: "https://primary.example/stream.m3u8",
          protocol: "hls" as const,
          confidence: 0.9,
          cachePolicy: { ttlClass: "stream-manifest", scope: "local", keyParts: [] },
        },
      ],
      subtitles: [],
      trace: {
        id: "trace:primary",
        startedAt: new Date().toISOString(),
        title: { id: "12345", kind: "movie", title: "Test Movie" },
        cacheHit: false,
        steps: [],
        failures: [],
      },
      failures: [],
    },
    providerId: "primary",
    attempts: [{ providerId: "primary", result: undefined }],
  });
  const service = new PlaybackResolveService({
    engine,
    cacheStore: createMemoryCache(null),
    sourceInventory: {
      get: async (input) => {
        reads.push(input);
        return null;
      },
      set: async (input) => {
        writes.push(input);
      },
      delete: async () => {},
    },
  });

  await service.resolve({
    title,
    episode: { season: 1, episode: 2 },
    mode: "series",
    providerId: "primary",
    audioPreference: "original",
    subtitlePreference: "none",
    qualityPreference: "720p",
    signal: new AbortController().signal,
  });

  expect(reads[0]?.qualityPreference).toBe("720p");
  expect(writes[0]?.qualityPreference).toBe("720p");
});

test("PlaybackResolveService reuses source inventory before a provider resolve", async () => {
  let providerCalls = 0;
  const inventory = {
    get: async (): Promise<ProviderResolveResult> => ({
      status: "resolved",
      providerId: "primary",
      streams: [
        {
          id: "stream:inventory:1",
          providerId: "primary",
          url: "https://inventory.example/stream.m3u8",
          protocol: "hls" as const,
          confidence: 0.9,
          cachePolicy: {
            ttlClass: "stream-manifest" as const,
            scope: "local" as const,
            keyParts: [],
          },
        },
      ],
      subtitles: [],
      trace: {
        id: "trace:inventory",
        startedAt: new Date().toISOString(),
        title: { id: "12345", kind: "movie" as const, title: "Test Movie" },
        cacheHit: true,
        steps: [],
        failures: [],
      },
      failures: [],
    }),
    set: async () => {},
    delete: async () => {},
  };
  const engine = createMockEngine(
    { result: null, providerId: null, attempts: [] },
    { onCandidateIds: () => (providerCalls += 1) },
  );
  const service = new PlaybackResolveService({
    engine,
    cacheStore: createMemoryCache(null),
    sourceInventory: inventory,
    // SAFETY: the health-check stub returns the one verdict this test asserts on.
    streamHealthService: {
      check: async () => ({
        healthy: true,
        checked: true,
        strategy: "hls-manifest-get",
      }),
    } as never,
  });

  const result = await service.resolve({
    title,
    episode: { season: 1, episode: 2 },
    mode: "series",
    providerId: "primary",
    audioPreference: "original",
    subtitlePreference: "none",
    signal: new AbortController().signal,
  });

  expect(result.stream?.url).toBe("https://inventory.example/stream.m3u8");
  expect(providerCalls).toBe(0);
});

test("PlaybackResolveService skips the health probe for a fresh inventory entry", async () => {
  let providerCalls = 0;
  let probes = 0;
  const inventory = {
    get: async () => null,
    getEntry: async () => ({
      inventory: {
        status: "resolved",
        // SAFETY: deliberately partial test stub — the test only exercises the members it defines.
        providerId: "primary" as ProviderId,
        streams: [
          {
            id: "stream:inventory:fresh",
            // SAFETY: deliberately partial test stub — the test only exercises the members it defines.
            providerId: "primary" as ProviderId,
            url: "https://inventory.example/fresh.m3u8",
            protocol: "hls" as const,
            confidence: 0.9,
            cachePolicy: {
              ttlClass: "stream-manifest" as const,
              scope: "local" as const,
              keyParts: [],
            },
          },
        ],
        subtitles: [],
        trace: {
          id: "trace:inventory",
          startedAt: new Date().toISOString(),
          title: { id: "12345", kind: "movie" as const, title: "Test Movie" },
          cacheHit: true,
          steps: [],
          failures: [],
        },
        failures: [],
      } satisfies ProviderResolveResult,
      createdAt: new Date().toISOString(),
      inventoryKey: "inventory:test",
      providerId: "primary",
      titleId: "12345",
      expiresAt: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
      lastAccessedAt: new Date().toISOString(),
    }),
    set: async () => {},
    delete: async () => {},
  };
  const engine = createMockEngine(
    { result: null, providerId: null, attempts: [] },
    { onCandidateIds: () => (providerCalls += 1) },
  );
  const service = new PlaybackResolveService({
    engine,
    cacheStore: createMemoryCache(null),
    sourceInventory: inventory,
    streamHealthService: new StreamHealthService({
      fetchImpl: async () => {
        probes += 1;
        return new Response(null, { status: 200 });
      },
    }),
  });

  const result = await service.resolve({
    title,
    episode: { season: 1, episode: 2 },
    mode: "series",
    providerId: "primary",
    audioPreference: "original",
    subtitlePreference: "none",
    signal: new AbortController().signal,
  });

  // The row was just written — the staleness window must apply and the probe
  // must not fire; this is the pre-fix `force: true` behavior made honest.
  expect(result.stream?.url).toBe("https://inventory.example/fresh.m3u8");
  expect(probes).toBe(0);
  expect(providerCalls).toBe(0);
});

test("PlaybackResolveService probes a stale inventory entry and a get-only port", async () => {
  const inventoryResult: ProviderResolveResult = {
    status: "resolved",
    // SAFETY: deliberately partial test stub — the test only exercises the members it defines.
    providerId: "primary" as ProviderId,
    streams: [
      {
        id: "stream:inventory:stale",
        // SAFETY: deliberately partial test stub — the test only exercises the members it defines.
        providerId: "primary" as ProviderId,
        url: "https://inventory.example/stale.m3u8",
        protocol: "hls",
        confidence: 0.9,
        cachePolicy: {
          ttlClass: "stream-manifest" as const,
          scope: "local" as const,
          keyParts: [],
        },
      },
    ],
    subtitles: [],
    trace: {
      id: "trace:inventory",
      startedAt: new Date().toISOString(),
      title: { id: "12345", kind: "movie" as const, title: "Test Movie" },
      cacheHit: true,
      steps: [],
      failures: [],
    },
    failures: [],
  };

  // Stale row: real age past staleAfterMs → the plan must probe.
  let staleProbes = 0;
  const staleService = new PlaybackResolveService({
    engine: createMockEngine({ result: null, providerId: null, attempts: [] }),
    cacheStore: createMemoryCache(null),
    sourceInventory: {
      get: async () => null,
      getEntry: async () => ({
        inventory: inventoryResult,
        createdAt: new Date(Date.now() - 10 * 60 * 1000).toISOString(),
        inventoryKey: "inventory:test",
        providerId: "primary",
        titleId: "12345",
        expiresAt: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
        lastAccessedAt: new Date().toISOString(),
      }),
      set: async () => {},
      delete: async () => {},
    },
    streamHealthService: new StreamHealthService({
      fetchImpl: async (url) => {
        staleProbes += 1;
        if (url.endsWith(".m3u8")) {
          return new Response("#EXTM3U\n#EXTINF:6.0,\nseg-1.ts\n", { status: 200 });
        }
        return new Response(new Uint8Array(2048), { status: 200 });
      },
    }),
  });
  const staleResult = await staleService.resolve({
    title,
    episode: { season: 1, episode: 2 },
    mode: "series",
    providerId: "primary",
    audioPreference: "original",
    subtitlePreference: "none",
    signal: new AbortController().signal,
  });
  expect(staleResult.stream?.url).toBe("https://inventory.example/stale.m3u8");
  expect(staleProbes).toBeGreaterThan(0);

  // A port without getEntry cannot report the row's age — force stays on and
  // the probe still fires even though the entry would read as fresh.
  let legacyProbes = 0;
  const legacyService = new PlaybackResolveService({
    engine: createMockEngine({ result: null, providerId: null, attempts: [] }),
    cacheStore: createMemoryCache(null),
    sourceInventory: {
      get: async () => inventoryResult,
      set: async () => {},
      delete: async () => {},
    },
    streamHealthService: new StreamHealthService({
      fetchImpl: async (url) => {
        legacyProbes += 1;
        if (url.endsWith(".m3u8")) {
          return new Response("#EXTM3U\n#EXTINF:6.0,\nseg-1.ts\n", { status: 200 });
        }
        return new Response(new Uint8Array(2048), { status: 200 });
      },
    }),
  });
  const legacyResult = await legacyService.resolve({
    title,
    episode: { season: 1, episode: 2 },
    mode: "series",
    providerId: "primary",
    audioPreference: "original",
    subtitlePreference: "none",
    signal: new AbortController().signal,
  });
  expect(legacyResult.stream?.url).toBe("https://inventory.example/stale.m3u8");
  expect(legacyProbes).toBeGreaterThan(0);
});

test("PlaybackResolveService resolves fresh when cached inventory lacks an explicit source choice", async () => {
  let providerCalls = 0;
  const inventory = {
    get: async (): Promise<ProviderResolveResult> => ({
      status: "resolved",
      providerId: "primary",
      streams: [
        {
          id: "stream:inventory:other",
          sourceId: "source:other",
          providerId: "primary",
          url: "https://inventory.example/other.m3u8",
          protocol: "hls" as const,
          confidence: 0.9,
          cachePolicy: {
            ttlClass: "stream-manifest" as const,
            scope: "local" as const,
            keyParts: [],
          },
        },
      ],
      subtitles: [],
      trace: {
        id: "trace:inventory",
        startedAt: new Date().toISOString(),
        title: { id: "12345", kind: "movie" as const, title: "Test Movie" },
        cacheHit: true,
        steps: [],
        failures: [],
      },
      failures: [],
    }),
    set: async () => {},
    delete: async () => {},
  };
  const engine = createMockEngine(
    { result: null, providerId: null, attempts: [] },
    { onCandidateIds: () => (providerCalls += 1) },
  );
  const service = new PlaybackResolveService({
    engine,
    cacheStore: createMemoryCache(null),
    sourceInventory: inventory,
  });

  await service.resolve({
    title,
    episode: { season: 1, episode: 2 },
    mode: "series",
    providerId: "primary",
    selectedSourceId: "source:selected",
    audioPreference: "original",
    subtitlePreference: "none",
    signal: new AbortController().signal,
  });

  expect(providerCalls).toBe(1);
});

test("PlaybackResolveService records the classified primary failure when fallback succeeds", async () => {
  const failures: string[] = [];
  const engine = createMockEngine({
    result: {
      status: "resolved",
      providerId: "fallback",
      streams: [
        {
          id: "stream:fallback",
          providerId: "fallback",
          url: "https://fallback.example/stream.m3u8",
          protocol: "hls" as const,
          confidence: 0.9,
          cachePolicy: { ttlClass: "stream-manifest", scope: "local", keyParts: [] },
        },
      ],
      subtitles: [],
      trace: {
        id: "trace:fallback",
        startedAt: new Date().toISOString(),
        title: { id: "12345", kind: "movie", title: "Test Movie" },
        cacheHit: false,
        steps: [],
        failures: [],
      },
      failures: [],
    },
    providerId: "fallback",
    attempts: [
      {
        providerId: "primary",
        failure: {
          providerId: "primary",
          code: "parse-failed",
          message: "schema changed",
          retryable: true,
          at: new Date().toISOString(),
        },
      },
      { providerId: "fallback", result: undefined },
    ],
  });
  const service = new PlaybackResolveService({
    engine,
    cacheStore: createMemoryCache(null),
    titleProviderHealth: {
      recordFailure: (_titleId, _providerId, _fallbackId, kind) =>
        failures.push(kind instanceof Object ? kind.errorClass : kind),
      recordCleanSuccess: () => {},
    },
  });

  await service.resolve({
    title,
    episode: { season: 1, episode: 2 },
    mode: "series",
    providerId: "primary",
    audioPreference: "original",
    subtitlePreference: "none",
    signal: new AbortController().signal,
  });

  expect(failures).toEqual(["parse"]);
});

test("PlaybackResolveService does not carry primary source selection into fallback cache keys", async () => {
  const cache = createMemoryCache(null);
  const fallbackResult: ProviderResolveResult = {
    status: "resolved",
    providerId: "fallback",
    selectedStreamId: "stream:fallback",
    streams: [
      {
        id: "stream:fallback",
        providerId: "fallback",
        sourceId: "source:fallback:flowcast",
        url: "https://fallback.example/stream.m3u8",
        protocol: "hls" as const,
        confidence: 0.9,
        cachePolicy: { ttlClass: "stream-manifest", scope: "local", keyParts: [] },
      },
    ],
    subtitles: [],
    trace: {
      id: "trace:fallback",
      startedAt: new Date().toISOString(),
      title: { id: "12345", kind: "movie", title: "Test Movie" },
      cacheHit: false,
      steps: [],
      failures: [],
    },
    failures: [],
  };
  const engine = createMockEngine({
    result: fallbackResult,
    providerId: "fallback",
    attempts: [
      {
        providerId: "primary",
        failure: {
          providerId: "primary",
          code: "not-found",
          message: "primary had no streams",
          retryable: true,
          at: new Date().toISOString(),
        },
      },
      {
        providerId: "fallback",
        result: fallbackResult,
      },
    ],
  });
  const service = new PlaybackResolveService({ engine, cacheStore: cache });

  const result = await service.resolve({
    title,
    episode: { season: 1, episode: 2 },
    mode: "series",
    providerId: "primary",
    selectedSourceId: "source:primary:1movies",
    selectedStreamId: "stream:primary:1080",
    audioPreference: "original",
    subtitlePreference: "none",
    signal: new AbortController().signal,
  });

  expect(result.providerId).toBe("fallback");
  expect(cache.setKeys).toHaveLength(1);
  expect(cache.setKeys[0]).toContain("provider:fallback");
  expect(cache.setKeys[0]).toContain(":balanced:none:none");
  expect(cache.setKeys[0]).not.toContain("source:primary:1movies");
  expect(cache.setKeys[0]).not.toContain("stream:primary:1080");
});

test("PlaybackResolveService caches late valid user-navigation results without returning them", async () => {
  const cache = createMemoryCache(null);
  const controller = new AbortController();
  controller.abort();
  const engine = createMockEngine({
    result: {
      status: "resolved",
      providerId: "primary",
      streams: [
        {
          id: "stream:primary:1",
          providerId: "primary",
          url: "https://late.example/stream.m3u8",
          protocol: "hls" as const,
          confidence: 0.9,
          cachePolicy: { ttlClass: "stream-manifest", scope: "local", keyParts: [] },
        },
      ],
      subtitles: [],
      trace: {
        id: "trace:late",
        startedAt: new Date().toISOString(),
        title: { id: "12345", kind: "movie", title: "Test Movie" },
        cacheHit: false,
        steps: [],
        failures: [],
      },
      failures: [],
    },
    providerId: "primary",
    attempts: [{ providerId: "primary", result: undefined }],
  });
  const service = new PlaybackResolveService({ engine, cacheStore: cache });

  const result = await service.resolve({
    title,
    episode: { season: 1, episode: 2 },
    mode: "series",
    providerId: "primary",
    audioPreference: "original",
    subtitlePreference: "none",
    signal: controller.signal,
    cancellationReason: "user-navigation",
  });

  expect(result.stream).toBeNull();
  expect(cache.setKeys.length).toBe(1);
});

test("PlaybackResolveService records empty provider results as failed attempts", async () => {
  const emptyResult = {
    ...createEmptyProviderResult("primary"),
    failures: [
      {
        providerId: "primary",
        code: "not-found" as const,
        message: "primary had no stream candidates",
        retryable: true,
        at: new Date().toISOString(),
      },
    ],
  };
  const engine = createMockEngine({
    result: null,
    providerId: null,
    attempts: [{ providerId: "primary", result: emptyResult }],
  });
  const service = new PlaybackResolveService({ engine, cacheStore: createMemoryCache(null) });

  const result = await service.resolve({
    title,
    episode: { season: 1, episode: 2 },
    mode: "series",
    providerId: "primary",
    audioPreference: "original",
    subtitlePreference: "none",
    signal: new AbortController().signal,
  });

  expect(result.stream).toBeNull();
  const attempt = result.providerTimeline?.attempts[0];
  expect(attempt).toMatchObject({
    providerId: "primary",
    status: "failed",
    failureClass: "provider-empty",
    userSummary: "primary had no stream candidates",
  });
});

test("PlaybackResolveService reuses fresh cached stream without health check", async () => {
  const freshStream = { ...stream, timestamp: Date.now() };
  const cache = createMemoryCache(freshStream);
  let providerCalls = 0;
  let healthCalls = 0;
  const engine = createMockEngine(
    { result: null, providerId: null, attempts: [] },
    { onCandidateIds: () => (providerCalls += 1) },
  );
  const service = new PlaybackResolveService({
    engine,
    cacheStore: cache,
    streamHealth: async () => {
      healthCalls += 1;
      return true;
    },
  });

  const events: string[] = [];
  const result = await service.resolve({
    title,
    episode: { season: 1, episode: 2 },
    mode: "series",
    providerId: "vidking",
    audioPreference: "original",
    subtitlePreference: "none",
    signal: new AbortController().signal,
    onEvent: (e) => events.push(e.type),
  });

  expect(result.cacheStatus).toBe("hit");
  expect(result.stream?.cacheProvenance).toBe("cached");
  expect(events).toEqual(["cache-hit"]);
  expect(healthCalls).toBe(0);
  expect(providerCalls).toBe(0);
});

test("PlaybackResolveService force-validates fresh cached stream after suspected dead playback", async () => {
  const freshStream = {
    ...stream,
    timestamp: Date.now(),
    url: "https://cdn.example/fresh-but-dead.m3u8",
  };
  const cache = createMemoryCache(freshStream);
  const fallbackStream = { ...stream, url: "https://fallback.example/refetched.m3u8" };
  const engine = createMockEngine({
    result: {
      status: "resolved",
      providerId: "fallback",
      streams: [
        {
          id: "stream:fallback:1",
          providerId: "fallback",
          url: fallbackStream.url,
          protocol: "hls" as const,
          confidence: 0.9,
          cachePolicy: { ttlClass: "stream-manifest", scope: "local", keyParts: [] },
        },
      ],
      subtitles: [],
      trace: {
        id: "trace:1",
        startedAt: new Date().toISOString(),
        title: { id: "12345", kind: "movie", title: "Test Movie" },
        cacheHit: false,
        steps: [],
        failures: [],
      },
      failures: [],
    },
    providerId: "fallback",
    attempts: [{ providerId: "fallback", result: undefined }],
  });
  const service = new PlaybackResolveService({
    engine,
    cacheStore: cache,
    streamHealth: async (url) => {
      return url !== freshStream.url;
    },
  });

  const events: string[] = [];
  const result = await service.resolve({
    title,
    episode: { season: 1, episode: 2 },
    mode: "series",
    providerId: "vidking",
    audioPreference: "original",
    subtitlePreference: "none",
    signal: new AbortController().signal,
    forceHealthCheck: true,
    onEvent: (e) => events.push(e.type),
  });

  expect(events).toEqual([
    "cache-health-check",
    "cache-stale",
    "cache-miss",
    "recovery-decision",
    "provider-resolve-started",
    "attempt",
  ]);
  expect(result.cacheStatus).toBe("miss");
  expect(result.cacheProvenance).toBe("refetched");
  expect(result.stream?.url).toBe(fallbackStream.url);
});

test("PlaybackResolveService can try a fresh source without deleting a playable cached fallback", async () => {
  const cachedStream = {
    ...stream,
    timestamp: Date.now(),
    url: "https://cdn.example/current-playable.m3u8",
  };
  const cache = createMemoryCache(cachedStream);
  let providerCalled = false;
  const engine = createMockEngine(
    {
      result: null,
      providerId: null,
      attempts: [
        {
          providerId: "vidking",
          failure: {
            providerId: "vidking",
            code: "not-found",
            message: "No fresher source",
            retryable: true,
            at: new Date().toISOString(),
          },
        },
      ],
    },
    {
      onCandidateIds: () => {
        providerCalled = true;
      },
    },
  );
  const service = new PlaybackResolveService({ engine, cacheStore: cache });

  const events: string[] = [];
  const result = await service.resolve({
    title,
    episode: { season: 1, episode: 2 },
    mode: "series",
    providerId: "vidking",
    audioPreference: "original",
    subtitlePreference: "none",
    signal: new AbortController().signal,
    preferFreshStream: true,
    preserveCachedStreamOnFreshFailure: true,
    onEvent: (e) => events.push(e.type),
  });

  expect(providerCalled).toBe(true);
  expect(events).toContain("fresh-source-failed-using-cache");
  expect(result.cacheStatus).toBe("hit");
  expect(result.cacheProvenance).toBe("cached");
  expect(result.stream?.url).toBe(cachedStream.url);
});

test("a fresh URL from a failed producer waits behind an untried source even after eviction", async () => {
  const orders: string[][] = [];
  const modules = ["primary", "backup", "next"].map((providerId) => ({
    providerId,
    manifest: createManifest(providerId, ["movie"]),
  }));
  const engine = createMockEngine(createResolvedEngineOutput("next"), {
    modules,
    onCandidateIds: (ids) => orders.push([...ids]),
  });
  for (const pinned of [false, true]) {
    const service = new PlaybackResolveService({ engine, cacheStore: createMemoryCache(null) });
    await service.resolve({
      title,
      episode: { season: 1, episode: 1 },
      mode: "series",
      providerId: "primary",
      audioPreference: "original",
      subtitlePreference: "none",
      signal: new AbortController().signal,
      failedStartupProviders: ["backup", "primary"],
      keepPrimaryFirst: pinned,
    });
  }
  expect(orders).toEqual([
    ["next", "primary", "backup"],
    ["primary", "backup", "next"],
  ]);
});
test("automatic retries move the actual failed producer behind alternatives for this request only", async () => {
  const modules = ["primary", "alternate", "other"].map((providerId) => ({
    providerId,
    manifest: createManifest(providerId, ["movie"]),
  }));
  const orders: string[][] = [];
  const engine = createMockEngine(createResolvedEngineOutput("alternate"), {
    modules,
    onCandidateIds: (ids) => orders.push([...ids]),
  });
  for (const flags of [
    {},
    {
      prefetchedStream: {
        ...stream,
        providerResolveResult: createResolvedProviderResult("alternate"),
      },
    },
    { keepPrimaryFirst: true },
    { recoveryMode: "manual" as const },
    { selectedSourceId: "source:primary:a" },
  ]) {
    const cached = { ...stream, providerResolveResult: createResolvedProviderResult("primary") };
    const service = new PlaybackResolveService({
      engine,
      cacheStore: createMemoryCache("prefetchedStream" in flags ? null : cached),
    });
    await service.resolve({
      title,
      episode: { season: 1, episode: 1 },
      mode: "series",
      providerId: "primary",
      audioPreference: "original",
      subtitlePreference: "none",
      signal: new AbortController().signal,
      blockedStreamUrls: [stream.url],
      ...flags,
    });
  }
  expect(orders).toEqual([
    ["alternate", "other", "primary"],
    ["primary", "other", "alternate"],
    ["primary", "alternate", "other"],
    ["primary"],
    ["primary", "alternate", "other"],
  ]);
});

test("PlaybackResolveService skips a blocked cached stream during recovery", async () => {
  const blockedStream = {
    ...stream,
    timestamp: Date.now(),
    url: "https://cdn.example/dead-loop.m3u8",
  };
  const cache = createMemoryCache(blockedStream);
  const freshStreamUrl = "https://cdn.example/refetched-good.m3u8";
  const engine = createMockEngine({
    result: {
      status: "resolved",
      providerId: "vidking",
      streams: [
        {
          id: "stream:vidking:fresh",
          providerId: "vidking",
          url: freshStreamUrl,
          protocol: "hls" as const,
          confidence: 0.9,
          cachePolicy: { ttlClass: "stream-manifest", scope: "local", keyParts: [] },
        },
      ],
      subtitles: [],
      trace: {
        id: "trace:fresh",
        startedAt: new Date().toISOString(),
        title: { id: "12345", kind: "movie", title: "Test Movie" },
        cacheHit: false,
        steps: [],
        failures: [],
      },
      failures: [],
    },
    providerId: "vidking",
    attempts: [{ providerId: "vidking", result: undefined }],
  });
  const events: string[] = [];
  const service = new PlaybackResolveService({ engine, cacheStore: cache });

  const result = await service.resolve({
    title,
    episode: { season: 1, episode: 2 },
    mode: "series",
    providerId: "vidking",
    audioPreference: "original",
    subtitlePreference: "none",
    signal: new AbortController().signal,
    blockedStreamUrls: [blockedStream.url],
    onEvent: (event) => events.push(event.type),
  });

  expect(events).toContain("cache-stale");
  expect(result.cacheStatus).toBe("miss");
  expect(result.stream?.url).toBe(freshStreamUrl);
});

test("PlaybackResolveService selects an alternate provider stream when the preferred URL is blocked", async () => {
  const blockedUrl = "https://cdn.example/repeated-dead.m3u8";
  const alternateUrl = "https://cdn.example/source-b.m3u8";
  const cache = createMemoryCache(null);
  const engine = createMockEngine({
    result: {
      status: "resolved",
      providerId: "vidking",
      selectedStreamId: "stream:vidking:dead",
      streams: [
        {
          id: "stream:vidking:dead",
          providerId: "vidking",
          url: blockedUrl,
          protocol: "hls" as const,
          confidence: 0.9,
          cachePolicy: { ttlClass: "stream-manifest", scope: "local", keyParts: [] },
        },
        {
          id: "stream:vidking:alt",
          providerId: "vidking",
          url: alternateUrl,
          protocol: "hls" as const,
          confidence: 0.8,
          cachePolicy: { ttlClass: "stream-manifest", scope: "local", keyParts: [] },
        },
      ],
      subtitles: [],
      trace: {
        id: "trace:alt",
        startedAt: new Date().toISOString(),
        title: { id: "12345", kind: "movie", title: "Test Movie" },
        cacheHit: false,
        steps: [],
        failures: [],
      },
      failures: [],
    },
    providerId: "vidking",
    attempts: [{ providerId: "vidking", result: undefined }],
  });
  const service = new PlaybackResolveService({ engine, cacheStore: cache });

  const result = await service.resolve({
    title,
    episode: { season: 1, episode: 2 },
    mode: "series",
    providerId: "vidking",
    audioPreference: "original",
    subtitlePreference: "none",
    signal: new AbortController().signal,
    blockedStreamUrls: [blockedUrl],
  });

  expect(result.stream?.url).toBe(alternateUrl);
  expect(result.stream?.providerResolveResult?.selectedStreamId).toBe("stream:vidking:alt");
});

test("PlaybackResolveService validates stale cached stream and returns it when healthy", async () => {
  const staleStream = {
    ...stream,
    timestamp: Date.now() - 3 * 60 * 60 * 1000, // 3 hours old
    url: "https://cdn.example/healthy.m3u8",
  };
  const cache = createMemoryCache(staleStream);
  const engine = createMockEngine({ result: null, providerId: null, attempts: [] });
  const service = new PlaybackResolveService({
    engine,
    cacheStore: cache,
    streamHealth: async (url, headers) => {
      expect(url).toBe(staleStream.url);
      expect(headers).toEqual(staleStream.headers);
      return true;
    },
  });

  const events: string[] = [];
  const result = await service.resolve({
    title,
    episode: { season: 1, episode: 2 },
    mode: "series",
    providerId: "vidking",
    audioPreference: "original",
    subtitlePreference: "none",
    signal: new AbortController().signal,
    onEvent: (e) => events.push(e.type),
  });

  expect(events).toEqual(["cache-health-check", "cache-hit-validated"]);
  expect(result.cacheStatus).toBe("hit");
  expect(result.stream?.cacheProvenance).toBe("revalidated");
});

test("PlaybackResolveService deletes stale cache and refetches when validation fails", async () => {
  const staleStream = {
    ...stream,
    timestamp: Date.now() - 3 * 60 * 60 * 1000, // 3 hours old
    url: "https://cdn.example/dead.m3u8",
  };
  const cache = createMemoryCache(staleStream);
  const fallbackStream = { ...stream, url: "https://fallback.example/stream.m3u8" };
  const engine = createMockEngine({
    result: {
      status: "resolved",
      providerId: "fallback",
      streams: [
        {
          id: "stream:fallback:1",
          providerId: "fallback",
          url: fallbackStream.url,
          protocol: "hls" as const,
          confidence: 0.9,
          cachePolicy: { ttlClass: "stream-manifest", scope: "local", keyParts: [] },
        },
      ],
      subtitles: [],
      trace: {
        id: "trace:1",
        startedAt: new Date().toISOString(),
        title: { id: "12345", kind: "movie", title: "Test Movie" },
        cacheHit: false,
        steps: [],
        failures: [],
      },
      failures: [],
    },
    providerId: "fallback",
    attempts: [{ providerId: "fallback", result: undefined }],
  });
  const service = new PlaybackResolveService({
    engine,
    cacheStore: cache,
    streamHealth: async (url) => url !== staleStream.url,
  });

  const events: string[] = [];
  const result = await service.resolve({
    title,
    episode: { season: 1, episode: 2 },
    mode: "series",
    providerId: "vidking",
    audioPreference: "original",
    subtitlePreference: "none",
    signal: new AbortController().signal,
    onEvent: (e) => events.push(e.type),
  });

  // Should have attempted validation, then fallen through to refetch
  expect(events).toContain("cache-stale");
  expect(result.cacheStatus).toBe("miss");
  expect(result.stream?.url).toBe(fallbackStream.url);
});

test("PlaybackResolveService filters fallback providers by media kind and down health", async () => {
  const cache = createMemoryCache(null);
  const observedCandidates: ProviderId[][] = [];
  const providerHealth = createMemoryProviderHealth([
    {
      providerId: "anime-down",
      status: "down",
      checkedAt: new Date().toISOString(),
      consecutiveFailures: 5,
    },
  ]);
  const engine = createMockEngine(
    { result: null, providerId: null, attempts: [] },
    {
      modules: [
        {
          providerId: "primary",
          manifest: createManifest("primary", ["anime"]),
        },
        {
          providerId: "anime-ok",
          manifest: createManifest("anime-ok", ["anime"]),
        },
        {
          providerId: "series-only",
          manifest: createManifest("series-only", ["series", "movie"]),
        },
        {
          providerId: "anime-down",
          manifest: createManifest("anime-down", ["anime"]),
        },
      ],
      onCandidateIds: (candidateIds) => observedCandidates.push([...candidateIds]),
    },
  );
  const service = new PlaybackResolveService({
    engine,
    cacheStore: cache,
    // SAFETY: the health stub satisfies the narrow seam this service consumes.
    providerHealth: providerHealth as never,
  });

  await service.resolve({
    title: { ...title, type: "series" },
    episode: { season: 1, episode: 2 },
    mode: "anime",
    providerId: "primary",
    audioPreference: "original",
    subtitlePreference: "none",
    signal: new AbortController().signal,
  });

  expect(observedCandidates).toEqual([["primary", "anime-ok"]]);
});

test("PlaybackResolveService emits provider-health-skipped when down providers are excluded", async () => {
  const cache = createMemoryCache(null);
  const events: Array<{ type: string; providerId?: string }> = [];
  const feedback: string[] = [];
  const providerHealth = createMemoryProviderHealth([
    {
      providerId: "anime-down",
      status: "down",
      checkedAt: new Date().toISOString(),
      consecutiveFailures: 5,
    },
  ]);
  const engine = createMockEngine(
    { result: null, providerId: null, attempts: [] },
    {
      modules: [
        {
          providerId: "primary",
          manifest: createManifest("primary", ["anime"]),
        },
        {
          providerId: "anime-down",
          manifest: createManifest("anime-down", ["anime"]),
        },
      ],
    },
  );
  const service = new PlaybackResolveService({
    engine,
    cacheStore: cache,
    // SAFETY: the health stub satisfies the narrow seam this service consumes.
    providerHealth: providerHealth as never,
  });

  await service.resolve({
    title: { ...title, type: "series" },
    episode: { season: 1, episode: 2 },
    mode: "anime",
    providerId: "primary",
    audioPreference: "original",
    subtitlePreference: "none",
    signal: new AbortController().signal,
    onEvent: (event) => events.push(event),
    onFeedback: (payload) => {
      if (payload.note) feedback.push(payload.note);
    },
  });

  expect(events).toContainEqual(
    expect.objectContaining({
      type: "provider-health-skipped",
      providerId: "anime-down",
      effectiveStatus: "down",
    }),
  );
  expect(feedback.some((note) => note.includes("/reset-provider-health"))).toBe(true);
});

test("PlaybackResolveService reads provider priority at resolve time", async () => {
  const cache = createMemoryCache(null);
  const observedCandidates: ProviderId[][] = [];
  let priority = {
    providerPriority: ["primary", "fallback-a", "fallback-b"],
    animeProviderPriority: [],
  };
  const engine = createMockEngine(
    { result: null, providerId: null, attempts: [] },
    {
      modules: [
        {
          providerId: "primary",
          manifest: createManifest("primary", ["series", "movie"]),
        },
        {
          providerId: "fallback-a",
          manifest: createManifest("fallback-a", ["series", "movie"]),
        },
        {
          providerId: "fallback-b",
          manifest: createManifest("fallback-b", ["series", "movie"]),
        },
      ],
      onCandidateIds: (candidateIds) => observedCandidates.push([...candidateIds]),
    },
  );
  const service = new PlaybackResolveService({
    engine,
    cacheStore: cache,
    getProviderPriority: () => priority,
  });

  const resolveInput = {
    title,
    episode: { season: 1, episode: 2 },
    mode: "series" as const,
    providerId: "primary",
    audioPreference: "original",
    subtitlePreference: "none",
  };

  await service.resolve({ ...resolveInput, signal: new AbortController().signal });
  priority = {
    providerPriority: ["primary", "fallback-b", "fallback-a"],
    animeProviderPriority: [],
  };
  await service.resolve({ ...resolveInput, signal: new AbortController().signal });

  expect(observedCandidates).toEqual([
    ["primary", "fallback-a", "fallback-b"],
    ["primary", "fallback-b", "fallback-a"],
  ]);
});

test("PlaybackResolveService sends refresh intent and ignores provider health on explicit recompute", async () => {
  const cache = createMemoryCache(null);
  const observedCandidates: ProviderId[][] = [];
  const observedResolveInputs: ProviderResolveInput[] = [];
  const engine = createMockEngine(
    {
      result: {
        status: "resolved",
        providerId: "fallback-down",
        streams: [
          {
            id: "stream:fallback-down:1",
            providerId: "fallback-down",
            url: "https://fallback-down.example/live.m3u8",
            protocol: "hls" as const,
            confidence: 0.9,
            cachePolicy: { ttlClass: "stream-manifest", scope: "local", keyParts: [] },
          },
        ],
        subtitles: [],
        trace: {
          id: "trace:recompute",
          startedAt: new Date().toISOString(),
          title: { id: "12345", kind: "series", title: "Test Movie" },
          cacheHit: false,
          steps: [],
          failures: [],
        },
        failures: [],
      },
      providerId: "fallback-down",
      attempts: [{ providerId: "fallback-down", result: undefined }],
    },
    {
      modules: [
        {
          providerId: "primary",
          manifest: createManifest("primary", ["series", "movie"]),
        },
        {
          providerId: "fallback-down",
          manifest: createManifest("fallback-down", ["series", "movie"]),
        },
      ],
      onResolveInput: (input) => {
        observedResolveInputs.push(input);
      },
      onCandidateIds: (candidateIds) => {
        observedCandidates.push([...candidateIds]);
      },
    },
  );
  const service = new PlaybackResolveService({
    engine,
    cacheStore: cache,
    // SAFETY: the stubbed health store satisfies the service's health seam.
    providerHealth: createMemoryProviderHealth([
      {
        providerId: "fallback-down",
        status: "down",
        checkedAt: "2026-05-28T00:00:00.000Z",
      },
    ]) as never,
  });

  const result = await service.resolve({
    title,
    episode: { season: 1, episode: 2 },
    mode: "series",
    providerId: "primary",
    audioPreference: "original",
    subtitlePreference: "none",
    signal: new AbortController().signal,
    resolveIntent: "refresh",
    ignoreProviderHealth: true,
    ignoreTitleHealthSuggestion: true,
    recoveryMode: "fallback-first",
  });

  expect(observedResolveInputs[0]?.intent).toBe("refresh");
  expect(observedCandidates).toEqual([["primary", "fallback-down"]]);
  expect(result.providerId).toBe("fallback-down");
});

test("PlaybackResolveService hands a freshly resolved stream to mpv without a preflight round-trip", async () => {
  const cache = createMemoryCache(null);
  const observedCandidates: ProviderId[][] = [];
  const resolvedByProvider = new Map<ProviderId, ProviderResolveResult>([
    [
      "primary",
      {
        status: "resolved",
        providerId: "primary",
        selectedStreamId: "stream:primary:dead",
        streams: [
          {
            id: "stream:primary:dead",
            providerId: "primary",
            url: "https://primary.example/dead.m3u8",
            protocol: "hls" as const,
            confidence: 0.9,
            cachePolicy: { ttlClass: "stream-manifest", scope: "local", keyParts: [] },
          },
        ],
        subtitles: [],
        trace: {
          id: "trace:primary",
          startedAt: new Date().toISOString(),
          title: { id: "12345", kind: "series", title: "Test Movie" },
          cacheHit: false,
          steps: [],
          failures: [],
        },
        failures: [],
      },
    ],
    [
      "fallback",
      {
        status: "resolved",
        providerId: "fallback",
        selectedStreamId: "stream:fallback:live",
        streams: [
          {
            id: "stream:fallback:live",
            providerId: "fallback",
            url: "https://fallback.example/live.m3u8",
            protocol: "hls" as const,
            confidence: 0.9,
            cachePolicy: { ttlClass: "stream-manifest", scope: "local", keyParts: [] },
          },
        ],
        subtitles: [],
        trace: {
          id: "trace:fallback",
          startedAt: new Date().toISOString(),
          title: { id: "12345", kind: "series", title: "Test Movie" },
          cacheHit: false,
          steps: [],
          failures: [],
        },
        failures: [],
      },
    ],
  ]);
  // SAFETY: the engine stub truncates ProviderEngine to the members this test drives.
  const engine = {
    modules: [
      {
        providerId: "primary",
        manifest: createManifest("primary", ["series", "movie"]),
      },
      {
        providerId: "fallback",
        manifest: createManifest("fallback", ["series", "movie"]),
      },
    ],
    get: () => undefined,
    getProviderIds: () => [],
    getManifest: (providerId: ProviderId) =>
      createManifest(
        providerId,
        providerId === "primary" || providerId === "fallback" ? ["series", "movie"] : [],
      ),
    // SAFETY: the resolve stub truncates the result shape the coordinator reads.
    resolve: async () => ({}) as ProviderResolveResult,
    resolveWithFallback: async (
      _input: ProviderResolveInput,
      candidateIds: readonly ProviderId[],
    ) => {
      observedCandidates.push([...candidateIds]);
      const providerId = candidateIds[0];
      const result = providerId ? resolvedByProvider.get(providerId) : undefined;
      return {
        result: result ?? null,
        providerId: result ? providerId : null,
        attempts: providerId && result ? [{ providerId, result }] : [],
      };
    },
  } as never;
  const healthChecks: string[] = [];
  const service = new PlaybackResolveService({
    engine,
    cacheStore: cache,
    streamHealth: async (url) => {
      healthChecks.push(url);
      return !url.includes("dead");
    },
  });

  const result = await service.resolve({
    title,
    episode: { season: 1, episode: 2 },
    mode: "series",
    providerId: "primary",
    audioPreference: "original",
    subtitlePreference: "none",
    signal: new AbortController().signal,
  });

  expect(observedCandidates).toEqual([["primary", "fallback"]]);
  expect(healthChecks).toEqual([]);
  expect(result.providerId).toBe("primary");
  expect(result.stream?.url).toBe("https://primary.example/dead.m3u8");
  expect(result.attempts).toEqual([
    expect.objectContaining({
      providerId: "primary",
      stream: expect.objectContaining({ url: "https://primary.example/dead.m3u8" }),
      failure: undefined,
    }),
  ]);
  expect(result.providerTimeline?.status).toBe("resolved");
  expect(cache.setKeys).toHaveLength(1);
});

test("PlaybackResolveService starts from the provider that worked for this title, then the selected one", async () => {
  const cache = createMemoryCache(null);
  const observedCandidates: ProviderId[][] = [];
  const engine = createMockEngine(
    {
      result: {
        status: "resolved",
        providerId: "fallback",
        streams: [
          {
            id: "stream:fallback:1",
            providerId: "fallback",
            url: "https://fallback.example/stream.m3u8",
            protocol: "hls" as const,
            confidence: 0.9,
            cachePolicy: { ttlClass: "stream-manifest", scope: "local", keyParts: [] },
          },
        ],
        subtitles: [],
        trace: {
          id: "trace:fallback",
          startedAt: new Date().toISOString(),
          title: { id: "12345", kind: "series", title: "Test Movie" },
          cacheHit: false,
          steps: [],
          failures: [],
        },
        failures: [],
      },
      providerId: "fallback",
      attempts: [{ providerId: "fallback", result: undefined }],
    },
    {
      modules: [
        {
          providerId: "primary",
          manifest: createManifest("primary", ["series", "movie"]),
        },
        {
          providerId: "fallback",
          manifest: createManifest("fallback", ["series", "movie"]),
        },
      ],
      onCandidateIds: (candidateIds) => observedCandidates.push([...candidateIds]),
    },
  );
  const service = new PlaybackResolveService({
    engine,
    cacheStore: cache,
    titleProviderHealth: {
      recordFailure: () => {},
      recordCleanSuccess: () => {},
      getSwitchSuggestion: () => ({
        providerId: "primary",
        suggestedProviderId: "fallback",
      }),
    },
  });

  await service.resolve({
    title,
    episode: { season: 1, episode: 2 },
    mode: "series",
    providerId: "primary",
    audioPreference: "original",
    subtitlePreference: "none",
    signal: new AbortController().signal,
  });

  expect(observedCandidates).toEqual([["fallback", "primary"]]);
});

test("PlaybackResolveService guided mode walks full configured provider priority", async () => {
  const cache = createMemoryCache(null);
  const observedCandidates: ProviderId[][] = [];
  const engine = createMockEngine(
    { result: null, providerId: null, attempts: [] },
    {
      modules: [
        {
          providerId: "primary",
          manifest: createManifest("primary", ["series", "movie"]),
        },
        {
          providerId: "fallback-a",
          manifest: createManifest("fallback-a", ["series", "movie"]),
        },
        {
          providerId: "fallback-b",
          manifest: createManifest("fallback-b", ["series", "movie"]),
        },
      ],
      onCandidateIds: (candidateIds) => observedCandidates.push([...candidateIds]),
    },
  );
  const service = new PlaybackResolveService({ engine, cacheStore: cache });

  await service.resolve({
    title,
    episode: { season: 1, episode: 2 },
    mode: "series",
    providerId: "primary",
    audioPreference: "original",
    subtitlePreference: "none",
    signal: new AbortController().signal,
  });

  expect(observedCandidates).toEqual([["primary", "fallback-a", "fallback-b"]]);
});

test("PlaybackResolveService skips duplicate health check when provider attested reachability", async () => {
  const cache = createMemoryCache(null);
  let probeCalls = 0;
  const verifiedUrl = "https://cdn.example/verified.m3u8";
  const engine = createMockEngine({
    result: {
      status: "resolved",
      providerId: "vidking",
      selectedStreamId: "stream:vidking:1",
      streamReachabilityVerified: true,
      streams: [
        {
          id: "stream:vidking:1",
          providerId: "vidking",
          url: verifiedUrl,
          protocol: "hls" as const,
          confidence: 0.9,
          cachePolicy: { ttlClass: "stream-manifest", scope: "local", keyParts: [] },
        },
      ],
      subtitles: [],
      trace: {
        id: "trace:1",
        startedAt: new Date().toISOString(),
        title: { id: "12345", kind: "series", title: "Test Movie" },
        cacheHit: false,
        steps: [],
        failures: [],
      },
      failures: [],
    },
    providerId: "vidking",
    attempts: [{ providerId: "vidking", result: undefined }],
  });
  const service = new PlaybackResolveService({
    engine,
    cacheStore: cache,
    streamHealthService: new StreamHealthService({
      fetchImpl: async () => {
        probeCalls += 1;
        return new Response("", { status: 404 });
      },
    }),
  });

  const events: string[] = [];
  const result = await service.resolve({
    title,
    episode: { season: 1, episode: 2 },
    mode: "series",
    providerId: "vidking",
    audioPreference: "original",
    subtitlePreference: "none",
    signal: new AbortController().signal,
    onEvent: (e) => events.push(e.type),
  });

  expect(result.stream?.url).toBe(verifiedUrl);
  expect(probeCalls).toBe(0);
  expect(events).not.toContain("cache-health-check");
});

test("PlaybackResolveService manual recovery mode does not auto-fallback", async () => {
  const cache = createMemoryCache(null);
  const observedCandidates: ProviderId[][] = [];
  const engine = createMockEngine(
    { result: null, providerId: null, attempts: [] },
    {
      modules: [
        {
          providerId: "primary",
          manifest: createManifest("primary", ["series", "movie"]),
        },
        {
          providerId: "fallback",
          manifest: createManifest("fallback", ["series", "movie"]),
        },
      ],
      onCandidateIds: (candidateIds) => observedCandidates.push([...candidateIds]),
    },
  );
  const service = new PlaybackResolveService({ engine, cacheStore: cache });

  await service.resolve({
    title,
    episode: { season: 1, episode: 2 },
    mode: "series",
    providerId: "primary",
    audioPreference: "original",
    subtitlePreference: "none",
    recoveryMode: "manual",
    signal: new AbortController().signal,
  });

  expect(observedCandidates).toEqual([["primary"]]);
});

test("PlaybackResolveService persists consecutive provider failures before marking down", async () => {
  const cache = createMemoryCache(null);
  const now = new Date().toISOString();
  const providerHealth = createMemoryProviderHealth();
  const engine = createMockEngine({
    result: null,
    providerId: null,
    attempts: [
      {
        providerId: "primary",
        result: {
          ...createEmptyProviderResult("primary"),
          healthDelta: {
            providerId: "primary",
            outcome: "failure",
            resolveMs: 100,
            at: now,
          },
        },
      },
    ],
  });
  const service = new PlaybackResolveService({
    engine,
    cacheStore: cache,
    // SAFETY: the health stub satisfies the narrow seam this service consumes.
    providerHealth: providerHealth as never,
  });

  for (let attempt = 0; attempt < 5; attempt += 1) {
    await service.resolve({
      title,
      episode: { season: 1, episode: 2 },
      mode: "series",
      providerId: "primary",
      audioPreference: "original",
      subtitlePreference: "none",
      signal: new AbortController().signal,
    });
  }

  const health = providerHealth.get("primary");
  expect(health?.consecutiveFailures).toBe(5);
  expect(health?.status).toBe("down");
});

test("PlaybackResolveService reports failures only once a provider is down", async () => {
  // The container uses this to fetch a published hotfix now rather than at
  // the next 6-hour check, and throttles it. Healthy or degraded failures do
  // not report; every failure while down does, so a provider that stays down
  // after a throttled check is checked again once the window passes.
  const providerHealth = createMemoryProviderHealth();
  const downs: string[] = [];
  const engine = createMockEngine({
    result: null,
    providerId: null,
    attempts: [
      {
        providerId: "primary",
        result: {
          ...createEmptyProviderResult("primary"),
          healthDelta: {
            providerId: "primary",
            outcome: "failure",
            resolveMs: 100,
            at: new Date().toISOString(),
          },
        },
      },
    ],
  });
  const service = new PlaybackResolveService({
    engine,
    cacheStore: createMemoryCache(null),
    // SAFETY: the health stub satisfies the narrow seam this service consumes.
    providerHealth: providerHealth as never,
    onProviderDown: (providerId) => downs.push(providerId),
  });

  for (let attempt = 0; attempt < 8; attempt += 1) {
    await service.resolve({
      title,
      episode: { season: 1, episode: 2 },
      mode: "series",
      providerId: "primary",
      audioPreference: "original",
      subtitlePreference: "none",
      signal: new AbortController().signal,
    });
  }

  expect(providerHealth.get("primary")?.status).toBe("down");
  // Down from the 5th consecutive failure: attempts 5–8 report.
  expect(downs).toEqual(["primary", "primary", "primary", "primary"]);
});

test("PlaybackResolveService does not poison provider health for offline network results", async () => {
  const providerHealth = createMemoryProviderHealth();
  const offlineResult = {
    ...createEmptyProviderResult("primary"),
    failures: [
      {
        providerId: "primary",
        code: "network-error" as const,
        message: "getaddrinfo ENOTFOUND provider.example",
        retryable: false,
        at: new Date().toISOString(),
      },
    ],
    healthDelta: {
      providerId: "primary",
      outcome: "failure" as const,
      at: new Date().toISOString(),
    },
  };
  const engine = createMockEngine({
    result: null,
    providerId: null,
    attempts: [{ providerId: "primary", result: offlineResult }],
  });
  const service = new PlaybackResolveService({
    engine,
    cacheStore: createMemoryCache(null),
    // SAFETY: the health stub satisfies the narrow seam this service consumes.
    providerHealth: providerHealth as never,
  });

  await service.resolve({
    title,
    episode: { season: 1, episode: 2 },
    mode: "series",
    providerId: "primary",
    audioPreference: "original",
    subtitlePreference: "none",
    signal: new AbortController().signal,
  });

  expect(providerHealth.get("primary")).toBeUndefined();
});

test("PlaybackResolveService does not count provider failures observed on a degraded uplink", async () => {
  const providerHealth = createMemoryProviderHealth();
  // Simulate the connectivity seam reporting a provably-shaky network — the
  // provider's timeout may be our packet loss, not their fault.
  // SAFETY: the observer stub supplies the single snapshot this test drives.
  bindNetworkObserver({
    connectivity: {
      getSnapshot: () => ({
        status: "limited" as const,
        checkedAt: Date.now(),
        evidence: "provider-error" as const,
      }),
    },
  } as never);
  try {
    const timeoutResult = {
      ...createEmptyProviderResult("primary"),
      healthDelta: {
        providerId: "primary",
        outcome: "timeout" as const,
        at: new Date().toISOString(),
      },
    };
    const engine = createMockEngine({
      result: null,
      providerId: null,
      attempts: [{ providerId: "primary", result: timeoutResult }],
    });
    const service = new PlaybackResolveService({
      engine,
      cacheStore: createMemoryCache(null),
      // SAFETY: the health stub satisfies the narrow seam this service consumes.
      providerHealth: providerHealth as never,
    });

    await service.resolve({
      title,
      episode: { season: 1, episode: 2 },
      mode: "series",
      providerId: "primary",
      audioPreference: "original",
      subtitlePreference: "none",
      signal: new AbortController().signal,
    });

    expect(providerHealth.get("primary")).toBeUndefined();
  } finally {
    bindNetworkObserver(undefined);
  }
});

test("PlaybackResolveService still counts provider failures when the uplink is healthy", async () => {
  const providerHealth = createMemoryProviderHealth();
  // SAFETY: the observer stub supplies the single snapshot this test drives.
  bindNetworkObserver({
    connectivity: {
      getSnapshot: () => ({
        status: "online" as const,
        checkedAt: Date.now(),
        evidence: "provider-error" as const,
      }),
    },
  } as never);
  try {
    const timeoutResult = {
      ...createEmptyProviderResult("primary"),
      healthDelta: {
        providerId: "primary",
        outcome: "timeout" as const,
        at: new Date().toISOString(),
      },
    };
    const engine = createMockEngine({
      result: null,
      providerId: null,
      attempts: [{ providerId: "primary", result: timeoutResult }],
    });
    const service = new PlaybackResolveService({
      engine,
      cacheStore: createMemoryCache(null),
      // SAFETY: the health stub satisfies the narrow seam this service consumes.
      providerHealth: providerHealth as never,
    });

    await service.resolve({
      title,
      episode: { season: 1, episode: 2 },
      mode: "series",
      providerId: "primary",
      audioPreference: "original",
      subtitlePreference: "none",
      signal: new AbortController().signal,
    });

    expect(providerHealth.get("primary")?.consecutiveFailures).toBe(1);
  } finally {
    bindNetworkObserver(undefined);
  }
});

test("PlaybackResolveService records no provider health from a cancelled resolve", async () => {
  // A caller abort is a decision, not evidence. An attempt that settled while
  // the abort raced can still arrive carrying a stale healthDelta/failure —
  // without the abort guard this used to mark a healthy provider down.
  const providerHealth = createMemoryProviderHealth();
  const titleFailures: string[] = [];
  const controller = new AbortController();
  // SAFETY: deliberately partial test stub — the test only exercises the members it defines.
  const engine = {
    modules: [],
    get: () => undefined,
    getProviderIds: () => [],
    getManifest: () => undefined,
    // SAFETY: deliberately partial test stub — the test only exercises the members it defines.
    resolve: async () => ({}) as ProviderResolveResult,
    resolveWithFallback: async (): Promise<ProviderEngineResolveOutput> => {
      controller.abort();
      return {
        result: null,
        providerId: null,
        attempts: [
          {
            // SAFETY: deliberately partial test stub — the test only exercises the members it defines.
            providerId: "primary" as ProviderId,
            failure: {
              // SAFETY: deliberately partial test stub — the test only exercises the members it defines.
              providerId: "primary" as ProviderId,
              code: "timeout",
              message: "attempt settled while the caller cancelled",
              retryable: true,
              at: new Date().toISOString(),
            },
            result: {
              // SAFETY: deliberately partial test stub — the test only exercises the members it defines.
              ...createEmptyProviderResult("primary" as ProviderId),
              healthDelta: {
                // SAFETY: deliberately partial test stub — the test only exercises the members it defines.
                providerId: "primary" as ProviderId,
                outcome: "failure" as const,
                resolveMs: 50,
                at: new Date().toISOString(),
              },
            },
          },
        ],
      };
    },
    // SAFETY: deliberately partial test stub — the test only exercises the members it defines.
  } as never;
  const service = new PlaybackResolveService({
    engine,
    cacheStore: createMemoryCache(null),
    // SAFETY: deliberately partial test stub — the test only exercises the members it defines.
    providerHealth: providerHealth as never,
    // SAFETY: deliberately partial test stub — the test only exercises the members it defines.
    titleProviderHealth: {
      recordFailure: (
        _titleId: string,
        _providerId: string,
        _fallbackId: string | undefined,
        kind: CountableTitleProviderFailure | ProviderHealthEvidence,
      ) => titleFailures.push(String(kind)),
      recordCleanSuccess: (_titleId: string, providerId: string) =>
        titleFailures.push(`clean:${providerId}`),
    } as never,
  });

  await service.resolve({
    title,
    episode: { season: 1, episode: 2 },
    mode: "series",
    providerId: "primary",
    audioPreference: "original",
    subtitlePreference: "none",
    signal: controller.signal,
  });

  // SAFETY: deliberately partial test stub — the test only exercises the members it defines.
  expect(providerHealth.get("primary" as ProviderId)).toBeUndefined();
  expect(titleFailures).toEqual([]);
});

test("PlaybackResolveService persists timeout evidence when its total deadline expires", async () => {
  const caller = new AbortController();
  const deadline = new AbortController();
  const providerHealth = createMemoryProviderHealth();
  const providerId: ProviderId = "primary";
  const engine = createMockEngine({ result: null, providerId: null, attempts: [] });
  engine.resolveWithFallback = async () => {
    deadline.abort(new DOMException("The operation timed out", "TimeoutError"));
    return {
      result: null,
      providerId: null,
      attempts: [
        {
          providerId,
          result: {
            ...createEmptyProviderResult(providerId),
            healthDelta: {
              providerId,
              outcome: "failure",
              resolveMs: 500,
              at: new Date().toISOString(),
            },
          },
        },
      ],
    };
  };
  const service = new PlaybackResolveService({
    engine,
    cacheStore: createMemoryCache(null),
    providerHealth,
    deadlineSignal: (signal) =>
      AbortSignal.any(signal ? [signal, deadline.signal] : [deadline.signal]),
  });
  const result = await service.resolve({
    title,
    episode: { season: 1, episode: 2 },
    mode: "series",
    providerId,
    audioPreference: "original",
    subtitlePreference: "none",
    signal: caller.signal,
  });
  expect(result.stream).toBeNull();
  expect(caller.signal.aborted).toBe(false);
  expect(providerHealth.get(providerId)?.consecutiveFailures).toBe(1);
});

test("PlaybackResolveService passes abort signal into stale cache health checks", async () => {
  const staleStream = {
    ...stream,
    timestamp: Date.now() - 3 * 60 * 60 * 1000,
    url: "https://cdn.example/slow-stale.m3u8",
  };
  const cache = createMemoryCache(staleStream);
  const engine = createMockEngine({ result: null, providerId: null, attempts: [] });
  const controller = new AbortController();
  let observedSignal: AbortSignal | undefined;
  const service = new PlaybackResolveService({
    engine,
    cacheStore: cache,
    streamHealth: async (_url, _headers, signal) => {
      observedSignal = signal;
      return true;
    },
  });

  await service.resolve({
    title,
    episode: { season: 1, episode: 2 },
    mode: "series",
    providerId: "vidking",
    audioPreference: "original",
    subtitlePreference: "none",
    signal: controller.signal,
  });

  // The probe receives the resolve's deadline-wrapped signal, not the raw
  // caller signal — what must hold is that the caller's abort still reaches it.
  expect(observedSignal).toBeDefined();
  controller.abort();
  expect(observedSignal?.aborted).toBe(true);
});

test("PlaybackResolveService stops a stalling provider fan-out at its total deadline", async () => {
  const controller = new AbortController();
  const deadline = new AbortController();
  let announceStarted!: () => void;
  const started = new Promise<void>((resolve) => {
    announceStarted = resolve;
  });
  let observedSignal: AbortSignal | undefined;
  // SAFETY: the engine stub truncates ProviderEngine to the members this test drives.
  const engine = {
    modules: [
      {
        providerId: "primary",
        manifest: createManifest("primary", ["movie"]),
      },
    ],
    get: () => undefined,
    getProviderIds: () => ["primary"],
    getManifest: () => createManifest("primary", ["movie"]),
    resolve: async () => createEmptyProviderResult("primary"),
    resolveWithFallback: async (
      _input: ProviderResolveInput,
      _candidateIds: readonly ProviderId[],
      signal?: AbortSignal,
    ): Promise<ProviderEngineResolveOutput> => {
      observedSignal = signal;
      announceStarted();
      if (!signal?.aborted) {
        await new Promise<void>((resolve) => signal?.addEventListener("abort", () => resolve()));
      }
      return { result: null, providerId: null, attempts: [] };
    },
  } as never;
  const service = new PlaybackResolveService({
    engine,
    cacheStore: createMemoryCache(null),
    deadlineSignal: (signal) =>
      AbortSignal.any(signal ? [signal, deadline.signal] : [deadline.signal]),
  });

  const pending = service.resolve({
    title,
    episode: { season: 1, episode: 2 },
    mode: "series",
    providerId: "primary",
    audioPreference: "original",
    subtitlePreference: "none",
    signal: controller.signal,
  });
  await started;
  deadline.abort(new DOMException("The operation timed out", "TimeoutError"));
  const outcome = await pending;
  expect(observedSignal).not.toBe(controller.signal);
  expect(controller.signal.aborted).toBe(false);
  expect(observedSignal?.reason).toBe(deadline.signal.reason);
  expect(outcome.stream).toBeNull();
});

test("PlaybackResolveService routes AniDB identity and absolute episode into the production engine", async () => {
  let observed: ProviderResolveInput | null = null;
  const engine = createMockEngine(createResolvedEngineOutput("anidb"), {
    modules: [
      {
        providerId: "anidb",
        manifest: createManifest("anidb", ["anime"], "provider-native"),
      },
    ],
    onResolveInput: (input) => {
      observed = input;
    },
  });
  const service = new PlaybackResolveService({ engine, cacheStore: createMemoryCache(null) });

  await service.resolve({
    title: {
      id: "151807",
      type: "series",
      name: "Solo Leveling",
      isAnime: true,
      externalIds: { anilistId: "151807" },
    },
    episode: { season: 2, episode: 1, absoluteEpisode: 13 },
    mode: "anime",
    providerId: "anidb",
    audioPreference: "original",
    subtitlePreference: "en",
    signal: new AbortController().signal,
  });

  // SAFETY: the spy captured the exact resolve input the service emitted.
  const input = observed as ProviderResolveInput | null;
  expect(input?.title.id).toBe("151807");
  expect(input?.title.anilistId).toBe("151807");
  expect(input?.episode).toEqual({ season: 2, episode: 1, absoluteEpisode: 13 });
});

test("PlaybackResolveService rejects blocked prefetched streams and falls through to resolve", async () => {
  const blockedUrl = "https://cdn.example/prefetch-dead.m3u8";
  const freshStreamUrl = "https://cdn.example/refetched-good.m3u8";
  const cache = createMemoryCache(null);
  const engine = createMockEngine({
    result: {
      status: "resolved",
      providerId: "vidking",
      streams: [
        {
          id: "stream:vidking:fresh",
          providerId: "vidking",
          url: freshStreamUrl,
          protocol: "hls" as const,
          confidence: 0.9,
          cachePolicy: { ttlClass: "stream-manifest", scope: "local", keyParts: [] },
        },
      ],
      subtitles: [],
      trace: {
        id: "trace:fresh",
        startedAt: new Date().toISOString(),
        title: { id: "12345", kind: "movie", title: "Test Movie" },
        cacheHit: false,
        steps: [],
        failures: [],
      },
      failures: [],
    },
    providerId: "vidking",
    attempts: [{ providerId: "vidking", result: undefined }],
  });
  const events: string[] = [];
  const service = new PlaybackResolveService({ engine, cacheStore: cache });

  const result = await service.resolve({
    title,
    episode: { season: 1, episode: 2 },
    mode: "series",
    providerId: "vidking",
    audioPreference: "original",
    subtitlePreference: "none",
    signal: new AbortController().signal,
    prefetchedStream: { ...stream, url: blockedUrl, timestamp: Date.now() },
    blockedStreamUrls: [blockedUrl],
    onEvent: (event) => events.push(event.type),
  });

  expect(events).toContain("cache-stale");
  expect(result.cacheStatus).toBe("miss");
  expect(result.stream?.url).toBe(freshStreamUrl);
});

test("PlaybackResolveService rejects stale prefetched streams and falls through to resolve", async () => {
  const stalePrefetchedUrl = "https://cdn.example/prefetch-stale.m3u8";
  const freshStreamUrl = "https://cdn.example/refetched-good.m3u8";
  const cache = createMemoryCache(null);
  const engine = createMockEngine({
    result: {
      status: "resolved",
      providerId: "vidking",
      streams: [
        {
          id: "stream:vidking:fresh",
          providerId: "vidking",
          url: freshStreamUrl,
          protocol: "hls" as const,
          confidence: 0.9,
          cachePolicy: { ttlClass: "stream-manifest", scope: "local", keyParts: [] },
        },
      ],
      subtitles: [],
      trace: {
        id: "trace:fresh",
        startedAt: new Date().toISOString(),
        title: { id: "12345", kind: "movie", title: "Test Movie" },
        cacheHit: false,
        steps: [],
        failures: [],
      },
      failures: [],
    },
    providerId: "vidking",
    attempts: [{ providerId: "vidking", result: undefined }],
  });
  const events: string[] = [];
  const service = new PlaybackResolveService({ engine, cacheStore: cache });
  const now = Date.now();

  const result = await service.resolve({
    title,
    episode: { season: 1, episode: 2 },
    mode: "series",
    providerId: "vidking",
    audioPreference: "original",
    subtitlePreference: "none",
    signal: new AbortController().signal,
    prefetchedStream: {
      ...stream,
      url: stalePrefetchedUrl,
      timestamp: now - MAX_IN_MEMORY_STREAM_REPLAY_AGE_MS - 1,
    },
    onEvent: (event) => events.push(event.type),
  });

  expect(events).toContain("cache-stale");
  expect(result.cacheStatus).toBe("miss");
  expect(result.stream?.url).toBe(freshStreamUrl);
});

test("PlaybackResolveService adopts fresh prefetched streams without provider resolve", async () => {
  const prefetchedUrl = "https://cdn.example/prefetch-good.m3u8";
  const cache = createMemoryCache(null);
  let providerCalled = false;
  const engine = createMockEngine(
    { result: null, providerId: null, attempts: [] },
    {
      onResolveInput: () => {
        providerCalled = true;
      },
    },
  );
  const service = new PlaybackResolveService({ engine, cacheStore: cache });

  const result = await service.resolve({
    title,
    episode: { season: 1, episode: 2 },
    mode: "series",
    providerId: "vidking",
    audioPreference: "original",
    subtitlePreference: "none",
    signal: new AbortController().signal,
    prefetchedStream: { ...stream, url: prefetchedUrl, timestamp: Date.now() },
  });

  expect(providerCalled).toBe(false);
  expect(result.cacheStatus).toBe("prefetched");
  expect(result.cacheProvenance).toBe("prefetched");
  expect(result.stream?.url).toBe(prefetchedUrl);
});

for (const replay of ["cache", "prefetch"] as const) {
  test(`PlaybackResolveService excludes disabled providers before ${replay} replay`, async () => {
    const engine = createMockEngine(
      { result: null, providerId: null, attempts: [] },
      {
        onCandidateIds: (ids) => expect(ids).toEqual([]),
      },
    );
    const service = new PlaybackResolveService({
      engine,
      cacheStore: createMemoryCache(stream),
      getOrderedModules: () => [],
    });
    const result = await service.resolve({
      title,
      episode: { season: 1, episode: 2 },
      mode: "series",
      providerId: "vidking",
      audioPreference: "original",
      subtitlePreference: "none",
      signal: new AbortController().signal,
      ...(replay === "prefetch" ? { prefetchedStream: stream } : {}),
    });
    expect(result.stream).toBeNull();
    expect(result.cacheStatus).toBe("miss");
  });
}

test("manual mode distinguishes a disabled selection from all sources being off", async () => {
  const engine = createMockEngine(
    { result: null, providerId: null, attempts: [] },
    {
      modules: [
        { providerId: "primary", manifest: createManifest("primary", ["movie"]) },
        { providerId: "fallback", manifest: createManifest("fallback", ["movie"]) },
      ],
      onCandidateIds: (ids) => expect(ids).toEqual([]),
    },
  );
  const service = new PlaybackResolveService({
    engine,
    cacheStore: createMemoryCache(stream),
    getOrderedModules: () => engine.modules.filter((module) => module.providerId !== "primary"),
  });
  const details: string[] = [];
  await service.resolve({
    title,
    episode: { season: 1, episode: 2 },
    mode: "series",
    providerId: "primary",
    recoveryMode: "manual",
    audioPreference: "original",
    subtitlePreference: "none",
    signal: new AbortController().signal,
    onFeedback: (feedback) => {
      if (feedback.detail) details.push(feedback.detail);
    },
  });
  expect(details).toContain("No eligible source for this selection");
  expect(details).not.toContain("Every source is turned off");
});

test("a disabled preferred provider falls through only to admitted alternatives", async () => {
  const engine = createMockEngine(createResolvedEngineOutput("fallback"), {
    modules: [
      { providerId: "primary", manifest: createManifest("primary", ["movie"]) },
      { providerId: "fallback", manifest: createManifest("fallback", ["movie"]) },
    ],
    onCandidateIds: (ids) => expect(ids).toEqual(["fallback"]),
  });
  const service = new PlaybackResolveService({
    engine,
    cacheStore: createMemoryCache(stream),
    getOrderedModules: () => engine.modules.filter((module) => module.providerId !== "primary"),
  });
  const result = await service.resolve({
    title,
    episode: { season: 1, episode: 2 },
    mode: "series",
    providerId: "primary",
    audioPreference: "original",
    subtitlePreference: "none",
    signal: new AbortController().signal,
  });
  expect(result.providerId).toBe("fallback");
  expect(result.stream?.url).toBe("https://fallback.example/stream.m3u8");
});

// SAFETY: the cache fixture's stream shape is narrower than the stored record —
// replay keys off `providerResolveResult`, so only that field is replaced.
const addonProduced = {
  ...stream,
  providerResolveResult: {
    providerId: "stremio-addon-example-abc12345",
    status: "resolved",
    streams: [],
    subtitles: [],
    trace: {},
    failures: [],
  },
} as typeof stream;

test("PlaybackResolveService drops a cached stream produced by an addon that is off", async () => {
  // Stored under a built-in provider's cache slot — only the result's producer
  // id reveals the addon — the replay must still be refused before any probe.
  let providerCalled = false;
  const engine = createMockEngine(
    { result: null, providerId: null, attempts: [] },
    { onResolveInput: () => (providerCalled = true) },
  );
  const service = new PlaybackResolveService({
    engine,
    cacheStore: createMemoryCache(addonProduced),
    getOrderedModules: () => [],
  });

  const result = await service.resolve({
    title,
    episode: { season: 1, episode: 2 },
    mode: "series",
    providerId: "vidking",
    audioPreference: "original",
    subtitlePreference: "none",
    signal: new AbortController().signal,
  });

  expect(result.cacheStatus).toBe("miss");
  expect(result.stream).toBeNull();
  expect(providerCalled).toBe(true);
});

test("PlaybackResolveService drops a prefetched stream produced by an addon that is off", async () => {
  const engine = createMockEngine({ result: null, providerId: null, attempts: [] });
  const service = new PlaybackResolveService({
    engine,
    cacheStore: createMemoryCache(null),
    getOrderedModules: () => [],
  });

  const result = await service.resolve({
    title,
    episode: { season: 1, episode: 2 },
    mode: "series",
    providerId: "vidking",
    audioPreference: "original",
    subtitlePreference: "none",
    signal: new AbortController().signal,
    prefetchedStream: { ...addonProduced, timestamp: Date.now() },
  });

  // Not replayed as "prefetched": provenance is filtered before any adoption.
  expect(result.cacheStatus).toBe("miss");
});

test("PlaybackResolveService excludes addon candidates on the download path even when enabled", async () => {
  const addonId = "stremio-addon-example-abc12345";
  const engine = createMockEngine(createResolvedEngineOutput("vidking"), {
    modules: [
      { providerId: "vidking", manifest: createManifest("vidking", ["movie"]) },
      { providerId: addonId, manifest: createManifest(addonId, ["movie"]) },
    ],
    onCandidateIds: (ids) => expect(ids).toEqual(["vidking"]),
  });
  const service = new PlaybackResolveService({
    engine,
    cacheStore: createMemoryCache(null),
    getOrderedModules: () => engine.modules,
  });

  await service.resolve({
    title,
    episode: { season: 1, episode: 2 },
    mode: "series",
    providerId: "vidking",
    audioPreference: "original",
    subtitlePreference: "none",
    signal: new AbortController().signal,
    excludeStremioAddons: true,
  });
});

test.each(["prefetch", "cache", "inventory"])(
  "automatic retries do not replay a new URL from a failed producer via %s",
  async (layer) => {
    const modules = ["primary", "alternate", "other"].map((providerId) => ({
      providerId,
      manifest: createManifest(providerId, ["movie"]),
    }));
    const orders: string[][] = [];
    const engine = createMockEngine(createResolvedEngineOutput("other"), {
      modules,
      onCandidateIds: (ids) => orders.push([...ids]),
    });
    const providerResolveResult = createResolvedProviderResult("alternate");
    const replay = { ...stream, providerResolveResult };
    const service = new PlaybackResolveService({
      engine,
      cacheStore: createMemoryCache(layer === "cache" ? replay : null),
      // SAFETY: a reachable fresh URL need not be playable by the player.
      streamHealthService: {
        check: async () => ({ healthy: true, checked: true, strategy: "hls-manifest-get" }),
      } as never,
      sourceInventory: {
        get: async () => (layer === "inventory" ? providerResolveResult : null),
        set: async () => {},
        delete: async () => {},
      },
    });
    const input = {
      title,
      episode: { season: 1, episode: 1 },
      mode: "series" as const,
      providerId: "primary",
      audioPreference: "original" as const,
      subtitlePreference: "none",
      signal: new AbortController().signal,
      failedStartupProviders: ["alternate"],
      prefetchedStream: layer === "prefetch" ? replay : undefined,
    };
    // Establish the failure identity from the stream the user actually received.
    const replayed = await service.resolve({ ...input, failedStartupProviders: [] });
    expect(replayed.providerId).toBe("alternate");
    const result = await service.resolve({
      ...input,
      failedStartupProviders: [replayed.providerId],
    });
    expect(result.stream?.url).toBe("https://other.example/stream.m3u8");
    expect(orders).toEqual([["primary", "other", "alternate"]]);
  },
);

test("an explicit pick can still reuse its producer after an automatic failure", async () => {
  const replay = { ...stream, providerResolveResult: createResolvedProviderResult("primary") };
  const service = new PlaybackResolveService({
    engine: createMockEngine(createResolvedEngineOutput("other")),
    cacheStore: createMemoryCache(replay),
  });
  const result = await service.resolve({
    title,
    episode: { season: 1, episode: 1 },
    mode: "series",
    providerId: "primary",
    audioPreference: "original",
    subtitlePreference: "none",
    signal: new AbortController().signal,
    failedStartupProviders: ["primary"],
    keepPrimaryFirst: true,
  });
  expect(result.stream?.url).toBe(stream.url);
});

test("after a Ravok player failure, try an independent host before the other Ravok catalogs", async () => {
  const modules = ["piratexplay", "animelok", "animesalt", "kaizoku"].map((providerId) => ({
    providerId,
    manifest: createManifest(providerId, ["anime"]),
  }));
  const orders: string[][] = [];
  for (const keepPrimaryFirst of [false, true]) {
    const service = new PlaybackResolveService({
      engine: createMockEngine(createResolvedEngineOutput("kaizoku"), {
        modules,
        onCandidateIds: (ids) => orders.push([...ids]),
      }),
      cacheStore: createMemoryCache(null),
    });
    await service.resolve({
      title: { ...title, type: "series", id: "anilist:20", externalIds: { anilistId: "20" } },
      episode: { season: 1, episode: 1 },
      mode: "anime",
      providerId: "piratexplay",
      audioPreference: "original",
      subtitlePreference: "none",
      signal: new AbortController().signal,
      failedStartupProviders: ["piratexplay"],
      keepPrimaryFirst,
    });
  }
  expect(orders).toEqual([
    ["kaizoku", "animelok", "animesalt", "piratexplay"],
    ["piratexplay", "animelok", "animesalt", "kaizoku"],
  ]);
});

test("a disabled built-in cannot replay from an enabled provider's cache slot", async () => {
  const engine = createMockEngine(createResolvedEngineOutput("primary"), {
    modules: ["primary", "disabled"].map((providerId) => ({
      providerId,
      manifest: createManifest(providerId, ["movie"]),
    })),
  });
  const cached = { ...stream, providerResolveResult: createResolvedProviderResult("disabled") };
  const service = new PlaybackResolveService({
    engine,
    cacheStore: createMemoryCache(cached),
    getOrderedModules: () => engine.modules.filter((entry) => entry.providerId === "primary"),
  });
  const result = await service.resolve({
    title,
    episode: { season: 1, episode: 1 },
    mode: "series",
    providerId: "primary",
    audioPreference: "original",
    subtitlePreference: "none",
    signal: new AbortController().signal,
  });
  expect(result.providerId).toBe("primary");
  expect(result.stream?.url).toBe("https://primary.example/stream.m3u8");
});

test("a manually selected provider cannot return another provider from its cache slot", async () => {
  const cached = { ...stream, providerResolveResult: createResolvedProviderResult("alternate") };
  const service = new PlaybackResolveService({
    engine: createMockEngine(createResolvedEngineOutput("primary")),
    cacheStore: createMemoryCache(cached),
  });
  const result = await service.resolve({
    title,
    episode: { season: 1, episode: 1 },
    mode: "series",
    providerId: "primary",
    audioPreference: "original",
    subtitlePreference: "none",
    recoveryMode: "manual",
    signal: new AbortController().signal,
  });
  expect(result.providerId).toBe("primary");
  expect(result.stream?.url).toBe("https://primary.example/stream.m3u8");
});

test("a partial mirror inventory plays immediately but is not saved as a complete choice list", async () => {
  const cacheStore = createMemoryCache(null);
  let inventories = 0;
  const service = new PlaybackResolveService({
    engine: createMockEngine({
      ...createResolvedEngineOutput("primary"),
      result: { ...createResolvedProviderResult("primary"), inventoryIncomplete: true },
    }),
    cacheStore,
    sourceInventory: {
      get: async () => null,
      set: async () => {
        inventories++;
      },
      delete: async () => {},
    },
  });
  const result = await service.resolve({
    title,
    episode: { season: 1, episode: 1 },
    mode: "series",
    providerId: "primary",
    audioPreference: "original",
    subtitlePreference: "none",
    signal: new AbortController().signal,
  });
  expect(result.stream?.url).toBe("https://primary.example/stream.m3u8");
  expect(cacheStore.setKeys).toEqual([]);
  expect(inventories).toBe(0);
});

test("PlaybackResolveService breaks stale title suggestion loops when the suggested fallback fails", async () => {
  const rows = new Map<string, TitleProviderHealthRecord>();
  const titleProviderHealth = new TitleProviderHealthService(
    {
      get: (titleId, providerId) => rows.get(`${titleId}:${providerId}`),
      set: (record) => {
        rows.set(`${record.titleId}:${record.providerId}`, record);
      },
      delete: (titleId, providerId) => {
        rows.delete(`${titleId}:${providerId}`);
      },
      deleteAllForTitle: () => 0,
      deleteAll: () => 0,
    },
    () => new Date("2026-06-23T12:00:00.000Z"),
  );
  // Seed primary -> fallback-a suggestion from earlier failures, plus an old
  // failure on fallback-b so we also verify fallback-b heals when it wins.
  titleProviderHealth.recordFailure(title.id, "primary", "fallback-a", "no-streams");
  titleProviderHealth.recordFailure(title.id, "primary", "fallback-a", "no-streams");
  titleProviderHealth.recordFailure(title.id, "fallback-b", undefined, "timeout");

  const modules = ["primary", "fallback-a", "fallback-b"].map((providerId) => ({
    providerId,
    manifest: {
      ...createManifest(providerId, ["movie", "series"]),
      cachePolicy: {
        ttlClass: "stream-manifest" as const,
        scope: "local" as const,
        keyParts: ["provider", providerId, "title", "season", "episode"],
      },
    },
  }));
  const observedCandidates: ProviderId[][] = [];
  const providerHealth = createMemoryProviderHealth([
    {
      providerId: "primary",
      status: "degraded",
      checkedAt: new Date().toISOString(),
      consecutiveFailures: 2,
    },
  ]);

  let resolveCount = 0;
  const engine = createMockEngine(
    { result: null, providerId: null, attempts: [] },
    {
      modules,
      onCandidateIds: (ids) => observedCandidates.push([...ids]),
    },
  );
  // First resolve: suggested fallback-a fails and fallback-b succeeds (primary never attempted).
  // Second resolve: fallback-b leads directly and succeeds.
  engine.resolveWithFallback = async (_input, ids) => {
    observedCandidates.push([...ids]);
    resolveCount += 1;
    if (resolveCount === 1) {
      return {
        result: createResolvedProviderResult("fallback-b"),
        providerId: "fallback-b",
        attempts: [
          {
            providerId: "fallback-a",
            failure: {
              providerId: "fallback-a",
              code: "not-found",
              message: "no streams",
              retryable: false,
              at: new Date().toISOString(),
            },
          },
          { providerId: "fallback-b", result: createResolvedProviderResult("fallback-b") },
        ],
      };
    }
    return {
      result: createResolvedProviderResult("fallback-b"),
      providerId: "fallback-b",
      attempts: [{ providerId: "fallback-b", result: createResolvedProviderResult("fallback-b") }],
    };
  };

  const keyedCacheMap = new Map<string, typeof stream>();
  const service = new PlaybackResolveService({
    engine,
    cacheStore: {
      get: async (key: string) => keyedCacheMap.get(key) ?? null,
      set: async (key: string, val: typeof stream) => {
        keyedCacheMap.set(key, val);
      },
      delete: async (key: string) => {
        keyedCacheMap.delete(key);
      },
      clear: async () => {
        keyedCacheMap.clear();
      },
      prune: async () => {},
      ttl: () => 0,
    } as never,
    providerHealth: providerHealth as never,
    titleProviderHealth,
  });

  const seriesTitle = { ...title, type: "series" as const };
  const firstEvents: string[] = [];
  await service.resolve({
    title: seriesTitle,
    episode: { season: 1, episode: 1 },
    mode: "series",
    providerId: "primary",
    audioPreference: "original",
    subtitlePreference: "none",
    signal: new AbortController().signal,
    onEvent: (event) => firstEvents.push(event.type),
  });

  expect(firstEvents).toContain("title-provider-suggestion");
  expect(titleProviderHealth.getFailure(seriesTitle.id, "fallback-a")).toMatchObject({
    consecutiveFailures: 1,
    errorClass: "no-streams",
  });
  expect(titleProviderHealth.getFailure(seriesTitle.id, "fallback-b")).toBeNull();

  const secondEvents: string[] = [];
  await service.resolve({
    title: seriesTitle,
    episode: { season: 1, episode: 2 },
    mode: "series",
    providerId: "primary",
    audioPreference: "original",
    subtitlePreference: "none",
    signal: new AbortController().signal,
    onEvent: (event) => secondEvents.push(event.type),
  });

  expect(secondEvents).not.toContain("title-provider-suggestion");
  expect(observedCandidates).toEqual([
    ["fallback-a", "primary", "fallback-b"],
    ["fallback-b", "primary", "fallback-a"],
  ]);
});

test("PlaybackResolveService skips title failure writes on offline/limited networks and aborted hedged attempts", async () => {
  const recordedFailures: string[] = [];
  const recordedHeals: string[] = [];
  const engine = createMockEngine({
    result: createResolvedProviderResult("fallback-b"),
    providerId: "fallback-b",
    attempts: [
      { providerId: "primary", aborted: true },
      {
        providerId: "fallback-a",
        failure: {
          providerId: "fallback-a",
          code: "timeout",
          message: "ENOTFOUND fallback-a.example",
          retryable: true,
          at: new Date().toISOString(),
        },
      },
      {
        providerId: "fallback-c",
        failure: {
          providerId: "fallback-c",
          code: "network-error",
          message: "ECONNREFUSED",
          retryable: true,
          at: new Date().toISOString(),
        },
      },
      { providerId: "fallback-b", result: createResolvedProviderResult("fallback-b") },
    ],
  });
  const service = new PlaybackResolveService({
    engine,
    cacheStore: createMemoryCache(null),
    titleProviderHealth: {
      recordFailure: (_titleId, providerId) => recordedFailures.push(providerId),
      recordCleanSuccess: (_titleId, providerId) => recordedHeals.push(providerId),
    },
  });

  await service.resolve({
    title,
    episode: { season: 1, episode: 1 },
    mode: "series",
    providerId: "primary",
    audioPreference: "original",
    subtitlePreference: "none",
    signal: new AbortController().signal,
  });

  expect(recordedFailures).toEqual([]);
  expect(recordedHeals).toEqual(["fallback-b"]);

  // Degraded uplink also suppresses countable timeout failures while allowing heals.
  bindNetworkObserver({
    connectivity: {
      getSnapshot: () => ({
        status: "limited" as const,
        checkedAt: Date.now(),
        evidence: "provider-error" as const,
      }),
    },
  } as never);
  try {
    const limitedEngine = createMockEngine({
      result: null,
      providerId: null,
      attempts: [
        {
          providerId: "primary",
          failure: {
            providerId: "primary",
            code: "timeout",
            message: "timed out",
            retryable: true,
            at: new Date().toISOString(),
          },
        },
      ],
    });
    const limitedService = new PlaybackResolveService({
      engine: limitedEngine,
      cacheStore: createMemoryCache(null),
      titleProviderHealth: {
        recordFailure: (_titleId, providerId) => recordedFailures.push(providerId),
        recordCleanSuccess: (_titleId, providerId) => recordedHeals.push(providerId),
      },
    });
    await limitedService.resolve({
      title,
      episode: { season: 1, episode: 2 },
      mode: "series",
      providerId: "primary",
      audioPreference: "original",
      subtitlePreference: "none",
      signal: new AbortController().signal,
    });
    expect(recordedFailures).toEqual([]);
  } finally {
    bindNetworkObserver(undefined);
  }
});

test("PlaybackResolveService keeps primary first and suppresses suggestion events when a source is pinned", async () => {
  const modules = ["primary", "fallback"].map((providerId) => ({
    providerId,
    manifest: createManifest(providerId, ["movie", "series"]),
  }));
  const observedCandidates: ProviderId[][] = [];
  const events: Array<{ type: string; decision?: string; reason?: string }> = [];
  const engine = createMockEngine(createResolvedEngineOutput("primary"), {
    modules,
    onCandidateIds: (ids) => observedCandidates.push([...ids]),
  });
  const service = new PlaybackResolveService({
    engine,
    cacheStore: createMemoryCache(null),
    providerHealth: createMemoryProviderHealth([
      {
        providerId: "primary",
        status: "down",
        checkedAt: new Date().toISOString(),
        consecutiveFailures: 5,
      },
    ]) as never,
    titleProviderHealth: {
      recordFailure: () => {},
      recordCleanSuccess: () => {},
      getSwitchSuggestion: () => ({ providerId: "primary", suggestedProviderId: "fallback" }),
    },
  });

  await service.resolve({
    title,
    episode: { season: 1, episode: 1 },
    mode: "series",
    providerId: "primary",
    selectedSourceId: "source:primary:pinned",
    audioPreference: "original",
    subtitlePreference: "none",
    signal: new AbortController().signal,
    onEvent: (event) => {
      if (event.type === "recovery-decision") {
        events.push({ type: event.type, decision: event.decision, reason: event.reason });
      } else {
        events.push({ type: event.type });
      }
    },
  });

  expect(observedCandidates).toEqual([["primary", "fallback"]]);
  expect(events.some((event) => event.type === "title-provider-suggestion")).toBe(false);
  expect(events).toContainEqual({
    type: "recovery-decision",
    decision: "resolve-primary",
    reason: "explicit-down-provider-once",
  });
});

test("PlaybackResolveService manual mode emits ask-user (not auto-fallback) when primary is down and suppresses suggestion events", async () => {
  const modules = ["primary", "fallback"].map((providerId) => ({
    providerId,
    manifest: createManifest(providerId, ["movie", "series"]),
  }));
  const observedCandidates: ProviderId[][] = [];
  const events: Array<{ type: string; decision?: string; reason?: string }> = [];
  const engine = createMockEngine(
    { result: null, providerId: null, attempts: [] },
    {
      modules,
      onCandidateIds: (ids) => observedCandidates.push([...ids]),
    },
  );
  const service = new PlaybackResolveService({
    engine,
    cacheStore: createMemoryCache(null),
    providerHealth: createMemoryProviderHealth([
      {
        providerId: "primary",
        status: "down",
        checkedAt: new Date().toISOString(),
        consecutiveFailures: 5,
      },
    ]) as never,
    titleProviderHealth: {
      recordFailure: () => {},
      recordCleanSuccess: () => {},
      getSwitchSuggestion: () => ({ providerId: "primary", suggestedProviderId: "fallback" }),
    },
  });

  await service.resolve({
    title,
    episode: { season: 1, episode: 1 },
    mode: "series",
    providerId: "primary",
    recoveryMode: "manual",
    audioPreference: "original",
    subtitlePreference: "none",
    signal: new AbortController().signal,
    onEvent: (event) => {
      if (event.type === "recovery-decision") {
        events.push({ type: event.type, decision: event.decision, reason: event.reason });
      } else {
        events.push({ type: event.type });
      }
    },
  });

  expect(observedCandidates).toEqual([["primary"]]);
  expect(events.some((event) => event.type === "title-provider-suggestion")).toBe(false);
  expect(events).toContainEqual({
    type: "recovery-decision",
    decision: "ask-user",
    reason: "provider-health-down",
  });
});
