import { describe, expect, test } from "bun:test";

import type { ProviderResolveInput, ProviderRuntimeContext } from "@kunai/types";

import { moanatvProviderModule } from "../src/moanatv/direct";

const SITE = "https://moanatv.live";
const RELAY = "https://relay.lfmx.app";

const MOVIE_INPUT: ProviderResolveInput = {
  title: {
    id: "tmdb:550",
    kind: "movie",
    title: "Fight Club",
    year: 1999,
    tmdbId: "550",
  },
  episode: { season: 1, episode: 1 },
  mediaKind: "movie",
  intent: "play",
  allowedRuntimes: ["direct-http"],
};

const MASTER_M3U8 = [
  "#EXTM3U",
  '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="audio",NAME="English",LANGUAGE="en",DEFAULT=YES,URI="/api/v/p/audio-en.m3u8"',
  '#EXT-X-MEDIA:TYPE=SUBTITLES,GROUP-ID="subs",NAME="English",LANGUAGE="en",URI="/api/v/p/sub-en.m3u8"',
  '#EXT-X-STREAM-INF:BANDWIDTH=7316973,RESOLUTION=1920x800,AUDIO="audio",SUBTITLES="subs"',
  "/api/v/p/1080p.m3u8",
  '#EXT-X-STREAM-INF:BANDWIDTH=24506053,RESOLUTION=3840x2160,VIDEO-RANGE=PQ,AUDIO="audio",SUBTITLES="subs"',
  "/api/v/p/2160p.m3u8",
].join("\n");

const MEDIA_M3U8 = ["#EXTM3U", "#EXT-X-TARGETDURATION:4", "#EXTINF:4.0,", "seg0.ts"].join("\n");

function validTsBytes(): Uint8Array {
  const bytes = new Uint8Array(188 * 8);
  for (let offset = 0; offset < bytes.length; offset += 188) bytes[offset] = 0x47;
  return bytes;
}

function makeContext(
  handler: (url: string, init?: RequestInit) => Response | Promise<Response>,
): ProviderRuntimeContext {
  const mockFetch = async (input: string | URL | Request, init?: RequestInit) => {
    const url = input instanceof URL ? input.href : input instanceof Request ? input.url : input;
    return handler(url, init);
  };
  return {
    now: () => "2027-01-15T00:00:00.000Z",
    fetch: {
      runtime: "direct-http",
      // SAFETY: test double implements the standard Fetch call signature used by provider tests.
      fetch: mockFetch as typeof fetch,
      // SAFETY: test double implements the standard Fetch call signature used by provider tests.
      probeFetch: mockFetch as typeof fetch,
      resolvesLocally: () => false,
    },
  };
}

