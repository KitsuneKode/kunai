import { afterEach, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import type { ProviderResolveInput, ProviderRuntimeContext } from "@kunai/types";

import {
  kaizokuProviderModule,
  parseKaizokuResolvePayload,
  resolveKaizokuAnilistId,
  setKaizokuRetrySleepForTest,
} from "../src/kaizoku/direct";

const FIXTURES_DIR = join(import.meta.dir, "fixtures/kaizoku");
const SUCCESS_FIXTURE = JSON.parse(
  readFileSync(join(FIXTURES_DIR, "resolve-success.json"), "utf8"),
);
const NOT_FOUND_FIXTURE = JSON.parse(
  readFileSync(join(FIXTURES_DIR, "resolve-not-found.json"), "utf8"),
);

const MULTI_AUDIO_MASTER = `#EXTM3U
#EXT-X-VERSION:3
#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="audio",NAME="Japanese",LANGUAGE="jpn",DEFAULT=YES,URI="ja.m3u8"
#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="audio",NAME="English",LANGUAGE="eng",DEFAULT=NO,URI="en.m3u8"
#EXT-X-STREAM-INF:BANDWIDTH=4000000,RESOLUTION=1920x1080,AUDIO="audio"
1080p.m3u8
`;

const SUB_ONLY_MASTER = `#EXTM3U
#EXT-X-VERSION:3
#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="audio",NAME="Japanese",LANGUAGE="jpn",DEFAULT=YES,URI="ja.m3u8"
#EXT-X-STREAM-INF:BANDWIDTH=4000000,RESOLUTION=1920x1080,AUDIO="audio"
1080p.m3u8
`;

const VALID_TS_BYTES = (() => {
  const bytes = new Uint8Array(188 * 8);
  for (let i = 0; i < bytes.length; i += 188) bytes[i] = 0x47;
  return bytes;
})();

const BASE_INPUT: ProviderResolveInput = {
  title: { id: "anilist:154587", anilistId: "154587", kind: "anime", title: "Frieren" },
  episode: { season: 1, episode: 1 },
  mediaKind: "anime",
  intent: "play",
  startupPriority: "balanced",
  preferredAudioLanguage: "original",
  allowedRuntimes: ["direct-http"],
};

function makeContext(handler: (url: string, init?: RequestInit) => Promise<Response>) {
  return {
    providerId: "kaizoku",
    now: () => "2026-12-24T00:00:00.000Z",
    fetch: {
      runtime: "direct-http" as const,
      fetch: (input: string | URL | Request, init?: RequestInit) => handler(String(input), init),
    },
  } as unknown as ProviderRuntimeContext;
}

describe("kaizoku helpers", () => {
  test("extracts strict positive AniList IDs only", () => {
    expect(resolveKaizokuAnilistId({ id: "anilist:21", kind: "anime", title: "One Piece" })).toBe(
      "21",
    );
    expect(
      resolveKaizokuAnilistId({
        id: "tmdb:123",
        anilistId: "154587",
        kind: "anime",
        title: "Frieren",
      }),
    ).toBe("154587");
    expect(resolveKaizokuAnilistId({ id: "tmdb:123", kind: "anime", title: "X" })).toBeNull();
  });

  test("parses fixture, drops non-HTTPS URLs, and normalizes subtitles", () => {
    const parsed = parseKaizokuResolvePayload(SUCCESS_FIXTURE);
    expect(parsed).not.toBeNull();
    expect(parsed?.sources).toHaveLength(1);
    expect(parsed?.sources[0]?.url).toBe("https://example-kaizoku.invalid/hls/ep1/master.m3u8");
    expect(parsed?.subtitles.map((s) => s.language)).toEqual(["en", "es", undefined]);
    expect(parsed?.intro).toEqual({ start: 3, end: 93 });
    expect(parsed?.outro).toEqual({ start: 1379, end: 1470 });
    expect(parseKaizokuResolvePayload({ success: true, data: {} })).toBeNull();
  });
});

describe("kaizokuProviderModule", () => {
  afterEach(() => {
    setKaizokuRetrySleepForTest(null);
  });

  test("resolves sub 1080p multi-audio HLS master with verified probe and soft subtitles", async () => {
    const ctx = makeContext(async (url) => {
      if (url.includes("/api/streams/anime/sources/154587/resolve")) {
        return new Response(JSON.stringify(SUCCESS_FIXTURE), { status: 200 });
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

    const result = await kaizokuProviderModule.resolve(BASE_INPUT, ctx);
    expect(result.status).toBe("resolved");
    expect(result.streamReachabilityVerified).toBe(true);
    expect(result.streams[0]?.qualityLabel).toBe("1080p");
    expect(result.streams[0]?.presentation).toBe("sub");
    expect(result.streams[0]?.metadata).toMatchObject({
      alias: "re",
      intro: { start: 3, end: 93 },
      outro: { start: 1379, end: 1470 },
    });
    expect(result.subtitles.map((s) => s.language)).toEqual(["en", "es", undefined]);
    expect(result.subtitles.map((s) => s.format)).toEqual(["vtt", "srt", "vtt"]);
  });

  test("emits audio:fallback when dub is requested but master lacks English audio", async () => {
    const ctx = makeContext(async (url) => {
      if (url.includes("/api/streams/anime/sources/154587/resolve")) {
        return new Response(JSON.stringify(SUCCESS_FIXTURE), { status: 200 });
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

    const result = await kaizokuProviderModule.resolve(
      { ...BASE_INPUT, preferredAudioLanguage: "en" },
      ctx,
    );
    expect(result.status).toBe("resolved");
    expect(result.streams[0]?.presentation).toBe("sub");
    expect(result.trace.events?.some((e) => e.type === "audio:fallback")).toBe(true);
  });

  test("retries transient connection resets before succeeding", async () => {
    setKaizokuRetrySleepForTest(async () => {});
    let attempts = 0;
    const ctx = makeContext(async (url) => {
      if (url.includes("/api/streams/anime/sources/154587/resolve")) {
        attempts += 1;
        if (attempts < 2) throw new TypeError("Connection reset by peer");
        return new Response(JSON.stringify(SUCCESS_FIXTURE), { status: 200 });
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

    const result = await kaizokuProviderModule.resolve(BASE_INPUT, ctx);
    expect(attempts).toBe(2);
    expect(result.status).toBe("resolved");
  });

  test("returns not-found cleanly on missing title", async () => {
    const ctx = makeContext(
      async () => new Response(JSON.stringify(NOT_FOUND_FIXTURE), { status: 200 }),
    );
    const result = await kaizokuProviderModule.resolve(BASE_INPUT, ctx);
    expect(result.status).toBe("exhausted");
    expect(result.failures[0]?.code).toBe("not-found");
  });

  test("returns parse-failed cleanly on malformed JSON", async () => {
    const ctx = makeContext(async () => new Response("not-json{", { status: 200 }));
    const result = await kaizokuProviderModule.resolve(BASE_INPUT, ctx);
    expect(result.status).toBe("exhausted");
    expect(result.failures[0]).toMatchObject({ code: "parse-failed", retryable: false });
  });

  test("rejects non-anime media kind", async () => {
    const ctx = makeContext(async () => new Response("", { status: 500 }));
    const result = await kaizokuProviderModule.resolve({ ...BASE_INPUT, mediaKind: "movie" }, ctx);
    expect(result.status).toBe("exhausted");
    expect(result.failures[0]?.code).toBe("unsupported-title");
  });
});
