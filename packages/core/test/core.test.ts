import { expect, jest, test } from "bun:test";

import {
  assertRuntimeAllowed,
  assertManifestHasRuntimePort,
  createProviderCachePolicy,
  createProviderRuntimeContext,
  createProviderTraceEvent,
  createProviderEngine,
  defineProviderManifest,
  DEFAULT_PROVIDER_RETRY_POLICY,
  orderProviderModulesByPriority,
  ProviderResolveFailureError,
  resolveWithFallback,
  summarizeProviderTraceEvents,
  type CoreProviderModule,
  type ProviderEngineEvent,
} from "../src/index";

const allanimeManifest = defineProviderManifest({
  id: "allanime",
  displayName: "AllManga",
  description: "Test",
  domain: "allmanga.to",
  recommended: false,
  mediaKinds: ["anime"],
  capabilities: ["search", "episode-list", "source-resolve"],
  runtimePorts: [
    {
      runtime: "direct-http",
      operations: ["resolve-stream"],
      browserSafe: false,
      relaySafe: false,
      localOnly: true,
    },
  ],
  cachePolicy: { ttlClass: "stream-manifest", scope: "local", keyParts: ["provider"] },
  browserSafe: false,
  relaySafe: false,
});

const miruroManifest = defineProviderManifest({
  id: "miruro",
  displayName: "Miruro",
  description: "Test",
  domain: "miruro.tv",
  recommended: true,
  mediaKinds: ["anime"],
  capabilities: ["source-resolve"],
  runtimePorts: [
    {
      runtime: "direct-http",
      operations: ["resolve-stream"],
      browserSafe: true,
      relaySafe: true,
      localOnly: false,
    },
  ],
  cachePolicy: { ttlClass: "stream-manifest", scope: "local", keyParts: ["provider"] },
  browserSafe: true,
  relaySafe: true,
});

const rivestreamManifest = defineProviderManifest({
  id: "rivestream",
  displayName: "Rivestream",
  description: "Test",
  domain: "rivestream.app",
  recommended: true,
  mediaKinds: ["movie", "series"],
  capabilities: ["source-resolve"],
  runtimePorts: [
    {
      runtime: "direct-http",
      operations: ["resolve-stream"],
      browserSafe: false,
      relaySafe: true,
      localOnly: false,
    },
  ],
  cachePolicy: { ttlClass: "stream-manifest", scope: "local", keyParts: ["provider"] },
  browserSafe: false,
  relaySafe: true,
});

const vidkingManifest = defineProviderManifest({
  id: "vidking",
  displayName: "VidKing",
  description: "Test",
  domain: "videasy.net",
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
  cachePolicy: { ttlClass: "stream-manifest", scope: "local", keyParts: ["provider"] },
  browserSafe: false,
  relaySafe: false,
});

test("ProviderEngine aliases legacy vidking id to the videasy module", () => {
  const videasyModule: CoreProviderModule = {
    providerId: "videasy",
    manifest: { ...vidkingManifest, id: "videasy", displayName: "Videasy" },
    async resolve() {
      return {
        status: "exhausted",
        providerId: "videasy",
        sources: [],
        variants: [],
        streams: [],
        subtitles: [],
        trace: {
          id: "trace-alias",
          startedAt: "2026-06-08T00:00:00.000Z",
          cacheHit: false,
          title: { id: "1", kind: "movie", title: "Alias" },
          steps: [],
          failures: [],
        },
        failures: [],
      };
    },
  };
  const engine = createProviderEngine({ modules: [videasyModule] });
  expect(engine.get("vidking")).toBe(videasyModule);
  expect(engine.getManifest("vidking")?.id).toBe("videasy");
});

test("ProviderEngine passes the cache port to the module resolve context", async () => {
  // Regression: the cache was wired into createRuntimeContext but not the
  // attempt context that engine.resolve() actually builds for module.resolve,
  // so production resolution silently bypassed the persistent cache.
  let seenCache: unknown = "unset";
  const module: CoreProviderModule = {
    providerId: "videasy",
    manifest: { ...vidkingManifest, id: "videasy", displayName: "Videasy" },
    async resolve(_input, context) {
      seenCache = context.cache;
      return {
        status: "exhausted",
        providerId: "videasy",
        sources: [],
        variants: [],
        streams: [],
        subtitles: [],
        trace: {
          id: "t",
          startedAt: "2026-06-08T00:00:00.000Z",
          cacheHit: false,
          title: { id: "1", kind: "movie", title: "X" },
          steps: [],
          failures: [],
        },
        failures: [],
      };
    },
  };
  const cache = { read: async () => null, write: async () => {} };
  const engine = createProviderEngine({ modules: [module], cache });
  // The exhausted result makes engine.resolve reject, but module.resolve still
  // ran and captured the context — which is all this asserts.
  await engine
    .resolve(
      {
        mediaKind: "movie",
        title: { id: "tmdb:1", title: "X" },
        allowedRuntimes: ["direct-http"],
        qualityPreference: "best",
        startupPriority: "balanced",
      } as never,
      "videasy",
    )
    .catch(() => undefined);
  expect(seenCache).toBe(cache);
});

test("vidking manifest declares capability, cache, and runtime boundaries", () => {
  expect(vidkingManifest.id).toBe("vidking");
  expect(vidkingManifest.mediaKinds).toContain("movie");
  expect(vidkingManifest.mediaKinds).toContain("series");
  expect(vidkingManifest.capabilities).toContain("source-resolve");
  expect(vidkingManifest.cachePolicy.ttlClass).toBe("stream-manifest");

  const directPort = assertManifestHasRuntimePort(vidkingManifest, "direct-http");
  expect(directPort.operations).toContain("resolve-stream");
  expect(directPort.localOnly).toBe(true);
  expect(directPort.browserSafe).toBe(false);

  expect(vidkingManifest.runtimePorts.map((port) => port.runtime)).toEqual(["direct-http"]);
});

test("active direct providers declare cache and runtime boundaries", () => {
  const manifests = [rivestreamManifest, vidkingManifest, allanimeManifest, miruroManifest];

  expect(manifests.map((manifest) => manifest.id)).toEqual([
    "rivestream",
    "vidking",
    "allanime",
    "miruro",
  ]);

  for (const manifest of manifests) {
    expect(manifest.cachePolicy.ttlClass).toBe("stream-manifest");
    expect(manifest.cachePolicy.keyParts).toContain("provider");
    expect(manifest.runtimePorts.length).toBeGreaterThan(0);
  }
});

test("anime provider manifests expose only implemented media kinds", () => {
  expect(allanimeManifest.mediaKinds).toEqual(["anime"]);
  expect(miruroManifest.mediaKinds).toContain("anime");
  expect(allanimeManifest.mediaKinds).not.toContain("series");
});

test("provider module priority is mode-aware and keeps unlisted modules available", () => {
  const modules = [
    providerModule("vidlink", rivestreamManifest),
    providerModule("rivestream", rivestreamManifest),
    providerModule("miruro", miruroManifest),
    providerModule("allanime", allanimeManifest),
    providerModule("vidking", vidkingManifest),
  ];

  const ordered = orderProviderModulesByPriority(modules, {
    providerPriority: ["vidking", "rivestream"],
    animeProviderPriority: ["allanime"],
  });

  expect(ordered.map((module) => module.providerId)).toEqual([
    "vidking",
    "rivestream",
    "allanime",
    "miruro",
    "vidlink",
  ]);
});

