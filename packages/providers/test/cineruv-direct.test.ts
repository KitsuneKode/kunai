import { describe, expect, test } from "bun:test";

import type { ProviderResolveInput, ProviderRuntimeContext } from "@kunai/types";

import { cineruvProviderModule, unwrapCineruvProxySource } from "../src/cineruv/direct";
import fixture from "./fixtures/cineruv/stream-movie.json";

const INPUT: ProviderResolveInput = {
  title: { id: "tmdb:550", kind: "movie", title: "Fight Club", year: 1999, tmdbId: "550" },
  episode: { season: 1, episode: 1 },
  mediaKind: "movie",
  intent: "play",
  allowedRuntimes: ["direct-http"],
};

const PLAYLIST = "#EXTM3U\n#EXT-X-TARGETDURATION:6\n#EXTINF:6.0,\nseg-1.ts\n";
const SEGMENT = new Uint8Array(2048);

function contextWith(
  handler?: (url: string, init?: RequestInit) => Response | undefined,
): ProviderRuntimeContext {
  return {
    providerId: "cineruv",
    now: () => "2026-12-22T00:00:00.000Z",
    fetch: {
      runtime: "direct-http",
      fetch: async (url: string | URL | Request, init?: RequestInit) => {
        const href = url instanceof Request ? url.url : url.toString();
        const override = handler?.(href, init);
        if (override) return override;
        if (href.startsWith("https://api.cineruv.website/api/stream")) {
          return Response.json(fixture);
        }
        if (href.includes("/api/proxy/master.m3u8")) {
          return new Response(PLAYLIST, {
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

describe("Cineruv direct resolver", () => {
  test("resolves movie streams, filters vidrock duplicates, and keeps verified subtitles", async () => {
    const result = await cineruvProviderModule.resolve(INPUT, contextWith());

    expect(result.status).toBe("resolved");
    expect(result.streamReachabilityVerified).toBe(true);
    expect(result.streams.some((s) => s.sourceId?.includes("vidrock"))).toBe(false);
    expect(result.streams.map((s) => s.qualityLabel)).toContain("2160p");
    expect(result.streams.map((s) => s.qualityLabel)).toContain("1080p");
    expect(result.subtitles).toHaveLength(1);
    expect(result.subtitles[0]?.language).toBe("en");
  });

  test("addresses TV episodes with season and episode query params", async () => {
    const seen: string[] = [];
    const result = await cineruvProviderModule.resolve(
      {
        title: { id: "tmdb:1396", kind: "series", title: "Breaking Bad", tmdbId: "1396" },
        episode: { season: 2, episode: 4 },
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
    const streamUrl = new URL(seen.find((u) => u.includes("/api/stream")) ?? "");
    expect(streamUrl.searchParams.get("type")).toBe("tv");
    expect(streamUrl.searchParams.get("season")).toBe("2");
    expect(streamUrl.searchParams.get("episode")).toBe("4");
  });

  test("fails closed when every media segment refuses", async () => {
    const result = await cineruvProviderModule.resolve(
      INPUT,
      contextWith((url) =>
        url.endsWith("/seg-1.ts") ? new Response("forbidden", { status: 403 }) : undefined,
      ),
    );

    expect(result.status).not.toBe("resolved");
    expect(result.streams).toEqual([]);
  });

  test("ranks CineJoy Polaris ahead of VidZee and CineJoy Ultra when 1080p quality ties", async () => {
    const tiedSeriesResponse = {
      success: true,
      language: "en",
      primarySources: [
        {
          id: "cinejoy-ultra-nebula-0",
          name: "CineJoy Ultra • Nebula (1080p)",
          url: "https://api.cineruv.website/api/proxy/master.m3u8?url=nebula",
          type: "hls",
          quality: "1080p Full HD (4.7 Mbps)",
        },
        {
          id: "cinejoy-polaris-polaris-0",
          name: "CineJoy Polaris (1080p)",
          url: "https://api.cineruv.website/api/proxy/master.m3u8?url=polaris",
          type: "hls",
          quality: "1080p Full HD (5.0 Mbps)",
        },
        {
          id: "vidzee-v4-english",
          name: "VidZee • Studio Master (1080p FHD)",
          url: "https://api.cineruv.website/api/proxy/master.m3u8?url=vidzee",
          type: "hls",
          quality: "1080p Pure Studio Master (3.0 Mbps AAC)",
        },
      ],
    };

    const result = await cineruvProviderModule.resolve(
      {
        title: { id: "tmdb:1396", kind: "series", title: "Breaking Bad", tmdbId: "1396" },
        episode: { season: 1, episode: 1 },
        mediaKind: "series",
        intent: "play",
        allowedRuntimes: ["direct-http"],
      },
      contextWith((url) =>
        url.startsWith("https://api.cineruv.website/api/stream")
          ? Response.json(tiedSeriesResponse)
          : undefined,
      ),
    );

    expect(result.status).toBe("resolved");
    expect(result.streams.map((s) => s.sourceId)).toEqual([
      "source:cineruv:cinejoy_polaris_polaris_0",
      "source:cineruv:vidzee_v4_english",
      "source:cineruv:cinejoy_ultra_nebula_0",
    ]);
    const selected = result.streams.find((s) => s.id === result.selectedStreamId);
    expect(selected?.sourceId).toBe("source:cineruv:cinejoy_polaris_polaris_0");
  });

  test("falls back to VidZee when CineJoy Polaris refuses at the resolve gate", async () => {
    const tiedSeriesResponse = {
      success: true,
      language: "en",
      primarySources: [
        {
          id: "cinejoy-ultra-nebula-0",
          name: "CineJoy Ultra • Nebula (1080p)",
          url: "https://api.cineruv.website/api/proxy/master.m3u8?url=nebula",
          type: "hls",
          quality: "1080p Full HD",
        },
        {
          id: "cinejoy-polaris-polaris-0",
          name: "CineJoy Polaris (1080p)",
          url: "https://api.cineruv.website/api/proxy/master.m3u8?url=polaris",
          type: "hls",
          quality: "1080p Full HD",
        },
        {
          id: "vidzee-v4-english",
          name: "VidZee • Studio Master (1080p FHD)",
          url: "https://api.cineruv.website/api/proxy/master.m3u8?url=vidzee",
          type: "hls",
          quality: "1080p Full HD",
        },
      ],
    };

    const result = await cineruvProviderModule.resolve(
      INPUT,
      contextWith((url) => {
        if (url.startsWith("https://api.cineruv.website/api/stream")) {
          return Response.json(tiedSeriesResponse);
        }
        if (url.includes("url=polaris")) {
          return new Response("forbidden", { status: 403 });
        }
        return undefined;
      }),
    );

    expect(result.status).toBe("resolved");
    const selected = result.streams.find((s) => s.id === result.selectedStreamId);
    expect(selected?.sourceId).toBe("source:cineruv:vidzee_v4_english");
  });

  test("unwraps proxy master URLs to direct upstream with bounded Referer/Origin and falls back on refusal", async () => {
    const wrapped =
      "https://api.cineruv.website/api/proxy/master.m3u8?url=" +
      encodeURIComponent("https://cdn.example/hls/master.m3u8") +
      "&headers=" +
      encodeURIComponent(
        JSON.stringify({
          Origin: "https://upstream.example",
          Referer: "https://upstream.example/",
          Authorization: "Bearer secret",
          Cookie: "session=abc",
        }),
      );
    const unwrapped = unwrapCineruvProxySource(wrapped);
    expect(unwrapped?.url).toBe("https://cdn.example/hls/master.m3u8");
    expect(unwrapped?.headers.Origin).toBe("https://upstream.example");
    expect(unwrapped?.headers.Referer).toBe("https://upstream.example/");
    expect(unwrapped?.headers).not.toHaveProperty("Authorization");
    expect(unwrapped?.headers).not.toHaveProperty("Cookie");

    // Non-HTTPS, self-origin, and foreign proxy URLs are never unwrapped.
    expect(
      unwrapCineruvProxySource(
        "https://api.cineruv.website/api/proxy/master.m3u8?url=http%3A%2F%2Fcdn.example%2Fm.m3u8",
      ),
    ).toBeUndefined();
    expect(
      unwrapCineruvProxySource(
        "https://api.cineruv.website/api/proxy/master.m3u8?url=https%3A%2F%2Fapi.cineruv.website%2Floop.m3u8",
      ),
    ).toBeUndefined();

    const apiResponse = {
      success: true,
      language: "en",
      primarySources: [
        {
          id: "vidzee-v4",
          name: "VidZee (1080p)",
          url: wrapped.replace("cdn.example", "vidzee.example"),
          type: "hls",
          quality: "1080p",
        },
        {
          id: "vpn84-1080p",
          name: "VPN84 (1080p)",
          url: wrapped,
          type: "hls",
          quality: "1080p",
        },
      ],
    };

    const directResult = await cineruvProviderModule.resolve(
      INPUT,
      contextWith((url) => {
        if (url.startsWith("https://api.cineruv.website/api/stream")) {
          return Response.json(apiResponse);
        }
        if (url === "https://cdn.example/hls/master.m3u8") {
          return new Response(PLAYLIST, {
            status: 200,
            headers: { "content-type": "application/vnd.apple.mpegurl" },
          });
        }
        return undefined;
      }),
    );
    expect(directResult.status).toBe("resolved");
    expect(directResult.streams[0]?.url).toBe("https://cdn.example/hls/master.m3u8");

    // If direct upstream refuses with 403, the proxy candidate still rescues playback.
    const fallbackResult = await cineruvProviderModule.resolve(
      INPUT,
      contextWith((url) => {
        if (url.startsWith("https://api.cineruv.website/api/stream")) {
          return Response.json({ ...apiResponse, primarySources: [apiResponse.primarySources[1]] });
        }
        if (url === "https://cdn.example/hls/master.m3u8") {
          return new Response("blocked", { status: 403 });
        }
        return undefined;
      }),
    );
    expect(fallbackResult.status).toBe("resolved");
    expect(fallbackResult.streams[0]?.url).toBe(wrapped);
  });
});
