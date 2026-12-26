import { describe, expect, test } from "bun:test";

import type { ProviderResolveInput, ProviderRuntimeContext } from "@kunai/types";

import { koianimeProviderModule, koianimeSubtitleLanguage } from "../src/koianime/direct";
import fixture from "./fixtures/koianime/frieren.json";

const INPUT: ProviderResolveInput = {
  title: { id: "anilist:154587", kind: "anime", title: "Frieren", anilistId: "154587" },
  episode: { episode: 3 },
  mediaKind: "anime",
  intent: "play",
  allowedRuntimes: ["direct-http"],
};

const MASTER = `#EXTM3U
#EXT-X-VERSION:3
#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="audio",LANGUAGE="jpn",NAME="Native",DEFAULT=YES,AUTOSELECT=YES,URI="/api/koi/proxy/m3u8?url=https%3A%2F%2Fmedia.example.test%2Fja.m3u8"
#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="audio",LANGUAGE="eng",NAME="English",DEFAULT=NO,AUTOSELECT=YES,URI="/api/koi/proxy/m3u8?url=https%3A%2F%2Fmedia.example.test%2Feng.m3u8"
#EXT-X-STREAM-INF:BANDWIDTH=5184,RESOLUTION=1920x1080,AUDIO="audio",CODECS="avc1.64001f,mp4a.40.2"
/api/koi/proxy/m3u8?url=https%3A%2F%2Fmedia.example.test%2Fvideo.m3u8
`;

const MEDIA = "#EXTM3U\n#EXTINF:6,\nhttps://media.example.test/seg.ts\n#EXT-X-ENDLIST\n";

function transportStream(): Uint8Array {
  const bytes = new Uint8Array(188 * 32);
  for (let packet = 0; packet < 32; packet += 1) bytes[packet * 188] = 0x47;
  return bytes;
}

function makeSite(
  answer: unknown,
  options: {
    readonly deadMedia?: boolean;
    readonly status?: number;
    readonly signal?: AbortSignal;
  } = {},
) {
  const requests: { readonly url: string; readonly referer: string | null }[] = [];
  const context: ProviderRuntimeContext = {
    providerId: "koianime",
    signal: options.signal,
    now: () => "2026-12-26T00:00:00.000Z",
    fetch: {
      runtime: "direct-http",
      fetch: async (input: string | URL | Request, init?: RequestInit) => {
        const url = input instanceof Request ? input.url : String(input);
        const headers = new Headers(init?.headers);
        requests.push({ url, referer: headers.get("referer") });
        options.signal?.throwIfAborted();
        if (url.includes("/api/koi/sources")) {
          return new Response(JSON.stringify(answer), {
            status: options.status ?? 200,
            headers: { "content-type": "application/json" },
          });
        }
        if (options.deadMedia) return new Response("gone", { status: 404 });
        if (url.includes("master.m3u8")) return new Response(MASTER);
        if (url.includes(".m3u8")) return new Response(MEDIA);
        return new Response(transportStream(), {
          status: 206,
          headers: { "content-type": "video/mp2t" },
        });
      },
    },
  };
  return { context, requests };
}

describe("KOIanime", () => {
  test("queries hd1 by AniList id, resolves the relative proxy URL, and reports 1080p dual audio", async () => {
    const { context, requests } = makeSite(fixture.ok);
    const result = await koianimeProviderModule.resolve(INPUT, context);

    expect(requests[0]).toEqual({
      url: "https://koianime.lol/api/koi/sources?provider=hd1&id=154587&ep=3&type=sub",
      referer: "https://koianime.lol/",
    });
    expect(result.status).toBe("resolved");
    expect(result.streamReachabilityVerified).toBe(true);
    expect(result.streams[0]).toMatchObject({
      url: "https://koianime.lol/api/koi/proxy/m3u8?url=https%3A%2F%2Fmedia.example.test%2Fshow%2Fmaster.m3u8",
      protocol: "hls",
      presentation: "sub",
      qualityLabel: "1080p",
      audioLanguages: ["ja", "en"],
    });
    expect(result.streams[0]?.headers?.Referer).toBe("https://koianime.lol/");
  });

  test("orders full subtitles ahead of dubtitles and signs/songs", async () => {
    const result = await koianimeProviderModule.resolve(INPUT, makeSite(fixture.ok).context);
    expect(result.subtitles.map((row) => row.url)).toEqual([
      "https://subs.example.test/show/show_eng_3.ass",
      "https://subs.example.test/show/show_spa_8.ass",
      "https://subs.example.test/show/show.srt",
      "https://subs.example.test/show/show_eng_4.ass",
    ]);
    expect(result.subtitles.map((row) => row.language)).toEqual(["en", "es", "en", "en"]);
    expect(result.subtitles.map((row) => row.format)).toEqual(["ass", "ass", "srt", "ass"]);
  });

  test("requests dub mode when English audio is preferred", async () => {
    const { context, requests } = makeSite(fixture.ok);
    const result = await koianimeProviderModule.resolve(
      { ...INPUT, preferredAudioLanguage: "en" },
      context,
    );
    expect(requests[0]?.url).toContain("&type=dub");
    expect(result.streams[0]?.presentation).toBe("dub");
  });

  test("exhausts cleanly on empty sources, dead media, or missing AniList id", async () => {
    const empty = await koianimeProviderModule.resolve(INPUT, makeSite(fixture.empty).context);
    expect(empty.status).toBe("exhausted");

    const dead = await koianimeProviderModule.resolve(
      INPUT,
      makeSite(fixture.ok, { deadMedia: true }).context,
    );
    expect(dead.status).toBe("exhausted");
    expect(dead.streams).toEqual([]);

    const { context, requests } = makeSite(fixture.ok);
    const noId = await koianimeProviderModule.resolve(
      { ...INPUT, title: { id: "tmdb:1", kind: "anime", title: "Frieren" } },
      context,
    );
    expect(noId.status).toBe("exhausted");
    expect(requests).toEqual([]);
  });

  test("reports cancellation instead of missing title when aborted", async () => {
    const controller = new AbortController();
    controller.abort();
    const result = await koianimeProviderModule.resolve(
      INPUT,
      makeSite(fixture.ok, { signal: controller.signal }).context,
    );
    expect(result.failures.map(({ code }) => code)).toEqual(["cancelled"]);
  });

  test("normalizes parenthetical labels and falls back to file suffix", () => {
    expect(
      koianimeSubtitleLanguage({
        url: "https://subs.example.test/show/x.ass",
        lang: "English (Full Subtitles [9volt])",
      }),
    ).toBe("en");
    expect(
      koianimeSubtitleLanguage({
        url: "https://subs.example.test/show/abc_por_2.ass",
        lang: "Unknown",
      }),
    ).toBe("pt");
    expect(
      koianimeSubtitleLanguage({
        url: "https://subs.example.test/show/mystery.vtt",
        lang: "Unknown",
      }),
    ).toBeUndefined();
  });
});
