import { describe, expect, test } from "bun:test";

import type { ProviderResolveInput, ProviderRuntimeContext } from "@kunai/types";

import { imoviesProviderModule } from "../src/imovies/direct";
import fixture from "./fixtures/imovies/stream-movie.json";

const MOVIE_INPUT: ProviderResolveInput = {
  title: { id: "tmdb:438631", kind: "movie", title: "Dune", year: 2021, tmdbId: "438631" },
  episode: { season: 1, episode: 1 },
  mediaKind: "movie",
  intent: "play",
  allowedRuntimes: ["direct-http"],
};

const PRIME_MASTER = `#EXTM3U
#EXT-X-STREAM-INF:BANDWIDTH=16000000,RESOLUTION=3840x2160
https://prime.example/variant-2160.m3u8
`;
const CHILD = "#EXTM3U\n#EXT-X-TARGETDURATION:6\n#EXTINF:6.0,\nseg-1.ts\n";
const SEGMENT = new Uint8Array(2048);

function contextWith(
  handler?: (url: string, init?: RequestInit) => Response | Promise<Response> | undefined,
): ProviderRuntimeContext {
  return {
    providerId: "imovies",
    now: () => "2026-12-26T00:00:00.000Z",
    fetch: {
      runtime: "direct-http",
      fetch: async (url: string | URL | Request, init?: RequestInit) => {
        const href = url instanceof Request ? url.url : url.toString();
        const override = handler?.(href, init);
        if (override) return override;
        if (href.startsWith("https://imovies.st/api/stream/movie/")) {
          return Response.json(fixture);
        }
        if (href.startsWith("https://imovies.st/api/stream/tv/")) {
          return Response.json(fixture);
        }
        if (href.startsWith("https://imovies.st/api/stream/direct/prime/")) {
          return Response.json({
            status: "ready",
            source: {
              id: "server-direct-prime",
              name: "Prime",
              label: "Prime",
              type: "hls",
              url: "https://prime.example/master.m3u8",
              quality: "Auto",
            },
          });
        }
        if (href === "https://prime.example/master.m3u8") {
          return new Response(PRIME_MASTER, {
            status: 200,
            headers: { "content-type": "application/vnd.apple.mpegurl" },
          });
        }
        if (href === "https://prime.example/variant-2160.m3u8") {
          return new Response(CHILD, {
            status: 200,
            headers: { "content-type": "application/vnd.apple.mpegurl" },
          });
        }
        if (href === "https://cdn.example/castle/index.m3u8") {
          return new Response(CHILD, {
            status: 200,
            headers: { "content-type": "application/vnd.apple.mpegurl" },
          });
        }
        if (href.endsWith("/seg-1.ts")) {
          return new Response(SEGMENT, {
            status: 206,
            headers: { "content-type": "video/mp2t", "content-range": "bytes 0-2047/2048" },
          });
        }
        return new Response("miss", { status: 404 });
      },
    },
  };
}

describe("iMovies direct resolver", () => {
  test("resolves Prime 4K first, skips embed rows, and keeps Citadel fallback", async () => {
    const result = await imoviesProviderModule.resolve(MOVIE_INPUT, contextWith());

    expect(result.status).toBe("resolved");
    expect(result.streamReachabilityVerified).toBe(true);
    expect(result.streams.some((s) => s.url?.includes("embed.example"))).toBe(false);
    expect(result.streams[0]?.sourceId).toContain("prime");
    expect(result.streams[0]?.qualityLabel).toBe("2160p");
    expect(result.streams.some((s) => s.sourceId?.includes("castle"))).toBe(true);
  });

  test("independent playlist reads overlap, deduplicate and preserve input order", async () => {
    const first = Promise.withResolvers<Response>();
    const started: string[] = [];
    const context = contextWith((url) => {
      if (url.includes("/api/stream/movie/"))
        return Response.json({
          sources: ["a", "a", "b", "c", "d"].map((id) => ({
            id,
            type: "hls",
            url: "https://cdn.example/" + id + "/index.m3u8",
          })),
        });
      if (url.endsWith("/index.m3u8")) {
        started.push(new URL(url).pathname);
        if (url.endsWith("/a/index.m3u8")) return first.promise;
        return new Response(CHILD);
      }
    });
    const pending = imoviesProviderModule.resolve(MOVIE_INPUT, context);
    // The first playlist stays pending through one complete event-loop turn.
    await new Promise<void>((resolve) => setImmediate(resolve));
    const beforeRelease = started.slice();
    first.resolve(new Response(CHILD));
    const result = await pending;
    expect(beforeRelease).toEqual(["/a/index.m3u8", "/b/index.m3u8", "/c/index.m3u8"]);
    expect(result.streams.map((stream) => stream.serverName)).toEqual(["a", "b", "c", "d"]);
    expect(result.streamReachabilityVerified).toBe(true);
  });

  test("falls back to Citadel when Prime answers busy", async () => {
    const result = await imoviesProviderModule.resolve(
      MOVIE_INPUT,
      contextWith((url) =>
        url.includes("/api/stream/direct/prime/")
          ? Response.json({ status: "upstream_error", error: "Prime is busy" })
          : undefined,
      ),
    );

    expect(result.status).toBe("resolved");
    expect(result.streams).toHaveLength(1);
    expect(result.streams[0]?.sourceId).toContain("castle");
  });

  test("a request given up while Prime answers is cancelled, not a missing title", async () => {
    const stop = new AbortController();
    const context = contextWith((url) => {
      if (!url.includes("/api/stream/direct/prime/")) return undefined;
      stop.abort();
      throw new DOMException("stopped", "AbortError");
    });
    const result = await imoviesProviderModule.resolve(MOVIE_INPUT, {
      ...context,
      signal: stop.signal,
    });
    expect(result.failures.at(-1)?.code).toBe("cancelled");
  });

  test("addresses TV episodes via /api/stream/tv/{tmdb}/{season}/{episode}", async () => {
    const seen: string[] = [];
    const result = await imoviesProviderModule.resolve(
      {
        title: { id: "tmdb:1396", kind: "series", title: "Breaking Bad", tmdbId: "1396" },
        episode: { season: 3, episode: 7 },
        mediaKind: "series",
        intent: "play",
        allowedRuntimes: ["direct-http"],
      },
      contextWith((url) => {
        seen.push(url);
        return undefined;
      }),
    );

    expect(result.status).toBe("resolved");
    expect(seen).toContain("https://imovies.st/api/stream/tv/1396/3/7");
  });

  test("fails closed when every HLS candidate refuses", async () => {
    const result = await imoviesProviderModule.resolve(
      MOVIE_INPUT,
      contextWith((url) =>
        url.endsWith("/seg-1.ts") ? new Response("forbidden", { status: 403 }) : undefined,
      ),
    );

    expect(result.status).not.toBe("resolved");
    expect(result.streams).toEqual([]);
  });
});