test("provider module priority canonicalizes legacy provider aliases", () => {
  const modules = [
    providerModule("rivestream", rivestreamManifest),
    providerModule("videasy", { ...vidkingManifest, id: "videasy", displayName: "Videasy" }),
  ];

  const ordered = orderProviderModulesByPriority(modules, {
    providerPriority: ["vidking"],
    animeProviderPriority: [],
  });

  expect(ordered.map((module) => module.providerId)).toEqual(["videasy", "rivestream"]);
});

test("provider cache policy normalizes deterministic key parts", () => {
  const policy = createProviderCachePolicy({
    providerId: "VidKing",
    title: { id: "TMDB 438631", kind: "movie" },
    subtitleLanguage: "English",
    qualityPreference: "1080p",
    startupPriority: "fast",
  });

  expect(policy.keyParts).toEqual([
    "provider",
    "vidking",
    "movie",
    "tmdb-438631",
    "none",
    "none",
    "none",
    "english",
    "1080p",
    "fast",
  ]);
  expect(policy.allowStale).toBe(true);
});

function providerModule(
  providerId: CoreProviderModule["providerId"],
  manifest: CoreProviderModule["manifest"],
): CoreProviderModule {
  return {
    providerId,
    manifest: { ...manifest, id: providerId },
    async resolve() {
      throw new Error("not used");
    },
  };
}

test("provider sdk helpers create runtime context and typed trace events", () => {
  const events: ReturnType<typeof createProviderTraceEvent>[] = [];
  const context = createProviderRuntimeContext({
    now: () => "2026-05-01T00:00:00.000Z",
    emit(event) {
      events.push(event);
    },
  });

  expect(context.retryPolicy).toEqual(DEFAULT_PROVIDER_RETRY_POLICY);

  context.emit?.(
    createProviderTraceEvent({
      now: context.now,
      type: "runtime:requested",
      providerId: "vidking",
      message: "Provider requested direct HTTP",
    }),
  );

  expect(events[0]).toMatchObject({
    type: "runtime:requested",
    at: "2026-05-01T00:00:00.000Z",
    providerId: "vidking",
  });
});

test("provider sdk helpers reject unavailable runtimes before provider work starts", () => {
  expect(() =>
    assertRuntimeAllowed({
      providerId: "vidking",
      runtime: "direct-http",
      allowedRuntimes: ["browser-safe-fetch"],
    }),
  ).toThrow("vidking requires direct-http");
});

test("resolveWithFallback returns the first successful provider and preserves attempts", async () => {
  const resolved = await resolveWithFallback<{
    url: string;
    providerResolveResult?: import("@kunai/types").ProviderResolveResult;
  }>({
    candidates: [
      {
        providerId: "first",
        preferred: true,
        async resolve() {
          return null;
        },
      },
      {
        providerId: "second",
        async resolve() {
          return { url: "https://cdn.example/master.m3u8" };
        },
      },
    ],
  });

  expect(resolved.providerId).toBe("second");
  expect(resolved.stream?.url).toContain("master.m3u8");
  expect(resolved.attempts.map((attempt) => attempt.providerId)).toEqual(["first", "second"]);
});

test("resolveWithFallback converts thrown provider errors into structured attempts", async () => {
  const resolved = await resolveWithFallback({
    now: () => "2026-04-30T00:00:00.000Z",
    candidates: [
      {
        providerId: "broken",
        preferred: true,
        async resolve() {
          throw new Error("provider exploded");
        },
      },
    ],
  });

  expect(resolved.stream).toBeNull();
  expect(resolved.attempts[0]?.failure).toMatchObject({
    providerId: "broken",
    code: "unknown",
    message: "provider exploded",
    retryable: true,
    at: "2026-04-30T00:00:00.000Z",
  });
});

test("resolveWithFallback preserves typed provider failure errors", async () => {
  const resolved = await resolveWithFallback({
    candidates: [
      {
        providerId: "direct",
        preferred: true,
        async resolve() {
          throw new ProviderResolveFailureError({
            providerId: "direct",
            code: "provider-unavailable",
            message: "Direct provider returned no stream candidates",
            retryable: true,
            at: "2026-05-06T00:00:00.000Z",
          });
        },
      },
    ],
  });

  expect(resolved.stream).toBeNull();
  expect(resolved.attempts[0]?.failure).toMatchObject({
    providerId: "direct",
    code: "provider-unavailable",
    message: "Direct provider returned no stream candidates",
    retryable: true,
  });
});

test("ProviderEngine falls back after a provider returns an exhausted empty result", async () => {
  const emptyProvider: CoreProviderModule = {
    providerId: "empty",
    manifest: defineProviderManifest({
      ...vidkingManifest,
      id: "empty",
      displayName: "Empty Provider",
    }),
    async resolve(input, context) {
      return {
        status: "exhausted",
        providerId: "empty",
        streams: [],
        subtitles: [],
        trace: {
          id: "trace:empty",
          startedAt: context.now(),
          title: input.title,
          cacheHit: false,
          steps: [],
          failures: [
            {
              providerId: "empty",
              code: "not-found",
              message: "empty provider had no streams",
              retryable: true,
              at: context.now(),
            },
          ],
        },
        failures: [
          {
            providerId: "empty",
            code: "not-found",
            message: "empty provider had no streams",
            retryable: true,
            at: context.now(),
          },
        ],
        healthDelta: {
          providerId: "empty",
          outcome: "failure",
          at: context.now(),
        },
      };
    },
  };
  const goodProvider: CoreProviderModule = {
    providerId: "good",
    manifest: defineProviderManifest({
      ...vidkingManifest,
      id: "good",
      displayName: "Good Provider",
    }),
    async resolve(input, context) {
      return {
        status: "resolved",
        providerId: "good",
        selectedStreamId: "stream:good:1",
        streams: [
          {
            id: "stream:good:1",
            providerId: "good",
            url: "https://cdn.example/master.m3u8",
            protocol: "hls",
            confidence: 0.9,
            cachePolicy: { ttlClass: "stream-manifest", scope: "local", keyParts: [] },
          },
        ],
        subtitles: [],
        trace: {
          id: "trace:good",
          startedAt: context.now(),
          title: input.title,
          cacheHit: false,
          steps: [],
          failures: [],
        },
        failures: [],
        healthDelta: {
          providerId: "good",
          outcome: "success",
          at: context.now(),
        },
      };
    },
  };
  const engine = createProviderEngine({
    modules: [emptyProvider, goodProvider],
    maxAttempts: 1,
    retryDelayMs: 0,
  });

  const resolved = await engine.resolveWithFallback(
    {
      title: { id: "123", kind: "movie", title: "Demo" },
      mediaKind: "movie",
      intent: "play",
      allowedRuntimes: ["direct-http"],
    },
    ["empty", "good"],
  );

  expect(resolved.providerId).toBe("good");
  expect(resolved.result?.streams[0]?.url).toBe("https://cdn.example/master.m3u8");
  expect(resolved.attempts).toHaveLength(2);
  expect(resolved.attempts[0]?.failure).toMatchObject({
    providerId: "empty",
    code: "not-found",
    message: "empty provider had no streams",
  });
});

