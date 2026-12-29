import { describe, expect, test } from "bun:test";

import type { ProviderResolveInput, ProviderRuntimeContext } from "@kunai/types";

import { anilightProviderModule } from "../src/anilight/direct";
import fixture from "./fixtures/anilight/frieren.json";

const INPUT: ProviderResolveInput = {
  title: {
    id: "anilist:154587",
    kind: "anime",
    title: "Frieren: Beyond Journey's End",
    anilistId: "154587",
  },
  episode: { episode: 1 },
  mediaKind: "anime",
  intent: "play",
  allowedRuntimes: ["direct-http"],
};

function contextReturning(
  handler: (url: string, init?: RequestInit) => Response | Promise<Response>,
): ProviderRuntimeContext {
  return {
    providerId: "anilight",
    now: () => "2026-11-27T00:00:00.000Z",
    fetch: {
      runtime: "direct-http",
      fetch: async (url: string | URL | Request, init?: RequestInit) =>
        handler(url instanceof URL ? url.href : url instanceof Request ? url.url : url, init),
    },
  };
}

function anilightContext(): ProviderRuntimeContext {
  return contextReturning((url) => {
    if (url.includes("/anime/check-exists")) return Response.json(fixture.checkExists);
    if (url.includes("/search?")) return Response.json(fixture.search);
    if (url.includes("/sources/session")) return Response.json(fixture.session);
    if (url.includes("/watch/sousou-no-frieren")) return Response.json(fixture.watch);
    if (url.includes("/sources?") && url.includes("backup=true")) {
      return Response.json({ ...fixture.sources, sources: [], tracks: [] });
    }
    if (url.includes("/sources?")) return Response.json(fixture.sources);
    if (url.startsWith("https://media.satella.buzz/e/")) {
      return new Response(new Uint8Array(2048), {
        status: 206,
        headers: {
          "content-type": "video/mp4",
          "content-range": "bytes 0-2047/352648456",
        },
      });
    }
    return new Response("fixture miss", { status: 404 });
  });
}

