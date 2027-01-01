import { describe, expect, test } from "bun:test";

import type { ProviderResolveInput, ProviderRuntimeContext } from "@kunai/types";

import { bikiniflixProviderModule, resolveBikiniflixAssetUrl } from "../src/bikiniflix/direct";
import fixture from "./fixtures/bikiniflix/source1-movie.json";

const MOVIE_INPUT: ProviderResolveInput = {
  title: {
    id: "tmdb:550",
    kind: "movie",
    title: "Fight Club",
    year: 1999,
    tmdbId: "550",
    externalIds: { imdbId: "tt0137523" },
  },
  episode: { season: 1, episode: 1 },
  mediaKind: "movie",
  intent: "play",
  allowedRuntimes: ["direct-http"],
};

const MASTER = `#EXTM3U
#EXT-X-VERSION:7
#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="audio",NAME="GERMAN",LANGUAGE="de",DEFAULT=YES,URI="/asset/bikini1/audio-de"
#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="audio",NAME="RUSSIAN",LANGUAGE="ru",DEFAULT=NO,URI="/asset/bikini1/audio-ru"
#EXT-X-STREAM-INF:BANDWIDTH=8128000,RESOLUTION=1920x1080,AUDIO="audio"
/asset/bikini1/variant-1080
#EXT-X-STREAM-INF:BANDWIDTH=23328000,RESOLUTION=3840x2160,VIDEO-RANGE=PQ,AUDIO="audio"
/asset/bikini1/variant-2160
`;
const CHILD = "#EXTM3U\n#EXT-X-TARGETDURATION:4\n#EXTINF:4.0,\n/asset/bikini1/seg-1\n";
const SEGMENT = new Uint8Array(2048);

function contextWith(
  handler?: (url: string, init?: RequestInit) => Response | undefined,
): ProviderRuntimeContext {
  return {
    providerId: "bikiniflix",
    now: () => "2026-12-23T00:00:00.000Z",
    fetch: {
      runtime: "direct-http",
      fetch: async (url: string | URL | Request, init?: RequestInit) => {
        const href = url instanceof Request ? url.url : url.toString();
        const override = handler?.(href, init);
        if (override) return override;
        if (href.startsWith("https://media.bikiniflix.xyz/source1/")) {
          return Response.json(fixture);
        }
        if (href === "https://media.bikiniflix.xyz/asset/bikini1/redacted-master-token") {
          return new Response(MASTER, {
            status: 200,
            headers: { "content-type": "application/vnd.apple.mpegurl" },
          });
        }
        if (href.endsWith("/variant-1080") || href.endsWith("/variant-2160")) {
          return new Response(CHILD, {
            status: 200,
            headers: { "content-type": "application/vnd.apple.mpegurl" },
          });
        }
        if (href.endsWith("/seg-1")) {
          return new Response(SEGMENT, {
            status: 206,
            headers: {
              "content-type": "application/octet-stream",
              "content-range": "bytes 0-2047/2048",
            },
          });
        }
        return new Response("miss", { status: 404 });
      },
    },
  };
}

describe("BikiniFlix direct resolver", () => {
  test("validates bikini1 asset paths only", () => {
    expect(resolveBikiniflixAssetUrl("/asset/bikini1/abc_123")).toBe(
      "https://media.bikiniflix.xyz/asset/bikini1/abc_123",
    );
    expect(resolveBikiniflixAssetUrl("/asset/bikini4/abc_123")).toBeUndefined();
    expect(resolveBikiniflixAssetUrl("https://evil.example/a.m3u8")).toBeUndefined();
  });

  test("resolves unencoded 4K multi-audio HLS with ISO VTT subtitles and drops und", async () => {
    const seenUrls: string[] = [];
    const result = await bikiniflixProviderModule.resolve(
      MOVIE_INPUT,
      contextWith((url) => {
        seenUrls.push(url);
        return undefined;
      }),
    );

    expect(result.status).toBe("resolved");
    expect(result.streamReachabilityVerified).toBe(true);
    expect(result.streams).toHaveLength(1);
    expect(result.streams[0]?.qualityLabel).toBe("2160p");
    expect(result.streams[0]?.audioLanguages).toEqual(["de", "ru"]);
    expect(result.streams[0]?.headers?.Origin).toBe("https://bikiniflix.xyz");
    expect(result.streams[0]?.headers?.Referer).toBe("https://bikiniflix.xyz/");
    expect(result.subtitles.map((sub) => sub.language)).toEqual(["en", "fr"]);
    const sourceUrl = new URL(seenUrls.find((url) => url.includes("/source1/movie/")) ?? "");
    expect(sourceUrl.searchParams.get("title")).toBe("Fight Club");
    expect(sourceUrl.searchParams.get("year")).toBe("1999");
    expect(sourceUrl.searchParams.get("imdb")).toBe("tt0137523");
  });

  test("addresses TV episodes with season and episode path segments", async () => {
    const seenUrls: string[] = [];
    const result = await bikiniflixProviderModule.resolve(
      {
        title: { id: "tmdb:1396", kind: "series", title: "Breaking Bad", tmdbId: "1396" },
        episode: { season: 2, episode: 4 },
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
    expect(
      seenUrls.some((url) =>
        url.startsWith("https://media.bikiniflix.xyz/source1/tv/1396/2/4?title=Breaking+Bad"),
      ),
    ).toBe(true);
  });

  test("rejects encoded, missing, and malformed responses cleanly", async () => {
    const encodedResult = await bikiniflixProviderModule.resolve(
      MOVIE_INPUT,
      contextWith((url) =>
        url.includes("/source1/")
          ? Response.json({ encoded: "png-xor-a5", url: "/asset/bikini4/abc" })
          : undefined,
      ),
    );
    expect(encodedResult.status).toBe("exhausted");
    expect(encodedResult.streams).toEqual([]);

    const notFoundResult = await bikiniflixProviderModule.resolve(
      MOVIE_INPUT,
      contextWith((url) =>
        url.includes("/source1/") ? new Response("missing", { status: 404 }) : undefined,
      ),
    );
    expect(notFoundResult.status).toBe("exhausted");
    expect(notFoundResult.failures[0]?.code).toBe("not-found");

    const malformedResult = await bikiniflixProviderModule.resolve(
      MOVIE_INPUT,
      contextWith((url) =>
        url.includes("/source1/")
          ? new Response("{not-json", {
              status: 200,
              headers: { "content-type": "application/json" },
            })
          : undefined,
      ),
    );
    expect(malformedResult.status).toBe("exhausted");
    expect(malformedResult.streams).toEqual([]);
  });
});