test("ProviderEngine never invokes an incompatible fallback candidate", async () => {
  let incompatibleCalls = 0;
  const animeOnlyProvider: CoreProviderModule = {
    providerId: "anime-only",
    manifest: { ...allanimeManifest, id: "anime-only", displayName: "Anime Only" },
    async resolve() {
      incompatibleCalls += 1;
      throw new Error("incompatible providers must not resolve");
    },
  };
  const seriesProvider: CoreProviderModule = {
    providerId: "series-fallback",
    manifest: defineProviderManifest({
      ...vidkingManifest,
      id: "series-fallback",
      displayName: "Series Fallback",
    }),
    async resolve(input, context) {
      return {
        status: "resolved",
        providerId: "series-fallback",
        selectedStreamId: "stream:series-fallback:1",
        streams: [
          {
            id: "stream:series-fallback:1",
            providerId: "series-fallback",
            url: "https://cdn.example/series.m3u8",
            protocol: "hls",
            confidence: 0.9,
            cachePolicy: { ttlClass: "stream-manifest", scope: "local", keyParts: [] },
          },
        ],
        subtitles: [],
        trace: {
          id: "trace:series-fallback",
          startedAt: context.now(),
          title: input.title,
          cacheHit: false,
          steps: [],
          failures: [],
        },
        failures: [],
      };
    },
  };
  const engine = createProviderEngine({
    modules: [animeOnlyProvider, seriesProvider],
    maxAttempts: 1,
    retryDelayMs: 0,
  });

  const resolved = await engine.resolveWithFallback(
    {
      title: { id: "123", kind: "series", title: "Demo" },
      mediaKind: "series",
      intent: "play",
      allowedRuntimes: ["direct-http"],
    },
    ["anime-only", "series-fallback"],
  );

  expect(incompatibleCalls).toBe(0);
  expect(resolved.providerId).toBe("series-fallback");
  expect(resolved.attempts[0]?.failure).toMatchObject({
    providerId: "anime-only",
    code: "unsupported-title",
    retryable: false,
  });
});

test("ProviderEngine retries retryable exhausted results before falling back", async () => {
  let primaryAttempts = 0;
  const flakyProvider: CoreProviderModule = {
    providerId: "flaky",
    manifest: defineProviderManifest({
      ...vidkingManifest,
      id: "flaky",
      displayName: "Flaky Provider",
    }),
    async resolve(input, context) {
      primaryAttempts += 1;
      if (primaryAttempts === 1) {
        return {
          status: "exhausted",
          providerId: "flaky",
          streams: [],
          subtitles: [],
          trace: {
            id: "trace:flaky:empty",
            startedAt: context.now(),
            title: input.title,
            cacheHit: false,
            steps: [],
            failures: [
              {
                providerId: "flaky",
                code: "network-error",
                message: "temporary upstream wobble",
                retryable: true,
                at: context.now(),
              },
            ],
          },
          failures: [
            {
              providerId: "flaky",
              code: "network-error",
              message: "temporary upstream wobble",
              retryable: true,
              at: context.now(),
            },
          ],
        };
      }

      return {
        status: "resolved",
        providerId: "flaky",
        selectedStreamId: "stream:flaky:1",
        streams: [
          {
            id: "stream:flaky:1",
            providerId: "flaky",
            url: "https://cdn.example/flaky.m3u8",
            protocol: "hls",
            confidence: 0.9,
            cachePolicy: { ttlClass: "stream-manifest", scope: "local", keyParts: [] },
          },
        ],
        subtitles: [],
        trace: {
          id: "trace:flaky:ok",
          startedAt: context.now(),
          title: input.title,
          cacheHit: false,
          steps: [],
          failures: [],
        },
        failures: [],
      };
    },
  };
  const fallbackProvider: CoreProviderModule = {
    providerId: "fallback",
    manifest: defineProviderManifest({
      ...vidkingManifest,
      id: "fallback",
      displayName: "Fallback Provider",
    }),
    async resolve(input, context) {
      return {
        status: "resolved",
        providerId: "fallback",
        selectedStreamId: "stream:fallback:1",
        streams: [
          {
            id: "stream:fallback:1",
            providerId: "fallback",
            url: "https://cdn.example/fallback.m3u8",
            protocol: "hls",
            confidence: 0.9,
            cachePolicy: { ttlClass: "stream-manifest", scope: "local", keyParts: [] },
          },
        ],
        subtitles: [],
        trace: {
          id: "trace:fallback",
          startedAt: context.now(),
          title: input.title,
          cacheHit: false,
          steps: [],
          failures: [],
        },
        failures: [],
      };
    },
  };
  const engine = createProviderEngine({
    modules: [flakyProvider, fallbackProvider],
    maxAttempts: 2,
    retryDelayMs: 0,
  });

  const resolved = await engine.resolveWithFallback(
    {
      title: { id: "123", kind: "movie", title: "Demo" },
      mediaKind: "movie",
      intent: "play",
      allowedRuntimes: ["direct-http"],
    },
    ["flaky", "fallback"],
  );

  expect(resolved.providerId).toBe("flaky");
  expect(resolved.result?.selectedStreamId).toBe("stream:flaky:1");
  expect(primaryAttempts).toBe(2);
  expect(resolved.attempts).toHaveLength(1);
});

test("ProviderEngine retries thrown retryable provider failures before falling back", async () => {
  let primaryAttempts = 0;
  const flakyProvider: CoreProviderModule = {
    providerId: "flaky",
    manifest: defineProviderManifest({
      ...vidkingManifest,
      id: "flaky",
      displayName: "Flaky Provider",
    }),
    async resolve(input, context) {
      primaryAttempts += 1;
      if (primaryAttempts === 1) {
        throw new ProviderResolveFailureError({
          providerId: "flaky",
          code: "timeout",
          message: "temporary provider timeout",
          retryable: true,
          at: context.now(),
        });
      }

      return {
        status: "resolved",
        providerId: "flaky",
        selectedStreamId: "stream:flaky:1",
        streams: [
          {
            id: "stream:flaky:1",
            providerId: "flaky",
            url: "https://cdn.example/flaky.m3u8",
            protocol: "hls",
            confidence: 0.9,
            cachePolicy: { ttlClass: "stream-manifest", scope: "local", keyParts: [] },
          },
        ],
        subtitles: [],
        trace: {
          id: "trace:flaky:ok",
          startedAt: context.now(),
          title: input.title,
          cacheHit: false,
          steps: [],
          failures: [],
        },
        failures: [],
      };
    },
  };
  const fallbackProvider: CoreProviderModule = {
    providerId: "fallback",
    manifest: defineProviderManifest({
      ...vidkingManifest,
      id: "fallback",
      displayName: "Fallback Provider",
    }),
    async resolve() {
      throw new Error("fallback should not run");
    },
  };
  const engine = createProviderEngine({
    modules: [flakyProvider, fallbackProvider],
    maxAttempts: 2,
    retryDelayMs: 0,
  });

  const resolved = await engine.resolveWithFallback(
    {
      title: { id: "123", kind: "movie", title: "Demo" },
      mediaKind: "movie",
      intent: "play",
      allowedRuntimes: ["direct-http"],
    },
    ["flaky", "fallback"],
  );

  expect(resolved.providerId).toBe("flaky");
  expect(primaryAttempts).toBe(2);
  expect(resolved.attempts).toHaveLength(1);
});