describe("AniLight direct resolver", () => {
  test("searches its AniList-backed catalog", async () => {
    const results = await anilightProviderModule.search?.({ query: "Frieren" }, anilightContext());
    expect(results?.[0]).toMatchObject({
      id: "sousou-no-frieren",
      title: "Frieren: Beyond Journey's End",
      episodeCount: 28,
      subtitleAvailability: "softsub",
    });
    expect(results?.[0]?.availableAudioModes).toEqual(["sub", "dub"]);
    expect(results?.[0]?.externalIds?.anilistId).toBe("154587");
  });

  test("lists provider-native episode identities", async () => {
    const rows = await anilightProviderModule.listEpisodes?.(
      { title: INPUT.title },
      anilightContext(),
    );
    expect(rows?.[0]).toMatchObject({ index: 1, name: "The Journey's End" });
    expect(rows?.[0]?.providerEpisodeIdentity).toEqual({
      providerId: "anilight",
      value: "ep:1",
    });
  });

  test("an episode's name is text, not markup", async () => {
    const context = contextReturning((url) => {
      if (url.includes("/anime/check-exists")) return Response.json(fixture.checkExists);
      const watch = structuredClone(fixture.watch);
      Object.assign(watch.episodes[0] ?? {}, {
        title: "Kakashi&#39;s <i>Final</i> Decision, 1 < 2 > 0",
      });
      return Response.json(watch);
    });
    const rows = await anilightProviderModule.listEpisodes?.({ title: INPUT.title }, context);
    expect(rows?.[0]?.name).toBe("Kakashi's Final Decision, 1 < 2 > 0");
  });

  test("resolves a recorded sub payload through the declared media proxy with soft subtitles", async () => {
    const result = await anilightProviderModule.resolve(INPUT, anilightContext());

    expect(result.status).toBe("resolved");
    expect(result.streamReachabilityVerified).toBe(true);
    expect(result.streams[0]?.url).toBe("https://media.satella.buzz/e/redacted-media-token");
    expect(result.streams[0]).toMatchObject({
      protocol: "mp4",
      presentation: "sub",
      qualityLabel: "1080p",
      headers: {
        Referer: "https://anilight.live/",
        Origin: "https://anilight.live",
      },
    });
    expect(result.streams[0]?.audioLanguages).toEqual(["ja"]);
    expect(result.subtitles.map((subtitle) => subtitle.language)).toEqual(
      expect.arrayContaining(["en", "es"]),
    );
    expect(result.subtitles[0]?.url).toContain("/proxy/captions?token=");
    expect(result.sources?.some((source) => source.label === "Sub kira")).toBe(true);
  });

  test("uses probeFetch for source session and sources so the signed media token matches player network family", async () => {
    const probeUrls: string[] = [];
    const metadataUrls: string[] = [];
    const respond = (url: string) => {
      if (url.includes("/anime/check-exists")) return Response.json(fixture.checkExists);
      if (url.includes("/sources/session")) return Response.json(fixture.session);
      if (url.includes("/watch/sousou-no-frieren")) return Response.json(fixture.watch);
      if (url.includes("/sources?") && url.includes("backup=true")) {
        return Response.json({ ...fixture.sources, sources: [], tracks: [] });
      }
      if (url.includes("/sources?")) return Response.json(fixture.sources);
      if (url.startsWith("https://media.satella.buzz/e/")) {
        return new Response(new Uint8Array(2048), {
          status: 206,
          headers: { "content-type": "video/mp4", "content-range": "bytes 0-2047/352648456" },
        });
      }
      return new Response("fixture miss", { status: 404 });
    };
    const ctx: ProviderRuntimeContext = {
      providerId: "anilight",
      now: () => "2026-11-27T00:00:00.000Z",
      fetch: {
        runtime: "direct-http",
        fetch: async (url) => {
          const href = url instanceof URL ? url.href : url instanceof Request ? url.url : url;
          metadataUrls.push(href);
          return respond(href);
        },
        probeFetch: async (url) => {
          const href = url instanceof URL ? url.href : url instanceof Request ? url.url : url;
          probeUrls.push(href);
          return respond(href);
        },
      },
    };
    const result = await anilightProviderModule.resolve(INPUT, ctx);
    expect(result.status).toBe("resolved");
    expect(probeUrls.some((url) => url.includes("/sources/session"))).toBe(true);
    expect(probeUrls.some((url) => url.includes("/sources?"))).toBe(true);
    expect(metadataUrls.some((url) => url.includes("/sources/session"))).toBe(false);
    expect(probeUrls.some((url) => url.includes("/anime/check-exists"))).toBe(true);
    expect(probeUrls.some((url) => url.includes("/watch/sousou-no-frieren"))).toBe(true);
  });

  test("caches watch episode payloads per context across listEpisodes and resolve", async () => {
    let watchFetches = 0;
    const ctx = contextReturning((url) => {
      if (url.includes("/anime/check-exists")) return Response.json(fixture.checkExists);
      if (url.includes("/sources/session")) return Response.json(fixture.session);
      if (url.includes("/watch/sousou-no-frieren")) {
        watchFetches += 1;
        return Response.json(fixture.watch);
      }
      if (url.includes("/sources?") && url.includes("backup=true")) {
        return Response.json({ ...fixture.sources, sources: [], tracks: [] });
      }
      if (url.includes("/sources?")) return Response.json(fixture.sources);
      if (url.startsWith("https://media.satella.buzz/e/")) {
        return new Response(new Uint8Array(2048), {
          status: 206,
          headers: { "content-type": "video/mp4", "content-range": "bytes 0-2047/352648456" },
        });
      }
      return new Response("fixture miss", { status: 404 });
    });

    const episodes = await anilightProviderModule.listEpisodes?.({ title: INPUT.title }, ctx);
    const resolved = await anilightProviderModule.resolve(INPUT, ctx);

    expect(episodes?.length).toBeGreaterThan(0);
    expect(resolved.status).toBe("resolved");
    expect(watchFetches).toBe(1);
  });

  test("fails closed when the requested dub is unavailable", async () => {
    const ctx = contextReturning((url) => {
      if (url.includes("/anime/check-exists")) return Response.json(fixture.checkExists);
      if (url.includes("/watch/")) {
        return Response.json({
          ...fixture.watch,
          episodes: [{ ...fixture.watch.episodes[0], dub: false, dubReleased: false }],
        });
      }
      return new Response("unexpected", { status: 500 });
    });
    const result = await anilightProviderModule.resolve(
      { ...INPUT, preferredAudioLanguage: "en" },
      ctx,
    );
    expect(result.status).toBe("exhausted");
    expect(result.failures[0]?.message).toContain("no dub audio");
  });

  test("sends Referer and Origin on media proxy probes so satella does not return client_network_mismatch", async () => {
    const ctx = contextReturning((url, init) => {
      if (url.includes("/anime/check-exists")) return Response.json(fixture.checkExists);
      if (url.includes("/sources/session")) return Response.json(fixture.session);
      if (url.includes("/watch/sousou-no-frieren")) return Response.json(fixture.watch);
      if (url.includes("/sources?") && url.includes("backup=true")) {
        return Response.json({ ...fixture.sources, sources: [], tracks: [] });
      }
      if (url.includes("/sources?")) return Response.json(fixture.sources);
      if (url.startsWith("https://media.satella.buzz/e/")) {
        const headers = new Headers(init?.headers);
        if (
          headers.get("referer") !== "https://anilight.live/" ||
          headers.get("origin") !== "https://anilight.live"
        ) {
          return Response.json({ error: "client_network_mismatch" }, { status: 403 });
        }
        return new Response(new Uint8Array(2048), {
          status: 206,
          headers: {
            "content-type": "video/mp4",
            "content-range": "bytes 0-2047/352648456",
          },
        });
      }
      return new Response("fixture miss", { status: 404 });
    });
    const result = await anilightProviderModule.resolve(INPUT, ctx);
    expect(result.status).toBe("resolved");
    expect(result.streamReachabilityVerified).toBe(true);
  });
});

