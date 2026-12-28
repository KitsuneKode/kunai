import { describe, expect, test } from "bun:test";

import { createProviderEngine, defineProviderManifest, type CoreProviderModule } from "../src";

function makeProvider(
  id: string,
  streamUrl: string,
  onResolve?: () => Promise<void> | void,
): CoreProviderModule {
  return {
    providerId: id,
    manifest: defineProviderManifest({
      id,
      displayName: id,
      description: "Test",
      domain: `${id}.example`,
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
      cachePolicy: { ttlClass: "stream-manifest", scope: "local", keyParts: [id] },
      browserSafe: false,
      relaySafe: false,
    }),
    async resolve(input, context) {
      await onResolve?.();
      return {
        status: "resolved",
        providerId: id,
        selectedStreamId: `stream:${id}:1`,
        streamReachabilityVerified: true,
        streams: [
          {
            id: `stream:${id}:1`,
            providerId: id,
            url: streamUrl,
            protocol: "hls",
            confidence: 0.9,
            cachePolicy: { ttlClass: "stream-manifest", scope: "local", keyParts: [id] },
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
        healthDelta: { providerId: id, outcome: "success", at: context.now() },
      };
    },
  };
}

const INPUT = {
  title: { id: "tmdb:438631", kind: "movie" as const, title: "Dune" },
  mediaKind: "movie" as const,
  intent: "play" as const,
  startupPriority: "balanced" as const,
  allowedRuntimes: ["direct-http" as const],
};

describe("ProviderEngine acceptResult fallback", () => {
  test("sequential fallback moves past a provider whose only streams are blocked", async () => {
    const deadUrl = "https://site-a.example/dead.m3u8";
    const goodUrl = "https://site-b.example/working.m3u8";
    const calls: string[] = [];

    const engine = createProviderEngine({
      modules: [
        makeProvider("site-a", deadUrl, () => {
          calls.push("site-a");
        }),
        makeProvider("site-b", goodUrl, () => {
          calls.push("site-b");
        }),
      ],
      maxAttempts: 2,
      retryDelayMs: 0,
    });

    const out = await engine.resolveWithFallback(
      INPUT,
      ["site-a", "site-b"],
      undefined,
      undefined,
      (result) => result.streams.some((stream) => stream.url !== deadUrl),
    );

    expect(out.providerId).toBe("site-b");
    expect(out.result?.streams[0]?.url).toBe(goodUrl);
    // Blocked-only result is non-retryable, so site-a is called once and does
    // not carry a false-positive healthDelta success.
    expect(calls).toEqual(["site-a", "site-b"]);
    expect(out.attempts[0]?.failure?.code).toBe("expired");
    expect(out.attempts[0]?.result).toBeUndefined();
  });

  test("hedged fallback rejects a blocked-only winner so the backup provider wins", async () => {
    const deadUrl = "https://site-a.example/dead.m3u8";
    const goodUrl = "https://site-b.example/working.m3u8";
    const releaseSiteB = Promise.withResolvers<void>();

    const engine = createProviderEngine({
      modules: [
        makeProvider("site-a", deadUrl),
        makeProvider("site-b", goodUrl, () => releaseSiteB.promise),
      ],
      hedgeDelayMs: 1,
      maxAttempts: 1,
      retryDelayMs: 0,
    });

    const pending = engine.resolveWithFallback(
      INPUT,
      ["site-a", "site-b"],
      undefined,
      undefined,
      (result) => result.streams.some((stream) => stream.url !== deadUrl),
    );
    releaseSiteB.resolve();

    const out = await pending;
    expect(out.providerId).toBe("site-b");
    expect(out.result?.streams[0]?.url).toBe(goodUrl);
    expect(out.attempts[0]?.providerId).toBe("site-a");
    expect(out.attempts[0]?.failure?.code).toBe("expired");
  });
});