test("ProviderEngine observes physical retries with elapsed timing", async () => {
  let primaryAttempts = 0;
  let tick = 0;
  const events: ProviderEngineEvent[] = [];
  const now = () => new Date(Date.UTC(2026, 4, 1, 0, 0, 0, tick++)).toISOString();
  const flakyProvider: CoreProviderModule = {
    providerId: "flaky",
    manifest: defineProviderManifest({
      ...vidkingManifest,
      id: "flaky",
      displayName: "Flaky Provider",
    }),
    async resolve(input, context) {
      primaryAttempts += 1;
      if (primaryAttempts === 1) {
        const failure = {
          providerId: "flaky" as const,
          code: "network-error" as const,
          message: "temporary upstream wobble",
          retryable: true,
          at: context.now(),
        };
        return {
          status: "exhausted",
          providerId: "flaky",
          streams: [],
          subtitles: [],
          trace: {
            id: "trace:flaky:empty",
            startedAt: context.now(),
            title: input.title,
            cacheHit: false,
            steps: [],
            failures: [failure],
          },
          failures: [failure],
        };
      }

      return {
        status: "resolved",
        providerId: "flaky",
        selectedStreamId: "stream:flaky:1",
        streams: [
          {
            id: "stream:flaky:1",
            providerId: "flaky",
            url: "https://cdn.example/flaky.m3u8",
            protocol: "hls",
            confidence: 0.9,
            cachePolicy: { ttlClass: "stream-manifest", scope: "local", keyParts: [] },
          },
        ],
        subtitles: [],
        trace: {
          id: "trace:flaky:ok",
          startedAt: context.now(),
          title: input.title,
          cacheHit: false,
          steps: [],
          failures: [],
        },
        failures: [],
      };
    },
  };
  const engine = createProviderEngine({
    modules: [flakyProvider],
    maxAttempts: 2,
    retryDelayMs: 0,
    now,
  });

  await engine.resolveWithFallback(
    {
      title: { id: "123", kind: "movie", title: "Demo" },
      mediaKind: "movie",
      intent: "play",
      allowedRuntimes: ["direct-http"],
    },
    ["flaky"],
    undefined,
    (event) => events.push(event),
  );

  expect(events.map((event) => event.type)).toEqual([
    "provider-attempt-started",
    "provider-attempt-failed",
    "provider-retry-scheduled",
    "provider-attempt-started",
    "provider-attempt-succeeded",
  ]);
  expect(events[1]).toMatchObject({
    type: "provider-attempt-failed",
    providerId: "flaky",
    attempt: 1,
    failure: { code: "network-error" },
  });
  expect(events[1]?.type === "provider-attempt-failed" && events[1].elapsedMs).toBeGreaterThan(0);
  expect(events[4]).toMatchObject({
    type: "provider-attempt-succeeded",
    providerId: "flaky",
    attempt: 2,
  });
});

test("ProviderEngine observes fallback after primary exhaustion", async () => {
  const events: ProviderEngineEvent[] = [];
  const emptyProvider: CoreProviderModule = {
    providerId: "empty",
    manifest: defineProviderManifest({
      ...vidkingManifest,
      id: "empty",
      displayName: "Empty Provider",
    }),
    async resolve(input, context) {
      const failure = {
        providerId: "empty" as const,
        code: "not-found" as const,
        message: "empty provider had no streams",
        retryable: false,
        at: context.now(),
      };
      return {
        status: "exhausted",
        providerId: "empty",
        streams: [],
        subtitles: [],
        trace: {
          id: "trace:empty",
          startedAt: context.now(),
          title: input.title,
          cacheHit: false,
          steps: [],
          failures: [failure],
        },
        failures: [failure],
      };
    },
  };
  const goodProvider: CoreProviderModule = {
    providerId: "good",
    manifest: defineProviderManifest({
      ...vidkingManifest,
      id: "good",
      displayName: "Good Provider",
    }),
    async resolve(input, context) {
      return {
        status: "resolved",
        providerId: "good",
        selectedStreamId: "stream:good:1",
        streams: [
          {
            id: "stream:good:1",
            providerId: "good",
            url: "https://cdn.example/good.m3u8",
            protocol: "hls",
            confidence: 0.9,
            cachePolicy: { ttlClass: "stream-manifest", scope: "local", keyParts: [] },
          },
        ],
        subtitles: [],
        trace: {
          id: "trace:good",
          startedAt: context.now(),
          title: input.title,
          cacheHit: false,
          steps: [],
          failures: [],
        },
        failures: [],
      };
    },
  };
  const engine = createProviderEngine({
    modules: [emptyProvider, goodProvider],
    maxAttempts: 1,
    retryDelayMs: 0,
  });

  await engine.resolveWithFallback(
    {
      title: { id: "123", kind: "movie", title: "Demo" },
      mediaKind: "movie",
      intent: "play",
      allowedRuntimes: ["direct-http"],
    },
    ["empty", "good"],
    undefined,
    (event) => events.push(event),
  );

  expect(events).toContainEqual(
    expect.objectContaining({
      type: "provider-fallback-started",
      fromProviderId: "empty",
      toProviderId: "good",
      failure: expect.objectContaining({ code: "not-found" }),
    }),
  );
});

test("ProviderEngine falls back to the next provider after provider-local network failure", async () => {
  let primaryAttempts = 0;
  let fallbackAttempts = 0;
  const flakyProvider: CoreProviderModule = {
    providerId: "flaky",
    manifest: defineProviderManifest({
      ...vidkingManifest,
      id: "flaky",
      displayName: "Flaky Provider",
    }),
    async resolve(input, context) {
      primaryAttempts += 1;
      const failure = {
        providerId: "flaky" as const,
        code: "network-error" as const,
        message: "HTTP 503 Service Unavailable",
        retryable: true,
        at: context.now(),
      };
      return {
        status: "exhausted",
        providerId: "flaky",
        streams: [],
        subtitles: [],
        trace: {
          id: "trace:flaky",
          startedAt: context.now(),
          title: input.title,
          cacheHit: false,
          steps: [],
          failures: [failure],
        },
        failures: [failure],
      };
    },
  };
  const fallbackProvider: CoreProviderModule = {
    providerId: "fallback",
    manifest: defineProviderManifest({
      ...vidkingManifest,
      id: "fallback",
      displayName: "Fallback Provider",
    }),
    async resolve(input, context) {
      fallbackAttempts += 1;
      return {
        status: "resolved",
        providerId: "fallback",
        selectedStreamId: "stream:fallback:1",
        streams: [
          {
            id: "stream:fallback:1",
            providerId: "fallback",
            url: "https://cdn.example/fallback.m3u8",
            protocol: "hls",
            confidence: 0.9,
            cachePolicy: { ttlClass: "stream-manifest", scope: "local", keyParts: [] },
          },
        ],
        subtitles: [],
        trace: {
          id: "trace:fallback",
          startedAt: context.now(),
          title: input.title,
          cacheHit: false,
          steps: [],
          failures: [],
        },
        failures: [],
      };
    },
  };
  const engine = createProviderEngine({
    modules: [flakyProvider, fallbackProvider],
    maxAttempts: 3,
    retryDelayMs: 0,
  });

  const resolved = await engine.resolveWithFallback(
    {
      title: { id: "123", kind: "movie", title: "Demo" },
      mediaKind: "movie",
      intent: "play",
      allowedRuntimes: ["direct-http"],
    },
    ["flaky", "fallback"],
  );

  expect(resolved.result).not.toBeNull();
  expect(resolved.providerId).toBe("fallback");
  expect(primaryAttempts).toBe(3);
  expect(fallbackAttempts).toBe(1);
  expect(resolved.attempts[0]?.failure).toMatchObject({
    code: "network-error",
    message: "HTTP 503 Service Unavailable",
  });
});