describe("MoanaTV direct resolver", () => {
  test("resolves 4K HLS variants, multi-audio, and subtitles through the strict gate", async () => {
    const ctx = makeContext((url, init) => {
      if (url.startsWith(`${SITE}/api/v/l?`)) {
        return new Response(
          JSON.stringify({
            servers: { i7My6U: "TESTtokHange", SbSj3c: "TESTtokPieck" },
            down: [],
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      if (url === `${SITE}/api/v/TESTtokHange`) {
        return new Response(
          JSON.stringify({
            sources: [{ url: `${RELAY}/api/v/p/TESTmasterHange`, quality: "auto", type: "hls" }],
            subtitles: [{ url: `${SITE}/api/v/p/TESTsubEn.vtt`, language: "English", lang: "en" }],
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      if (url === `${SITE}/api/v/TESTtokPieck`) {
        return new Response("down", { status: 502 });
      }
      if (url === `${RELAY}/api/v/p/TESTmasterHange`) {
        return new Response(MASTER_M3U8, {
          status: 200,
          headers: { "content-type": "application/vnd.apple.mpegurl" },
        });
      }
      if (url.endsWith("/2160p.m3u8") || url.endsWith("/1080p.m3u8")) {
        return new Response(init?.method === "HEAD" ? null : MEDIA_M3U8, {
          status: 200,
          headers: { "content-type": "application/vnd.apple.mpegurl" },
        });
      }
      if (url.endsWith("/seg0.ts")) {
        return new Response(validTsBytes(), {
          status: 200,
          headers: { "content-type": "video/mp2t" },
        });
      }
      return new Response("not found", { status: 404 });
    });

    const result = await moanatvProviderModule.resolve(MOVIE_INPUT, ctx);
    expect(result.status).toBe("resolved");
    expect(result.streams.length).toBeGreaterThanOrEqual(1);
    expect(result.streams.some((s) => s.qualityLabel === "2160p" || s.qualityLabel === "4K")).toBe(
      true,
    );
    expect(result.streams[0]?.audioLanguages).toContain("en");
    expect(result.subtitles.length).toBeGreaterThan(0);
    // Pieck 4K failed with 502 and remains honestly represented in source inventory.
    expect(result.sources?.some((s) => s.label === "Pieck 4K" && s.status === "skipped")).toBe(
      true,
    );
  });

  test("falls back to /api/rivestream Citadel when /api/v/l returns 429", async () => {
    const ctx = makeContext((url, init) => {
      if (url.startsWith(`${SITE}/api/v/l?`)) {
        return new Response("rate limited", { status: 429 });
      }
      if (url.startsWith(`${SITE}/api/rivestream?`)) {
        return new Response(
          JSON.stringify({
            data: {
              sources: [
                {
                  quality: "720p | English",
                  url: "https://cdn.example.invalid/hls/720/index.m3u8",
                  source: "Citadel",
                  format: "hls",
                },
              ],
              captions: [
                {
                  file: "https://cdn.example.invalid/sub/English.vtt",
                  label: "English - Citadel",
                  language: "English",
                },
              ],
            },
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      if (url === "https://cdn.example.invalid/hls/720/index.m3u8") {
        return new Response(init?.method === "HEAD" ? null : MEDIA_M3U8, {
          status: 200,
          headers: { "content-type": "application/vnd.apple.mpegurl" },
        });
      }
      if (url.endsWith("/seg0.ts")) {
        return new Response(validTsBytes(), {
          status: 200,
          headers: { "content-type": "video/mp2t" },
        });
      }
      return new Response("not found", { status: 404 });
    });

    const result = await moanatvProviderModule.resolve(MOVIE_INPUT, ctx);
    expect(result.status).toBe("resolved");
    expect(result.streams[0]?.url).toBe("https://cdn.example.invalid/hls/720/index.m3u8");
    expect(result.subtitles[0]?.url).toBe("https://cdn.example.invalid/sub/English.vtt");
  });

  test("rejects anime media kind and refuses unverified streams under the strict gate", async () => {
    const animeResult = await moanatvProviderModule.resolve(
      { ...MOVIE_INPUT, mediaKind: "anime" },
      makeContext(() => new Response("nope", { status: 500 })),
    );
    expect(animeResult.status).toBe("exhausted");
    expect(animeResult.failures[0]?.code).toBe("unsupported-title");

    const deadGateCtx = makeContext((url) => {
      if (url.startsWith(`${SITE}/api/v/l?`)) {
        return new Response(JSON.stringify({ servers: { i7My6U: "TESTtokHange" }, down: [] }), {
          status: 200,
        });
      }
      if (url === `${SITE}/api/v/TESTtokHange`) {
        return new Response(
          JSON.stringify({
            sources: [{ url: `${RELAY}/api/v/p/TESTdead.m3u8`, quality: "1080p", type: "hls" }],
          }),
          { status: 200 },
        );
      }
      return new Response("forbidden", { status: 403 });
    });
    const deadResult = await moanatvProviderModule.resolve(MOVIE_INPUT, deadGateCtx);
    expect(deadResult.status).toBe("exhausted");
  });
});
