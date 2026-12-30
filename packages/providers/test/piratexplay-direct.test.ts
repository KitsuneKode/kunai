import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import type { ProviderResolveInput, ProviderRuntimeContext } from "@kunai/types";

import { piratexplayProviderModule } from "../src/piratexplay/direct";
import {
  buildPiratexplayCandidateUrls,
  extractRavokVideoHash,
  extractVidmolyEmbedUrl,
  isAllowedVidmolyUrl,
  parsePiratexplaySearchResults,
  parseRavokCaptionTracks,
  parseRavokVideoResponse,
  parseVidmolyMasterUrl,
  pickPiratexplayRow,
  type PiratexplaySearchRow,
} from "../src/piratexplay/site";

const FIXTURES_DIR = join(import.meta.dir, "fixtures/piratexplay");
const SEARCH_FIXTURE = JSON.parse(readFileSync(join(FIXTURES_DIR, "search-success.json"), "utf8"));
const VIDEO_FIXTURE = JSON.parse(
  readFileSync(join(FIXTURES_DIR, "ravok-video-success.json"), "utf8"),
);

const RAVOK_HASH = "0123456789abcdef0123456789abcdef";
const EPISODE_HTML = `<iframe src="https://ravok.buzz/video/${RAVOK_HASH}"></iframe>`;
const PACKED_EMBED_HTML = `<script>eval(function(p,a,c,k,e,d){return p}('0("1",{"2":[{"3":"4","5":"6://7.8/9.a","b":"c","d":"e"}]})',15,15,'VPlayer|${RAVOK_HASH}|tracks|kind|captions|file|https|example-cdn|invalid|sub|jpg|label|English|language|eng'.split('|'),0,{}))</script>`;

const MULTI_AUDIO_MASTER = `#EXTM3U
#EXT-X-VERSION:3
#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="audio",LANGUAGE="jpn",NAME="Japanese",DEFAULT=NO,AUTOSELECT=YES,URI="/hls/ja.m3u8"
#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="audio",LANGUAGE="eng",NAME="English",DEFAULT=NO,AUTOSELECT=YES,URI="/hls/en.m3u8"
#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="audio",LANGUAGE="hin",NAME="Hindi",DEFAULT=NO,AUTOSELECT=YES,URI="/hls/hi.m3u8"
#EXT-X-STREAM-INF:BANDWIDTH=4096000,RESOLUTION=1920x1080,AUDIO="audio"
/hls/1080p.m3u8
`;

const SUB_ONLY_MASTER = `#EXTM3U
#EXT-X-VERSION:3
#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="audio",LANGUAGE="jpn",NAME="Japanese",DEFAULT=YES,AUTOSELECT=YES,URI="/hls/ja.m3u8"
#EXT-X-STREAM-INF:BANDWIDTH=4096000,RESOLUTION=1920x1080,AUDIO="audio"
/hls/1080p.m3u8
`;

const VALID_TS_BYTES = (() => {
  const bytes = new Uint8Array(188 * 8);
  for (let i = 0; i < bytes.length; i += 188) bytes[i] = 0x47;
  return bytes;
})();

const BASE_INPUT: ProviderResolveInput = {
  title: { id: "anilist:20", anilistId: "20", kind: "anime", title: "Naruto" },
  episode: { season: 1, episode: 1 },
  mediaKind: "anime",
  intent: "play",
  startupPriority: "balanced",
  preferredAudioLanguage: "original",
  allowedRuntimes: ["direct-http"],
};

function makeContext(
  handler: (url: string, init?: RequestInit) => Promise<Response>,
): ProviderRuntimeContext {
  return {
    now: () => "2026-12-24T00:00:00.000Z",
    fetch: { runtime: "direct-http", fetch: (input, init) => handler(String(input), init) },
  };
}