test("ProviderEngine keeps falling back after a single provider's offline signature", async () => {
  let primaryAttempts = 0;
  let fallbackAttempts = 0;
  const offlineProvider: CoreProviderModule = {
    providerId: "offline",
    manifest: defineProviderManifest({
      ...vidkingManifest,
      id: "offline",
      displayName: "Offline Provider",
    }),
    async resolve(input, context) {
      primaryAttempts += 1;
      const failure = {
        providerId: "offline" as const,
        code: "network-error" as const,
        message: "getaddrinfo ENOTFOUND api.example.test",
        retryable: true,
        at: context.now(),
      };
      return {
        status: "exhausted",
        providerId: "offline",
        streams: [],
        subtitles: [],
        trace: {
          id: "trace:offline",
          startedAt: context.now(),
          title: input.title,
          cacheHit: false,
          steps: [],
          failures: [failure],
        },
        failures: [failure],
      };
    },
  };
  const fallbackProvider: CoreProviderModule = {
    providerId: "fallback",
    manifest: defineProviderManifest({
      ...vidkingManifest,
      id: "fallback",
      displayName: "Fallback Provider",
    }),
    async resolve() {
      fallbackAttempts += 1;
      throw new Error("should not be called");
    },
  };
  const engine = createProviderEngine({
    modules: [offlineProvider, fallbackProvider],
    maxAttempts: 3,
    retryDelayMs: 0,
  });

  const resolved = await engine.resolveWithFallback(
    {
      title: { id: "123", kind: "movie", title: "Demo" },
      mediaKind: "movie",
      intent: "play",
      allowedRuntimes: ["direct-http"],
    },
    ["offline", "fallback"],
  );

  expect(resolved.result).toBeNull();
  expect(resolved.providerId).toBeNull();
  // Offline evidence caps the provider's own budget at 2 attempts, but one
  // unreachable domain is not proof the uplink is down — fallback still runs.
  expect(primaryAttempts).toBe(2);
  expect(fallbackAttempts).toBeGreaterThan(0);
  expect(resolved.attempts).toHaveLength(2);
  expect(resolved.attempts[0]?.failure).toMatchObject({
    code: "network-error",
    message: "getaddrinfo ENOTFOUND api.example.test",
  });
});

test("ProviderEngine halts fallback once distinct providers agree the uplink is down", async () => {
  const attempted: string[] = [];
  const events: ProviderEngineEvent[] = [];

  const offlineModule = (id: string): CoreProviderModule => ({
    // SAFETY: deliberately partial test stub — the test only exercises the members it defines.
    providerId: id as never,
    manifest: defineProviderManifest({ ...vidkingManifest, id, displayName: id }),
    async resolve() {
      attempted.push(id);
      throw new Error(`getaddrinfo ENOTFOUND ${id}.example.test`);
    },
  });
  const unreached: CoreProviderModule = {
    // SAFETY: deliberately partial test stub — the test only exercises the members it defines.
    providerId: "unreached" as never,
    manifest: defineProviderManifest({
      ...vidkingManifest,
      id: "unreached",
      displayName: "Unreached",
    }),
    async resolve() {
      attempted.push("unreached");
      throw new Error("must not be reached");
    },
  };

  const engine = createProviderEngine({
    modules: [offlineModule("offline-a"), offlineModule("offline-b"), unreached],
    maxAttempts: 3,
    retryDelayMs: 0,
  });

  const resolved = await engine.resolveWithFallback(
    {
      title: { id: "123", kind: "movie", title: "Demo" },
      mediaKind: "movie",
      intent: "play",
      allowedRuntimes: ["direct-http"],
    },
    // SAFETY: deliberately partial test stub — the test only exercises the members it defines.
    ["offline-a", "offline-b", "unreached"] as never,
    undefined,
    (event) => events.push(event),
  );

  expect(resolved.result).toBeNull();
  expect(attempted).not.toContain("unreached");
  const halted = events.find((event) => event.type === "provider-fallback-halted");
  expect(halted).toMatchObject({
    type: "provider-fallback-halted",
    reason: "offline",
    fromProviderId: "offline-b",
    skippedProviderIds: ["unreached"],
  });
});

test("ProviderEngine offline evidence resets when a provider reaches the network", async () => {
  const attempted: string[] = [];

  const offline = (id: string): CoreProviderModule => ({
    // SAFETY: deliberately partial test stub — the test only exercises the members it defines.
    providerId: id as never,
    manifest: defineProviderManifest({ ...vidkingManifest, id, displayName: id }),
    async resolve() {
      attempted.push(id);
      throw new Error(`getaddrinfo ENOTFOUND ${id}.example.test`);
    },
  });
  const reachable: CoreProviderModule = {
    // SAFETY: deliberately partial test stub — the test only exercises the members it defines.
    providerId: "reachable" as never,
    manifest: defineProviderManifest({
      ...vidkingManifest,
      id: "reachable",
      displayName: "Reachable",
    }),
    async resolve() {
      attempted.push("reachable");
      throw new Error("HTTP 503 Service Unavailable");
    },
  };

  const engine = createProviderEngine({
    modules: [offline("offline-a"), reachable, offline("offline-b"), offline("offline-c")],
    maxAttempts: 1,
    retryDelayMs: 0,
  });

  await engine.resolveWithFallback(
    {
      title: { id: "123", kind: "movie", title: "Demo" },
      mediaKind: "movie",
      intent: "play",
      allowedRuntimes: ["direct-http"],
    },
    // SAFETY: deliberately partial test stub — the test only exercises the members it defines.
    ["offline-a", "reachable", "offline-b", "offline-c"] as never,
  );

  // The reachable provider proves the uplink works, so offline-a's evidence is
  // discarded and offline-b/-c must both fail before the chain halts.
  expect(attempted).toEqual(["offline-a", "reachable", "offline-b", "offline-c"]);
});

type HedgeLog = {
  started: string[];
  aborted: string[];
  concurrent: number;
  peakConcurrent: number;
};

const hedgeLog = (): HedgeLog => ({
  started: [],
  aborted: [],
  concurrent: 0,
  peakConcurrent: 0,
});

