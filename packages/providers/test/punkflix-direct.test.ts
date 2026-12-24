import { describe, expect, test } from "bun:test";

import type { ProviderResolveInput, ProviderRuntimeContext } from "@kunai/types";

import { punkflixProviderModule, qualityFromPunkflixResolution } from "../src/punkflix/direct";
import fixture from "./fixtures/punkflix/movie.json";

const MOVIE_INPUT: ProviderResolveInput = {
  title: { id: "tmdb:438631", kind: "movie", title: "Dune", year: 2021, tmdbId: "438631" },
  episode: { season: 1, episode: 1 },
  mediaKind: "movie",
  intent: "play",
  allowedRuntimes: ["direct-http"],
};

const MASTER = `#EXTM3U
#EXT-X-VERSION:7
#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="audio",NAME="English",LANGUAGE="en",DEFAULT=YES,URI="audio-en.m3u8"
#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="audio",NAME="Hindi",LANGUAGE="hi",DEFAULT=NO,URI="audio-hi.m3u8"
#EXT-X-STREAM-INF:BANDWIDTH=7622471,RESOLUTION=1920x804,AUDIO="audio"
variant.m3u8
`;
const CHILD = "#EXTM3U\n#EXT-X-TARGETDURATION:6\n#EXTINF:6.006,\nseg-1.jpg\n";
// fMP4 `styp` header bytes labeled image/jpeg — mirrors live media.punkflix.net.
const SEGMENT = new Uint8Array(2048);
SEGMENT.set([0x00, 0x00, 0x00, 0x18, 0x73, 0x74, 0x79, 0x70], 0);

function contextWith(
  handler?: (url: string, init?: RequestInit) => Response | undefined,
): ProviderRuntimeContext {
  return {
    providerId: "punkflix",
    now: () => "2026-12-23T00:00:00.000Z",
    fetch: {
      runtime: "direct-http",
      fetch: async (url: string | URL | Request, init?: RequestInit) => {
        const href = url instanceof Request ? url.url : url.toString();
        const override = handler?.(href, init);
        if (override) return override;
        if (href.startsWith("https://punkflix.net/movie/")) {
          return Response.json(fixture);
        }
        if (href.startsWith("https://punkflix.net/tv/")) {
          return Response.json(fixture);
        }
        if (href === "https://media.punkflix.net/s/redacted/index.m3u8") {
          return new Response(MASTER, {
            status: 200,
            headers: { "content-type": "application/vnd.apple.mpegurl" },
          });
        }
        if (href === "https://media.punkflix.net/s/redacted/variant.m3u8") {
          return new Response(CHILD, {
            status: 200,
            headers: { "content-type": "application/vnd.apple.mpegurl" },
          });
        }
        if (href === "https://media.punkflix.net/s/redacted/seg-1.jpg") {
          return new Response(SEGMENT, {
            status: 206,
            headers: { "content-type": "image/jpeg", "content-range": "bytes 0-2047/2048" },
          });
        }
        return new Response("miss", { status: 404 });
      },
    },
  };
}

describe("PunkFlix direct resolver", () => {
  test("maps widescreen resolutions cleanly", () => {
    expect(qualityFromPunkflixResolution("3840x1600", undefined)).toBe("2160p");
    expect(qualityFromPunkflixResolution("1920x804", undefined)).toBe("1080p");
    expect(qualityFromPunkflixResolution("1280x544", undefined)).toBe("720p");
    expect(qualityFromPunkflixResolution(undefined, 1080)).toBe("1080p");
    // The original is 4K, but the playlist is what plays.
    expect(qualityFromPunkflixResolution("3840x2160", 1080)).toBe("1080p");
  });

  test("resolves movie HLS with ISO audio and subtitle codes, passing image-labeled fMP4 segments", async () => {
    const result = await punkflixProviderModule.resolve(MOVIE_INPUT, contextWith());

    expect(result.status).toBe("resolved");
    expect(result.streamReachabilityVerified).toBe(true);
    expect(result.streams).toHaveLength(1);
    expect(result.streams[0]?.qualityLabel).toBe("1080p");
    expect(result.streams[0]?.audioLanguages).toEqual(["en", "hi"]);
    expect(result.subtitles.map((sub) => sub.language)).toEqual(["en", "en"]);
    expect(result.streams[0]?.headers?.Origin).toBe("https://player.vidcine.net");
  });

  test("addresses TV episodes via /tv/{tmdb}/{season}/{episode}.json", async () => {
    const seenUrls: string[] = [];
    const result = await punkflixProviderModule.resolve(
      {
        title: { id: "tmdb:1396", kind: "series", title: "Breaking Bad", tmdbId: "1396" },
        episode: { season: 3, episode: 7 },
        mediaKind: "series",
        intent: "play",
        allowedRuntimes: ["direct-http"],
      },
      contextWith((url) => {
        seenUrls.push(url);
        return undefined;
      }),
    );

    expect(result.status).toBe("resolved");
    expect(seenUrls).toContain("https://punkflix.net/tv/1396/3/7.json");
  });

  test("fails closed on not-found and malformed responses", async () => {
    const notFound = await punkflixProviderModule.resolve(
      MOVIE_INPUT,
      contextWith((url) =>
        url.startsWith("https://punkflix.net/")
          ? new Response("missing", { status: 404 })
          : undefined,
      ),
    );
    expect(notFound.status).toBe("exhausted");
    expect(notFound.failures[0]?.code).toBe("not-found");

    const malformed = await punkflixProviderModule.resolve(
      MOVIE_INPUT,
      contextWith((url) =>
        url.startsWith("https://punkflix.net/")
          ? new Response("<html>bad</html>", { status: 200 })
          : undefined,
      ),
    );
    expect(malformed.status).toBe("exhausted");
    expect(malformed.streams).toEqual([]);
  });
});