test.each(["unavailable", "stalled"])(
  "AniLight verifies a working backup when the primary is %s",
  async (failure) => {
    let probed = false;
    const ctx = contextReturning((url) => {
      if (url.includes("/anime/check-exists")) return Response.json(fixture.checkExists);
      if (url.includes("/watch/")) return Response.json(fixture.watch);
      if (url.includes("/sources/session")) return Response.json(fixture.session);
      if (url.includes("backup=true")) return Response.json(fixture.sources);
      if (url.includes("/sources?")) {
        if (failure === "unavailable") return new Response(null, { status: 503 });
        return Promise.reject(new DOMException("Aborted", "TimeoutError"));
      }
      if (url.startsWith("https://media.satella.buzz/e/")) {
        probed = true;
        return new Response(new Uint8Array(2048), {
          status: 206,
          headers: { "content-type": "video/mp4", "content-range": "bytes 0-2047/352648456" },
        });
      }
      return new Response(null, { status: 404 });
    });
    const result = await anilightProviderModule.resolve(INPUT, ctx);
    expect(result.status).toBe("resolved");
    expect(probed).toBe(true);
    expect(result.streamReachabilityVerified).toBe(true);
    expect(result.sources?.some((s) => s.label === "Sub kira backup")).toBe(true);
  },
);

test("AniLight keeps the primary error if the backup has no media", async () => {
  const ctx = contextReturning((url) => {
    if (url.includes("/anime/check-exists")) return Response.json(fixture.checkExists);
    if (url.includes("/watch/")) return Response.json(fixture.watch);
    if (url.includes("/sources/session")) return Response.json(fixture.session);
    if (url.includes("backup=true")) return Response.json({ sources: [] });
    return new Response(null, { status: 503 });
  });
  const result = await anilightProviderModule.resolve(INPUT, ctx);
  expect(result.status).toBe("exhausted");
  expect(result.failures[0]?.message).toContain("503");
});