function hedgeModule(
  id: string,
  behaviour: { readonly delayMs: number; readonly succeeds: boolean },
  log: HedgeLog,
): CoreProviderModule {
  return {
    // SAFETY: deliberately partial test stub — the test only exercises the members it defines.
    providerId: id as never,
    manifest: defineProviderManifest({ ...vidkingManifest, id, displayName: id }),
    async resolve(input, context) {
      log.started.push(id);
      log.concurrent += 1;
      log.peakConcurrent = Math.max(log.peakConcurrent, log.concurrent);
      try {
        // Abort-aware wait: a real provider hands the signal to fetch, so a
        // cancelled candidate stops immediately rather than running to term.
        await new Promise<void>((resolve, reject) => {
          // sleep-allow: provider double delay; these hedge tests still order real timers
          const timer = setTimeout(resolve, behaviour.delayMs);
          context.signal?.addEventListener(
            "abort",
            () => {
              clearTimeout(timer);
              log.aborted.push(id);
              reject(new Error(`${id} aborted`));
            },
            { once: true },
          );
        });
      } finally {
        log.concurrent -= 1;
      }
      if (!behaviour.succeeds) throw new Error(`${id} failed`);
      return {
        status: "resolved",
        providerId: id,
        selectedStreamId: `stream:${id}`,
        streams: [
          {
            id: `stream:${id}`,
            providerId: id,
            url: `https://cdn.example/${id}.m3u8`,
            protocol: "hls",
            confidence: 0.9,
            cachePolicy: { ttlClass: "stream-manifest", scope: "local", keyParts: [] },
          },
        ],
        subtitles: [],
        trace: {
          id: `trace:${id}`,
          startedAt: context.now(),
          title: input.title,
          cacheHit: false,
          steps: [],
          failures: [],
        },
        failures: [],
      } as never;
    },
  };
}

const HEDGE_INPUT = {
  title: { id: "123", kind: "movie", title: "Demo" },
  mediaKind: "movie",
  intent: "play",
  allowedRuntimes: ["direct-http"],
} as const;

test("hedged fallback returns a faster candidate while the primary is still running", async () => {
  const log = hedgeLog();
  const engine = createProviderEngine({
    modules: [
      hedgeModule("slow-primary", { delayMs: 5_000, succeeds: true }, log),
      hedgeModule("fast-hedge", { delayMs: 20, succeeds: true }, log),
    ],
    maxAttempts: 1,
    hedgeDelayMs: 30,
  });

  const started = Date.now();
  const resolved = await engine.resolveWithFallback(
    // SAFETY: deliberately partial test stub — the test only exercises the members it defines.
    HEDGE_INPUT as never,
    // SAFETY: deliberately partial test stub — the test only exercises the members it defines.
    ["slow-primary", "fast-hedge"] as never,
  );

  // SAFETY: deliberately partial test stub — the test only exercises the members it defines.
  expect(resolved.providerId).toBe("fast-hedge" as never);
  // Sequential fallback would have waited out the primary's full 5s.
  expect(Date.now() - started).toBeLessThan(2_000);
  expect(log.started).toEqual(["slow-primary", "fast-hedge"]);
});

test("hedged fallback aborts losing candidates once a winner appears", async () => {
  const log = hedgeLog();
  const engine = createProviderEngine({
    modules: [
      hedgeModule("slow-primary", { delayMs: 3_000, succeeds: true }, log),
      hedgeModule("fast-hedge", { delayMs: 20, succeeds: true }, log),
    ],
    maxAttempts: 1,
    hedgeDelayMs: 30,
  });

  jest.useFakeTimers();
  try {
    // SAFETY: deliberately partial test stub — the test only exercises the members it defines.
    const pendingAbort = engine.resolveWithFallback(
      HEDGE_INPUT as never,
      ["slow-primary", "fast-hedge"] as never,
    );
    for (let step = 0; step < 40 && !log.aborted.includes("slow-primary"); step += 1) {
      jest.advanceTimersByTime(50);
      await Promise.resolve();
    }
    await pendingAbort;
  } finally {
    jest.useRealTimers();
  }

  expect(log.aborted).toContain("slow-primary");
});

test("hedged fallback honours the concurrency cap", async () => {
  const log = hedgeLog();
  const engine = createProviderEngine({
    modules: [
      hedgeModule("a", { delayMs: 400, succeeds: false }, log),
      hedgeModule("b", { delayMs: 400, succeeds: false }, log),
      hedgeModule("c", { delayMs: 400, succeeds: false }, log),
    ],
    maxAttempts: 1,
    hedgeDelayMs: 10,
    maxConcurrentCandidates: 2,
  });

  // SAFETY: deliberately partial test stub — the test only exercises the members it defines.
  const resolved = await engine.resolveWithFallback(HEDGE_INPUT as never, ["a", "b", "c"] as never);

  expect(resolved.result).toBeNull();
  expect(log.peakConcurrent).toBe(2);
  // All three eventually run, and attempts come back in candidate order even
  // though they settle concurrently.
  // SAFETY: deliberately partial test stub — the test only exercises the members it defines.
  expect(resolved.attempts.map((attempt) => attempt.providerId)).toEqual(["a", "b", "c"] as never);
});

test("a backup starts past the cap once the running sources go quiet", async () => {
  const log = hedgeLog();
  const engine = createProviderEngine({
    modules: [
      hedgeModule("silent-a", { delayMs: 60_000, succeeds: false }, log),
      hedgeModule("silent-b", { delayMs: 60_000, succeeds: false }, log),
      hedgeModule("backup", { delayMs: 1, succeeds: true }, log),
    ],
    maxAttempts: 1,
    hedgeDelayMs: 5,
    maxConcurrentCandidates: 2,
    extraCandidatesWhenStalled: 1,
  });

  const resolved = await engine.resolveWithFallback(
    // SAFETY: deliberately partial test stub — the test only exercises the members it defines.
    HEDGE_INPUT as never,
    // SAFETY: deliberately partial test stub — the test only exercises the members it defines.
    ["silent-a", "silent-b", "backup"] as never,
  );

  expect(String(resolved.providerId)).toBe("backup");
});

test("hedged fallback still halts on cross-provider offline evidence", async () => {
  const started: string[] = [];
  const offline = (id: string): CoreProviderModule => ({
    // SAFETY: deliberately partial test stub — the test only exercises the members it defines.
    providerId: id as never,
    manifest: defineProviderManifest({ ...vidkingManifest, id, displayName: id }),
    async resolve() {
      started.push(id);
      throw new Error(`getaddrinfo ENOTFOUND ${id}.example.test`);
    },
  });

  const events: ProviderEngineEvent[] = [];
  const engine = createProviderEngine({
    modules: [offline("off-a"), offline("off-b"), offline("off-c")],
    maxAttempts: 1,
    hedgeDelayMs: 20,
    maxConcurrentCandidates: 2,
  });

  await engine.resolveWithFallback(
    // SAFETY: deliberately partial test stub — the test only exercises the members it defines.
    HEDGE_INPUT as never,
    // SAFETY: deliberately partial test stub — the test only exercises the members it defines.
    ["off-a", "off-b", "off-c"] as never,
    undefined,
    (event) => events.push(event),
  );

  expect(started).not.toContain("off-c");
  expect(events.some((event) => event.type === "provider-fallback-halted")).toBe(true);
});