describe("piratexplay site helpers", () => {
  test("parses search results and normalizes season slug for season 1", () => {
    const rows = parsePiratexplaySearchResults(SEARCH_FIXTURE);
    expect(rows).toHaveLength(2);
    const [naruto, silentVoice] = rows;
    if (!naruto || !silentVoice) throw new Error("expected two search rows");
    expect(
      buildPiratexplayCandidateUrls({
        baseUrl: "https://piratexplay.cc",
        row: naruto,
        season: 1,
        episode: 1,
      }),
    ).toEqual([
      "https://piratexplay.cc/episode/naruto-season-1-46260-1x1/",
      "https://piratexplay.cc/episode/naruto-season-5-46260-1x1/",
    ]);
    expect(
      buildPiratexplayCandidateUrls({
        baseUrl: "https://piratexplay.cc",
        row: silentVoice,
        season: 1,
        episode: 1,
      }),
    ).toEqual(["https://piratexplay.cc/movies/a-silent-voice-the-movie-2016-378064/"]);
  });

  test("extracts ravok hash, unpacks caption tracks without eval, and validates video JSON", () => {
    expect(extractRavokVideoHash(EPISODE_HTML)).toBe(RAVOK_HASH);
    expect(parseRavokCaptionTracks(PACKED_EMBED_HTML)).toEqual([
      {
        url: "https://example-cdn.invalid/sub.jpg",
        label: "English",
        language: "eng",
        isDefault: undefined,
      },
    ]);
    expect(parseRavokVideoResponse(VIDEO_FIXTURE)).toBe(VIDEO_FIXTURE.videoSource);
    expect(
      parseRavokVideoResponse({ hls: true, videoSource: "http://bad.invalid/m.m3u8" }),
    ).toBeNull();
  });
});

describe("matching a title", () => {
  const row = (type: "series" | "movie", title: string, slug: string): PiratexplaySearchRow => ({
    type,
    title,
    slug,
  });
  const bebopFilm = row("movie", "Cowboy Bebop: The Movie (2001)", "cowboy-bebop-movie-2001-11299");
  const silentVoice = row(
    "movie",
    "A Silent Voice: The Movie (2016)",
    "a-silent-voice-the-movie-2016-378064",
  );
  const onePiece = row("series", "One Piece", "one-piece-season-1-37854");
  const onePieceLive = row("series", "ONE PIECE", "one-piece-season-2-111110");
  const anime = (title: string, extra = {}) =>
    ({ id: "anilist:1", kind: "anime", title, ...extra }) as const;

  test("never plays a film in place of the series it is named after", () => {
    expect(pickPiratexplayRow([bebopFilm], anime("Cowboy Bebop"))).toBeNull();
    expect(pickPiratexplayRow([bebopFilm], anime("Cowboy Bebop", { year: 1998 }))).toBeNull();
  });

  test("takes a film whose year is the one asked for", () => {
    expect(pickPiratexplayRow([silentVoice], anime("A Silent Voice", { year: 2016 }))).toBe(
      silentVoice,
    );
  });

  test("tells two series with one name apart by their TMDB number, or takes neither", () => {
    const rows = [onePieceLive, onePiece];
    expect(pickPiratexplayRow(rows, anime("One Piece"))).toBeNull();
    expect(pickPiratexplayRow(rows, anime("One Piece", { tmdbId: "37854" }))).toBe(onePiece);
  });

  test("a longer name that only contains the title is not a match", () => {
    const shippuden = row("series", "Naruto Shippūden", "naruto-shippuden-season-18-31910");
    expect(pickPiratexplayRow([shippuden], anime("Naruto"))).toBeNull();
  });
});