test("a rejected media probe falls back to the backup mirror", async () => {
  let backupRequested = false;
  const ctx = contextReturning((url) => {
    if (url.includes("/anime/check-exists")) return Response.json(fixture.checkExists);
    if (url.includes("/watch/")) return Response.json(fixture.watch);
    if (url.includes("/sources/session")) return Response.json(fixture.session);
    if (url.includes("backup=true")) {
      backupRequested = true;
      return Response.json({
        ...fixture.sources,
        sources: [{ ...fixture.sources.sources[0], url: "backup-video" }],
      });
    }
    if (url.includes("/sources?")) return Response.json(fixture.sources);
    if (url.endsWith("/redacted-media-token")) {
      return new Response(null, { status: 403 });
    }
    if (url.endsWith("/backup-video"))
      return new Response(new Uint8Array(2048), {
        status: 206,
        headers: { "content-type": "video/mp4", "content-range": "bytes 0-2047/352648456" },
      });
    return new Response(null, { status: 404 });
  });
  const result = await anilightProviderModule.resolve(INPUT, ctx);
  expect(backupRequested).toBe(true);
  expect(result.status).toBe("resolved");
  expect(result.streamReachabilityVerified).toBe(true);
  expect(result.streams.find((item) => item.id === result.selectedStreamId)?.url).toEndWith(
    "/backup-video",
  );
});

test("healthy automatic AniLight starts send only one sources request and reuse session and watch caches", async () => {
  let sessionCalls = 0;
  let watchCalls = 0;
  let primaryCalls = 0;
  let backupCalls = 0;
  const seenFetchSite: (string | null)[] = [];
  const fetchPort = {
    runtime: "direct-http" as const,
    fetch: async (url: string | URL | Request, init?: RequestInit) => {
      const href = url instanceof URL ? url.href : url instanceof Request ? url.url : url;
      if (href.startsWith("https://api.anilight.live/")) {
        seenFetchSite.push(new Headers(init?.headers).get("sec-fetch-site"));
      }
      if (href.includes("/anime/check-exists")) return Response.json(fixture.checkExists);
      if (href.includes("/watch/")) {
        watchCalls += 1;
        return Response.json(fixture.watch);
      }
      if (href.includes("/sources/session")) {
        sessionCalls += 1;
        return Response.json({
          sessionToken: "cached-token",
          expiresAt: Date.parse("2026-11-28T00:00:00.000Z"),
        });
      }
      if (href.includes("backup=true")) {
        backupCalls += 1;
        return Response.json(fixture.sources);
      }
      if (href.includes("/sources?")) {
        primaryCalls += 1;
        return Response.json(fixture.sources);
      }
      if (href.startsWith("https://media.satella.buzz/e/")) {
        return new Response(new Uint8Array(2048), {
          status: 206,
          headers: { "content-type": "video/mp4", "content-range": "bytes 0-2047/352648456" },
        });
      }
      return new Response(null, { status: 404 });
    },
  };
  const ctx1: ProviderRuntimeContext = {
    providerId: "anilight",
    now: () => "2026-11-27T00:00:00.000Z",
    fetch: fetchPort,
  };
  const ctx2: ProviderRuntimeContext = {
    providerId: "anilight",
    now: () => "2026-11-27T00:05:00.000Z",
    fetch: fetchPort,
  };

  const r1 = await anilightProviderModule.resolve(INPUT, ctx1);
  const r2 = await anilightProviderModule.resolve(INPUT, ctx2);
  expect(r1.status).toBe("resolved");
  expect(r2.status).toBe("resolved");
  expect(sessionCalls).toBe(1);
  expect(watchCalls).toBe(1);
  expect(primaryCalls).toBe(2);
  expect(backupCalls).toBe(0);
  expect(seenFetchSite.length).toBeGreaterThan(0);
  expect(seenFetchSite.every((value) => value === "same-site")).toBe(true);
});