test("hedging stays off by default so provider priority is authoritative", async () => {
  const log = hedgeLog();
  const engine = createProviderEngine({
    modules: [
      hedgeModule("slow-primary", { delayMs: 60, succeeds: true }, log),
      hedgeModule("fast-secondary", { delayMs: 1, succeeds: true }, log),
    ],
    maxAttempts: 1,
  });

  const resolved = await engine.resolveWithFallback(
    // SAFETY: deliberately partial test stub — the test only exercises the members it defines.
    HEDGE_INPUT as never,
    // SAFETY: deliberately partial test stub — the test only exercises the members it defines.
    ["slow-primary", "fast-secondary"] as never,
  );

  // SAFETY: deliberately partial test stub — the test only exercises the members it defines.
  expect(resolved.providerId).toBe("slow-primary" as never);
  expect(log.started).toEqual(["slow-primary"]);
});

test("ProviderEngine timeout failures preserve partial provider trace events", async () => {
  const slowProvider: CoreProviderModule = {
    providerId: "slow",
    manifest: defineProviderManifest({
      ...vidkingManifest,
      id: "slow",
      displayName: "Slow Provider",
    }),
    async resolve(_input, context) {
      context.emit?.({
        type: "source:start",
        providerId: "slow",
        sourceId: "source:slow:primary",
        at: context.now(),
        message: "Trying primary source",
      });
      await new Promise(() => {});
      throw new Error("unreachable");
    },
  };
  const engine = createProviderEngine({
    modules: [slowProvider],
    maxAttempts: 1,
    attemptTimeoutMs: 1,
    retryDelayMs: 0,
    now: () => "2026-06-21T00:00:00.000Z",
  });

  await expect(
    engine.resolve(
      {
        title: { id: "123", kind: "movie", title: "Demo" },
        mediaKind: "movie",
        intent: "play",
        allowedRuntimes: ["direct-http"],
      },
      "slow",
    ),
  ).rejects.toMatchObject({
    failure: { code: "timeout" },
    result: {
      status: "exhausted",
      trace: {
        events: [
          expect.objectContaining({
            type: "source:start",
            sourceId: "source:slow:primary",
          }),
        ],
      },
    },
  });
});

test("summarizeProviderTraceEvents exports source attempt breadcrumbs", () => {
  const summary = summarizeProviderTraceEvents([
    {
      type: "provider:start",
      providerId: "videasy",
      at: "2026-06-21T00:00:00.000Z",
      message: "Started Videasy",
    },
    {
      type: "source:start",
      providerId: "videasy",
      sourceId: "source:videasy:neon",
      at: "2026-06-21T00:00:01.000Z",
      attempt: 1,
      message: "Trying Neon",
      attributes: { serverId: "luffy" },
    },
    {
      type: "source:failed",
      providerId: "videasy",
      sourceId: "source:videasy:neon",
      at: "2026-06-21T00:00:02.000Z",
      attempt: 1,
      message: "Neon failed",
      attributes: { failureClass: "candidate-timeout", serverId: "luffy", stage: "decrypt" },
    },
  ]);

  expect(summary.eventCount).toBe(3);
  expect(summary.lastEvent).toMatchObject({
    type: "source:failed",
    failureClass: "candidate-timeout",
    serverId: "luffy",
    stage: "decrypt",
  });
  expect(summary.sourceAttempts.map((event) => event.type)).toEqual([
    "source:start",
    "source:failed",
  ]);
});

test("summarizeProviderTraceEvents keeps measured stage durations alongside attempt events", () => {
  // The real Miruro shape: stages report `durationMs` on the event that ends
  // them, and a healthy stage ends on `source:success` carrying no attempt,
  // server, or failure class. Both of those used to disqualify it.
  const summary = summarizeProviderTraceEvents([
    {
      type: "source:success",
      providerId: "miruro",
      sourceId: "source:miruro:episodes",
      at: "2026-08-24T00:00:01.000Z",
      message: "Fetched Miruro episode catalog",
      durationMs: 4841,
      attributes: { providers: 7 },
    },
    {
      type: "source:failed",
      providerId: "miruro",
      sourceId: "source:miruro:kiwi",
      at: "2026-08-24T00:00:06.000Z",
      attempt: 1,
      message: "kiwi timed out",
      attributes: { failureClass: "candidate-timeout" },
    },
    {
      type: "source:success",
      providerId: "miruro",
      sourceId: "source:miruro:source-cycle",
      at: "2026-08-24T00:00:07.000Z",
      message: "Resolved a Miruro source",
      durationMs: 5840,
    },
  ]);

  expect(
    summary.sourceAttempts.map((event) => [event.sourceId, event.durationMs] as const),
  ).toEqual([
    ["source:miruro:episodes", 4841],
    ["source:miruro:kiwi", undefined],
    ["source:miruro:source-cycle", 5840],
  ]);
});

test("summarizeProviderTraceEvents prefers canonical cycle events over provider-local source notes", () => {
  const summary = summarizeProviderTraceEvents([
    {
      type: "source:start",
      providerId: "videasy",
      sourceId: "source:videasy:mb-flix",
      at: "2026-06-21T00:00:00.000Z",
      message: "Trying Videasy source Luffy",
    },
    {
      type: "source:start",
      providerId: "videasy",
      sourceId: "source:videasy:mb-flix",
      at: "2026-06-21T00:00:00.000Z",
      attempt: 1,
      message: "Luffy",
      attributes: { serverId: "mb-flix" },
    },
    {
      type: "source:start",
      providerId: "videasy",
      sourceId: "source:videasy:mb-flix",
      at: "2026-06-21T00:00:00.000Z",
      attempt: 1,
      message: "Luffy duplicate",
      attributes: { serverId: "mb-flix" },
    },
  ]);

  expect(summary.sourceAttempts).toEqual([
    expect.objectContaining({
      type: "source:start",
      message: "Luffy",
      sourceId: "source:videasy:mb-flix",
      serverId: "mb-flix",
    }),
  ]);
});

/**
 * Mirrors the shape every real scraper uses: endpoint health is recorded from
 * inside the provider's own catch block, which an abort lands in just like a
 * genuine error would.
 */
function healthReportingModule(
  id: string,
  behaviour: {
    readonly delayMs: number;
    readonly succeeds: boolean;
    readonly onStart?: (id: string) => void;
  },
): CoreProviderModule {
  return {
    // SAFETY: deliberately partial test stub — the test only exercises the members it defines.
    providerId: id as never,
    manifest: defineProviderManifest({ ...vidkingManifest, id, displayName: id }),
    async resolve(input, context) {
      behaviour.onStart?.(id);
      try {
        await new Promise<void>((resolve, reject) => {
          // sleep-allow: provider double delay; these hedge tests still order real timers
          const timer = setTimeout(resolve, behaviour.delayMs);
          context.signal?.addEventListener(
            "abort",
            () => {
              clearTimeout(timer);
              reject(new Error(`${id} aborted`));
            },
            { once: true },
          );
        });
      } catch (error) {
        // Exactly the videasy ordering: report, then propagate.
        // SAFETY: deliberately partial test stub — the test only exercises the members it defines.
        context.endpointHealth?.recordFailure(id as never, `${id}-endpoint`, {
          class: "server-error",
          titleId: input.title.id,
          at: context.now(),
        });
        throw error;
      }
      if (!behaviour.succeeds) throw new Error(`${id} failed`);
      return {
        status: "resolved",
        providerId: id,
        selectedStreamId: `stream:${id}`,
        streams: [
          {
            id: `stream:${id}`,
            providerId: id,
            url: `https://cdn.example/${id}.m3u8`,
            protocol: "hls",
            confidence: 0.9,
            cachePolicy: { ttlClass: "stream-manifest", scope: "local", keyParts: [] },
          },
        ],
        subtitles: [],
        trace: {
          id: `trace:${id}`,
          startedAt: context.now(),
          title: input.title,
          cacheHit: false,
          steps: [],
          failures: [],
        },
        failures: [],
      } as never;
    },
  };
}

