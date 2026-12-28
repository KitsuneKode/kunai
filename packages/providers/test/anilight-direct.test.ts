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
    let cancelled = false;
    let probed = false;
    const ctx = contextReturning((url, init) => {
      if (url.includes("/anime/check-exists")) return Response.json(fixture.checkExists);
      if (url.includes("/watch/")) return Response.json(fixture.watch);
      if (url.includes("/sources/session")) return Response.json(fixture.session);
      if (url.includes("backup=true")) return Response.json(fixture.sources);
      if (url.includes("/sources?")) {
        if (failure === "unavailable") return new Response(null, { status: 503 });
        return new Promise<Response>((_, reject) =>
          init?.signal?.addEventListener(
            "abort",
            () => {
              cancelled = true;
              reject(new DOMException("Aborted", "AbortError"));
            },
            { once: true },
          ),
        );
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
    if (failure === "stalled") {
      expect(cancelled).toBe(true);
      expect(result.inventoryIncomplete).toBe(true);
    }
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

test("a rejected media probe leaves the pending AniLight mirror available", async () => {
  const late = Promise.withResolvers<Response>();
  const ctx = contextReturning((url, init) => {
    if (url.includes("/anime/check-exists")) return Response.json(fixture.checkExists);
    if (url.includes("/watch/")) return Response.json(fixture.watch);
    if (url.includes("/sources/session")) return Response.json(fixture.session);
    if (url.includes("backup=true")) {
      init?.signal?.addEventListener(
        "abort",
        () => late.reject(new DOMException("Aborted", "AbortError")),
        { once: true },
      );
      return late.promise;
    }
    if (url.includes("/sources?")) return Response.json(fixture.sources);
    if (url.endsWith("/redacted-media-token")) {
      late.resolve(
        Response.json({
          ...fixture.sources,
          sources: [{ ...fixture.sources.sources[0], url: "backup-video" }],
        }),
      );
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
  expect(result.status).toBe("resolved");
  expect(result.streamReachabilityVerified).toBe(true);
  expect(result.streams.find((item) => item.id === result.selectedStreamId)?.url).toEndWith(
    "/backup-video",
  );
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