test("AniLight does not call backup or retry when primary returns HTTP 429", async () => {
  let backupCalls = 0;
  let sessionCalls = 0;
  const ctx = contextReturning((url) => {
    if (url.includes("/anime/check-exists")) return Response.json(fixture.checkExists);
    if (url.includes("/watch/")) return Response.json(fixture.watch);
    if (url.includes("/sources/session")) {
      sessionCalls += 1;
      return Response.json(fixture.session);
    }
    if (url.includes("backup=true")) {
      backupCalls += 1;
      return Response.json(fixture.sources);
    }
    if (url.includes("/sources?")) return new Response(null, { status: 429 });
    return new Response(null, { status: 404 });
  });
  const result = await anilightProviderModule.resolve(INPUT, ctx);
  expect(result.status).toBe("exhausted");
  expect(result.failures[0]?.code).toBe("rate-limited");
  expect(backupCalls).toBe(0);
  expect(sessionCalls).toBe(1);
});

test("AniLight refreshes a rejected cached session token once on 401", async () => {
  let sessionCalls = 0;
  const fetchPort = {
    runtime: "direct-http" as const,
    fetch: async (url: string | URL | Request, init?: RequestInit) => {
      const href = url instanceof URL ? url.href : url instanceof Request ? url.url : url;
      if (href.includes("/anime/check-exists")) return Response.json(fixture.checkExists);
      if (href.includes("/watch/")) return Response.json(fixture.watch);
      if (href.includes("/sources/session")) {
        sessionCalls += 1;
        return Response.json({
          sessionToken: `token-${sessionCalls}`,
          expiresAt: Date.parse("2026-11-28T00:00:00.000Z"),
        });
      }
      if (href.includes("/sources?")) {
        const sent = new Headers(init?.headers).get("x-source-session");
        if (sent === "token-1") return new Response(null, { status: 401 });
        return Response.json(fixture.sources);
      }
      if (href.startsWith("https://media.satella.buzz/e/")) {
        return new Response(new Uint8Array(2048), {
          status: 206,
          headers: { "content-type": "video/mp4", "content-range": "bytes 0-2047/352648456" },
        });
      }
      return new Response(null, { status: 404 });
    },
  };
  const ctx: ProviderRuntimeContext = {
    providerId: "anilight",
    now: () => "2026-11-27T00:00:00.000Z",
    fetch: fetchPort,
  };
  const result = await anilightProviderModule.resolve(INPUT, ctx);
  expect(result.status).toBe("resolved");
  expect(sessionCalls).toBe(2);
});

test("an explicit AniLight refresh collects both mirrors for the picker", async () => {
  const ctx = contextReturning((url) => {
    if (url.includes("/anime/check-exists")) return Response.json(fixture.checkExists);
    if (url.includes("/watch/")) return Response.json(fixture.watch);
    if (url.includes("/sources/session")) return Response.json(fixture.session);
    if (url.includes("backup=true"))
      return Response.json({
        ...fixture.sources,
        sources: [{ ...fixture.sources.sources[0], url: "second-video" }],
      });
    if (url.includes("/sources?")) return Response.json(fixture.sources);
    if (url.startsWith("https://media.satella.buzz/e/"))
      return new Response(new Uint8Array(2048), {
        status: 206,
        headers: { "content-type": "video/mp4", "content-range": "bytes 0-2047/352648456" },
      });
    return new Response(null, { status: 404 });
  });
  const result = await anilightProviderModule.resolve({ ...INPUT, intent: "refresh" }, ctx);
  expect(result.streamReachabilityVerified).toBe(true);
  expect(result.inventoryIncomplete).not.toBe(true);
  expect(result.sources?.map((source) => source.label)).toEqual(["Sub kira", "Sub kira backup"]);
});