function recordingEndpointHealth(recorded: Array<{ endpoint: string; class: string }>) {
  return {
    shouldTry: () => true,
    recordSuccess: () => {},
    recordFailure: (_providerId: never, endpoint: string, info: { class: string }) => {
      recorded.push({ endpoint, class: info.class });
    },
  };
}

test("a hedge loser does not leave endpoint-health evidence against itself", async () => {
  const recorded: Array<{ endpoint: string; class: string }> = [];
  const engine = createProviderEngine({
    modules: [
      healthReportingModule("slow-primary", { delayMs: 5_000, succeeds: true }),
      healthReportingModule("fast-hedge", { delayMs: 20, succeeds: true }),
    ],
    maxAttempts: 1,
    hedgeDelayMs: 30,
    // SAFETY: deliberately partial test stub — the test only exercises the members it defines.
    endpointHealth: recordingEndpointHealth(recorded) as never,
  });

  const output = await engine.resolveWithFallback(
    // SAFETY: deliberately partial test stub — the test only exercises the members it defines.
    HEDGE_INPUT as never,
    // SAFETY: deliberately partial test stub — the test only exercises the members it defines.
    ["slow-primary", "fast-hedge"] as never,
  );

  // SAFETY: deliberately partial test stub — the test only exercises the members it defines.
  expect(output.providerId).toBe("fast-hedge" as never);
  // slow-primary was cancelled because it lost a race we started. Recording a
  // server-error for it quarantines a healthy endpoint for an hour.
  expect(recorded).toEqual([]);
});

test("a genuine attempt timeout is still recorded as endpoint evidence", async () => {
  const recorded: Array<{ endpoint: string; class: string }> = [];
  const engine = createProviderEngine({
    modules: [healthReportingModule("too-slow", { delayMs: 5_000, succeeds: true })],
    maxAttempts: 1,
    attemptTimeoutMs: 20,
    // SAFETY: deliberately partial test stub — the test only exercises the members it defines.
    endpointHealth: recordingEndpointHealth(recorded) as never,
  });

  // SAFETY: deliberately partial test stub — the test only exercises the members it defines.
  await engine.resolveWithFallback(HEDGE_INPUT as never, ["too-slow"] as never);

  expect(recorded).toEqual([{ endpoint: "too-slow-endpoint", class: "server-error" }]);
});

test("sequential fallback records the in-flight provider as aborted on cancel", async () => {
  const engine = createProviderEngine({
    modules: [healthReportingModule("slow-only", { delayMs: 5_000, succeeds: true })],
    maxAttempts: 1,
    attemptTimeoutMs: 60_000,
  });

  const controller = new AbortController();
  const pending = engine.resolveWithFallback(
    // SAFETY: deliberately partial test stub — the test only exercises the members it defines.
    HEDGE_INPUT as never,
    // SAFETY: deliberately partial test stub — the test only exercises the members it defines.
    ["slow-only"] as never,
    controller.signal,
  );
  await nextTurn();
  controller.abort("playback-loading-command-fallback");

  const output = await pending;
  expect(output.result).toBeNull();
  // The attempt was cancelled mid-flight — it must be visible as aborted, not
  // silently dropped or rewritten as a provider failure.
  // SAFETY: deliberately partial test stub — the test only exercises the members it defines.
  expect(output.attempts).toEqual([{ providerId: "slow-only", aborted: true }] as never);
});

test("hedged fallback records the losing candidate as aborted, in candidate order", async () => {
  const engine = createProviderEngine({
    modules: [
      healthReportingModule("slow-primary", { delayMs: 5_000, succeeds: true }),
      healthReportingModule("fast-hedge", { delayMs: 20, succeeds: true }),
    ],
    maxAttempts: 1,
    hedgeDelayMs: 30,
  });

  const output = await engine.resolveWithFallback(
    // SAFETY: deliberately partial test stub — the test only exercises the members it defines.
    HEDGE_INPUT as never,
    // SAFETY: deliberately partial test stub — the test only exercises the members it defines.
    ["slow-primary", "fast-hedge"] as never,
  );

  // SAFETY: deliberately partial test stub — the test only exercises the members it defines.
  expect(output.providerId).toBe("fast-hedge" as never);
  // slow-primary was in flight when fast-hedge won. Dropping it would hide the
  // last act of the timeline from diagnostics and problem classification.
  expect(output.attempts).toHaveLength(2);
  expect(output.attempts[0]).toMatchObject({ providerId: "slow-primary", aborted: true });
  expect(output.attempts[1]).toMatchObject({ providerId: "fast-hedge" });
  expect(output.attempts[1]?.result?.status).toBe("resolved");
});

test("hedged fallback records every in-flight candidate as aborted on cancel", async () => {
  const started: string[] = [];
  const onStart = (id: string) => started.push(id);
  const engine = createProviderEngine({
    modules: [
      healthReportingModule("slow-a", { delayMs: 5_000, succeeds: true, onStart }),
      healthReportingModule("slow-b", { delayMs: 5_000, succeeds: true, onStart }),
    ],
    maxAttempts: 1,
    hedgeDelayMs: 10,
    attemptTimeoutMs: 60_000,
  });

  jest.useFakeTimers();
  try {
    const controller = new AbortController();
    const pending = engine.resolveWithFallback(
      // SAFETY: deliberately partial test stub — the test only exercises the members it defines.
      HEDGE_INPUT as never,
      // SAFETY: deliberately partial test stub — the test only exercises the members it defines.
      ["slow-a", "slow-b"] as never,
      controller.signal,
    );
    jest.advanceTimersByTime(20);
    // Both candidates must really be in flight before the cancel, or the test
    // would pass on a hedge that was never launched.
    for (let hop = 0; hop < 50 && started.length < 2; hop += 1) await Promise.resolve();
    expect(started).toEqual(["slow-a", "slow-b"]);
    controller.abort("provider-fallback-picker");
    jest.advanceTimersByTime(1);
    await Promise.resolve();

    const output = await pending;
    expect(output.result).toBeNull();
    // SAFETY: deliberately partial test stub — the test only exercises the members it defines.
    expect(
      output.attempts.map((attempt) => [attempt.providerId, attempt.aborted] as const),
    ).toEqual([
      ["slow-a", true],
      ["slow-b", true],
    ] as never);
  } finally {
    jest.useRealTimers();
  }
});

function nextTurn(): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, 0);
  });
}