describe("piratexplayProviderModule", () => {
  test("resolves multi-audio 1080p HLS master with sniffed WEBVTT caption format", async () => {
    const requests: string[] = [];
    let captionRedirect: RequestInit["redirect"];
    const ctx = makeContext(async (url, init) => {
      requests.push(url);
      if (url.endsWith("sub.jpg")) captionRedirect = init?.redirect;
      if (url.includes("/api/search.php/")) {
        return new Response(JSON.stringify(SEARCH_FIXTURE), { status: 200 });
      }
      if (url.includes("/episode/naruto-season-1-46260-1x1/")) {
        return new Response(EPISODE_HTML, { status: 200 });
      }
      if (url.includes(`/video/${RAVOK_HASH}`)) {
        return new Response(PACKED_EMBED_HTML, { status: 200 });
      }
      if (url.includes("do=getVideo")) {
        return new Response(JSON.stringify(VIDEO_FIXTURE), { status: 200 });
      }
      if (url.endsWith("sub.jpg")) {
        return new Response("WEBVTT\n\n00:01.000 --> 00:02.000\nHi", { status: 206 });
      }
      if (url.endsWith("master.m3u8")) {
        return new Response(MULTI_AUDIO_MASTER, {
          status: 200,
          headers: { "content-type": "application/vnd.apple.mpegurl" },
        });
      }
      if (url.endsWith("1080p.m3u8")) {
        return new Response("#EXTM3U\n#EXTINF:6.0,\nseg0.ts\n", {
          status: 200,
          headers: { "content-type": "application/vnd.apple.mpegurl" },
        });
      }
      return new Response(VALID_TS_BYTES, {
        status: 206,
        headers: { "content-type": "video/mp2t" },
      });
    });

    const result = await piratexplayProviderModule.resolve(BASE_INPUT, ctx);
    expect(captionRedirect).toBe("manual");
    expect(requests.filter((url) => url.endsWith("master.m3u8"))).toHaveLength(1);
    expect(requests.some((url) => url.endsWith("seg0.ts"))).toBe(true);
    expect(result.status).toBe("resolved");
    expect(result.streamReachabilityVerified).toBe(true);
    expect(result.streams[0]?.qualityLabel).toBe("1080p");
    expect(result.streams[0]?.audioLanguages).toEqual(["ja", "en", "hi"]);
    expect(result.subtitles[0]).toMatchObject({ language: "en", format: "vtt" });
  });

  test("emits audio:fallback when dub is requested on sub-only master", async () => {
    const ctx = makeContext(async (url) => {
      if (url.includes("/api/search.php/")) {
        return new Response(JSON.stringify(SEARCH_FIXTURE), { status: 200 });
      }
      if (url.includes("/episode/naruto-season-1-46260-1x1/")) {
        return new Response(EPISODE_HTML, { status: 200 });
      }
      if (url.includes("do=getVideo")) {
        return new Response(JSON.stringify(VIDEO_FIXTURE), { status: 200 });
      }
      if (url.endsWith("master.m3u8")) {
        return new Response(SUB_ONLY_MASTER, {
          status: 200,
          headers: { "content-type": "application/vnd.apple.mpegurl" },
        });
      }
      if (url.endsWith("1080p.m3u8")) {
        return new Response("#EXTM3U\n#EXTINF:6.0,\nseg0.ts\n", {
          status: 200,
          headers: { "content-type": "application/vnd.apple.mpegurl" },
        });
      }
      return new Response(VALID_TS_BYTES, {
        status: 206,
        headers: { "content-type": "video/mp2t" },
      });
    });

    const result = await piratexplayProviderModule.resolve(
      { ...BASE_INPUT, preferredAudioLanguage: "en" },
      ctx,
    );
    expect(result.status).toBe("resolved");
    expect(result.streams[0]?.presentation).toBe("sub");
    expect(result.trace.events?.some((e) => e.type === "audio:fallback")).toBe(true);
  });

  test("a denied segment is a block, not a missing title", async () => {
    const ctx = makeContext(async (url) => {
      if (url.includes("/api/search.php/")) return Response.json(SEARCH_FIXTURE);
      if (url.includes("/episode/")) return new Response(EPISODE_HTML);
      if (url.includes("do=getVideo")) return Response.json(VIDEO_FIXTURE);
      if (url.endsWith("master.m3u8")) return new Response("#EXTM3U\n#EXTINF:5,\nseg.ts\n");
      return new Response(null, { status: 403 });
    });
    const result = await piratexplayProviderModule.resolve(BASE_INPUT, ctx);
    expect(result.failures[0]?.code).toBe("blocked");
  });
  test("returns not-found cleanly when search misses", async () => {
    const ctx = makeContext(
      async () => new Response(JSON.stringify({ status: "success", data: [] }), { status: 200 }),
    );
    const result = await piratexplayProviderModule.resolve(BASE_INPUT, ctx);
    expect(result.status).toBe("exhausted");
    expect(result.failures[0]?.code).toBe("not-found");
  });

  test("extracts and validates VidMoly fallback embed and plain HLS master URL", () => {
    const html = `<iframe data-src="https://vidmoly.net/embed-sqpr07b5xva6.html"></iframe>`;
    expect(extractVidmolyEmbedUrl(html)).toBe("https://vidmoly.net/embed-sqpr07b5xva6.html");
    expect(isAllowedVidmolyUrl("https://vidmoly.biz/embed-sqpr07b5xva6.html")).toBe(true);
    expect(isAllowedVidmolyUrl("https://vidmoly.net:8443/embed-abc123def456.html")).toBe(false);
    expect(isAllowedVidmolyUrl("https://evil.invalid/embed-sqpr07b5xva6.html")).toBe(false);
    expect(
      parseVidmolyMasterUrl(
        `player.setup({ sources: [{ file: 'https://cdn.example/master.m3u8?t=1' }] });`,
      ),
    ).toBe("https://cdn.example/master.m3u8?t=1");
    expect(
      parseVidmolyMasterUrl(
        `player.setup({ sources: [{ file: 'http://cdn.example/master.m3u8' }] });`,
      ),
    ).toBeNull();
  });

  test("falls back to VidMoly when episode page has no Ravok embed and checks redirects", async () => {
    const seenHeaders: Array<RequestInit["headers"]> = [];
    const ctx = makeContext(async (url, init) => {
      if (url.includes("/api/search.php/")) return Response.json(SEARCH_FIXTURE);
      if (url.includes("/episode/")) {
        return new Response(
          `<iframe data-src="https://vidmoly.net/embed-abc123def456.html"></iframe>`,
        );
      }
      if (url === "https://vidmoly.net/embed-abc123def456.html") {
        expect(init?.redirect).toBe("manual");
        return new Response(null, {
          status: 301,
          headers: { location: "https://vidmoly.biz/embed-abc123def456.html" },
        });
      }
      if (url === "https://vidmoly.biz/embed-abc123def456.html") {
        return new Response(
          `<script>player.setup({ sources: [{ file: 'https://cdn.example/vidmoly/master.m3u8' }] });</script>`,
        );
      }
      if (url.endsWith("master.m3u8")) {
        seenHeaders.push(init?.headers);
        return new Response(
          `#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=783556,RESOLUTION=1280x720\nindex.m3u8\n`,
          { status: 200, headers: { "content-type": "application/vnd.apple.mpegurl" } },
        );
      }
      if (url.endsWith("index.m3u8")) {
        return new Response("#EXTM3U\n#EXTINF:6.0,\nseg0.ts\n", {
          status: 200,
          headers: { "content-type": "application/vnd.apple.mpegurl" },
        });
      }
      return new Response(VALID_TS_BYTES, {
        status: 206,
        headers: { "content-type": "video/mp2t" },
      });
    });

    const result = await piratexplayProviderModule.resolve(BASE_INPUT, ctx);
    expect(result.status).toBe("resolved");
    expect(result.streamReachabilityVerified).toBe(true);
    expect(result.streams[0]?.serverName).toBe("VidMoly");
    expect(result.streams[0]?.qualityLabel).toBe("720p");
    expect(result.streams[0]?.headers).toMatchObject({
      Origin: "https://vidmoly.biz",
      Referer: "https://vidmoly.biz/",
    });
    expect(seenHeaders.length).toBeGreaterThan(0);
  });

  test.each([
    "https://evil.invalid/embed-abc123def456.html",
    "https://vidmoly.biz/embed-different123.html",
  ])("rejects VidMoly redirects to another host or episode, %s", async (location) => {
    const ctx = makeContext(async (url) => {
      if (url.includes("/api/search.php/")) return Response.json(SEARCH_FIXTURE);
      if (url.includes("/episode/")) {
        return new Response(
          `<iframe data-src="https://vidmoly.net/embed-abc123def456.html"></iframe>`,
        );
      }
      return new Response(null, {
        status: 302,
        headers: { location },
      });
    });

    const result = await piratexplayProviderModule.resolve(BASE_INPUT, ctx);
    expect(result.status).toBe("exhausted");
    expect(result.failures[0]?.code).toBe("blocked");
  });

  test("returns parse-failed cleanly on malformed search JSON", async () => {
    const ctx = makeContext(async () => new Response("not-json{", { status: 200 }));
    const result = await piratexplayProviderModule.resolve(BASE_INPUT, ctx);
    expect(result.status).toBe("exhausted");
    expect(result.failures[0]).toMatchObject({ code: "parse-failed", retryable: false });
  });
});
