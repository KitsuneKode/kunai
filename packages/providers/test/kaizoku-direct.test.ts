import { describe, expect, test } from "bun:test";

import type { ProviderResolveInput, ProviderRuntimeContext } from "@kunai/types";

import { kaizokuProviderModule, kaizokuSubtitleLanguage } from "../src/kaizoku/direct";
import fixture from "./fixtures/kaizoku/frieren.json";

const INPUT: ProviderResolveInput = {
  title: { id: "anilist:154587", kind: "anime", title: "Frieren", anilistId: "154587" },
  episode: { episode: 3 },
  mediaKind: "anime",
  intent: "play",
  allowedRuntimes: ["direct-http"],
};

const MASTER = `#EXTM3U
#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="audio",LANGUAGE="jpn",NAME="Native",DEFAULT=YES,URI="ja.m3u8"
#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="audio",LANGUAGE="eng",NAME="English",DEFAULT=NO,URI="en.m3u8"
#EXT-X-STREAM-INF:BANDWIDTH=5184,RESOLUTION=1916x1036,AUDIO="audio"
video.m3u8
#EXT-X-STREAM-INF:BANDWIDTH=1024,RESOLUTION=854x480,AUDIO="audio"
small.m3u8
`;
const MEDIA = "#EXTM3U\n#EXTINF:6,\nseg.ts\n#EXT-X-ENDLIST\n";

function transportStream(): Uint8Array {
  const bytes = new Uint8Array(188 * 32);
  for (let packet = 0; packet < 32; packet += 1) bytes[packet * 188] = 0x47;
  return bytes;
}

/** The address the site's proxy would carry for a subtitle file. */
function proxied(target: string, extension: string): string {
  const token = Buffer.from(JSON.stringify({ url: target })).toString("base64url");
  return `https://media.example.test/${token}.${extension}`;
}

const SUBTITLE_FILES = new Map([
  ["SIGNS.ass", "https://subs.example.test/show_eng_4.ass"],
  ["FULL.ass", "https://subs.example.test/show/eng_3.ass"],
  ["SPANISH.ass", "https://subs.example.test/show/spa_8.ass"],
  ["NAMELESS.srt", "https://subs.example.test/show/4caf6ff8.srt"],
]);

type Answer = typeof fixture.first | typeof fixture.second | typeof fixture.exhausted;

function withProxiedSubtitles(answer: Answer): string {
  let text = JSON.stringify(answer);
  for (const [name, target] of SUBTITLE_FILES) {
    text = text.replace(
      `https://media.example.test/${name}`,
      proxied(target, name.split(".")[1] ?? ""),
    );
  }
  return text;
}

function site(
  answers: readonly Answer[],
  options: {
    readonly deadHosts?: readonly string[];
    readonly signal?: AbortSignal;
    readonly onRequest?: (count: number) => void;
  } = {},
) {
  const requests: { readonly url: string; readonly body: unknown }[] = [];
  const context: ProviderRuntimeContext = {
    providerId: "kaizoku",
    signal: options.signal,
    now: () => "2026-12-23T00:00:00.000Z",
    fetch: {
      runtime: "direct-http",
      fetch: async (input: string | URL | Request, init?: RequestInit) => {
        const url = input instanceof Request ? input.url : String(input);
        if (url.includes("/resolve")) {
          requests.push({ url, body: JSON.parse(String(init?.body)) });
          options.onRequest?.(requests.length);
          options.signal?.throwIfAborted();
          return new Response(
            withProxiedSubtitles(answers[requests.length - 1] ?? fixture.exhausted),
            { headers: { "content-type": "application/json" } },
          );
        }
        if (options.deadHosts?.some((dead) => url.includes(dead))) {
          return new Response("gone", { status: 404 });
        }
        if (/\/(?:first|second)\.m3u8$/.test(url)) return new Response(MASTER);
        if (url.endsWith(".m3u8")) return new Response(MEDIA);
        return new Response(transportStream(), {
          status: 206,
          headers: { "content-type": "video/mp2t" },
        });
      },
    },
  };
  return { context, requests };
}

describe("Kaizoku", () => {
  test("asks by AniList id and episode, and reports quality, audio and subtitles", async () => {
    const { context, requests } = site([fixture.first]);
    const result = await kaizokuProviderModule.resolve(INPUT, context);

    expect(requests).toEqual([
      {
        url: "https://api.kaizoku.site/api/streams/anime/sources/154587/resolve?sourceResponse=json",
        body: { episode: 3, audio: "sub" },
      },
    ]);
    expect(result.status).toBe("resolved");
    expect(result.streamReachabilityVerified).toBe(true);
    expect(result.streams[0]).toMatchObject({
      url: "https://media.example.test/first.m3u8",
      protocol: "hls",
      presentation: "sub",
      qualityLabel: "1080p",
      audioLanguages: ["ja", "en"],
    });
  });

  test("names subtitle languages from the file, full translation first, and skips unnamed ones", async () => {
    const result = await kaizokuProviderModule.resolve(INPUT, site([fixture.first]).context);
    expect(result.subtitles.map((row) => row.language)).toEqual(["en", "en", "es"]);
    expect(result.subtitles[0]?.url).toBe(
      proxied("https://subs.example.test/show/eng_3.ass", "ass"),
    );
  });

  test("moves to the next server when the first one's stream is dead", async () => {
    const { context, requests } = site([fixture.first, fixture.second], { deadHosts: ["first"] });
    const result = await kaizokuProviderModule.resolve(INPUT, context);

    expect(requests.map((request) => request.body)).toEqual([
      { episode: 3, audio: "sub" },
      { episode: 3, audio: "sub", failed: fixture.first.attempt },
    ]);
    expect(result.status).toBe("resolved");
    expect(result.streams[0]?.url).toBe("https://media.example.test/second.m3u8");
    expect(result.subtitles.map((row) => row.language)).toEqual(["es"]);
  });

  test("never reports a stream when every server is dead", async () => {
    const { context, requests } = site([fixture.first, fixture.second], {
      deadHosts: ["first", "second"],
    });
    const result = await kaizokuProviderModule.resolve(INPUT, context);
    expect(result.status).toBe("exhausted");
    expect(result.streams).toEqual([]);
    expect(requests).toHaveLength(3);
  });

  test("someone who leaves during the second server is not told nothing was found", async () => {
    const leaving = new AbortController();
    const { context } = site([fixture.first, fixture.second], {
      deadHosts: ["first"],
      signal: leaving.signal,
      onRequest: (count) => {
        if (count === 2) leaving.abort();
      },
    });
    const result = await kaizokuProviderModule.resolve(INPUT, context);
    expect(result.failures.map(({ code }) => code)).toEqual(["cancelled"]);
  });

  test("asks for the dub when that is what was wanted", async () => {
    const { context, requests } = site([fixture.first]);
    const result = await kaizokuProviderModule.resolve(
      { ...INPUT, preferredAudioLanguage: "en" },
      context,
    );
    expect(requests[0]?.body).toEqual({ episode: 3, audio: "dub" });
    expect(result.streams[0]?.presentation).toBe("dub");
  });

  test("an episode it does not have, or a title without an AniList id, is not found", async () => {
    const missing = await kaizokuProviderModule.resolve(INPUT, site([fixture.exhausted]).context);
    expect(missing.status).toBe("exhausted");

    const { context, requests } = site([fixture.first]);
    const unknown = await kaizokuProviderModule.resolve(
      { ...INPUT, title: { id: "tmdb:1", kind: "anime", title: "Frieren" } },
      context,
    );
    expect(unknown.status).toBe("exhausted");
    expect(requests).toEqual([]);
  });

  test("falls back to the row's own language when the address says nothing", () => {
    expect(kaizokuSubtitleLanguage({ url: "https://x.test/a.vtt", lang: "Portuguese" })).toBe("pt");
    expect(kaizokuSubtitleLanguage({ url: "https://x.test/a.vtt", lang: "Unknown" })).toBe(
      undefined,
    );
  });

  test("retries POST /resolve once on ECONNRESET but never on HTTP 429", async () => {
    let resolveCalls = 0;
    const resetCtx: ProviderRuntimeContext = {
      providerId: "kaizoku",
      now: () => "2026-12-23T00:00:00.000Z",
      fetch: {
        runtime: "direct-http",
        fetch: async (input: string | URL | Request) => {
          const url = input instanceof Request ? input.url : String(input);
          if (url.includes("/resolve")) {
            resolveCalls += 1;
            if (resolveCalls === 1) throw new Error("read ECONNRESET");
            return new Response(withProxiedSubtitles(fixture.first), {
              headers: { "content-type": "application/json" },
            });
          }
          if (url.endsWith("first.m3u8")) return new Response(MASTER);
          if (url.endsWith(".m3u8")) return new Response(MEDIA);
          return new Response(transportStream(), {
            status: 206,
            headers: { "content-type": "video/mp2t" },
          });
        },
      },
    };
    const ok = await kaizokuProviderModule.resolve(INPUT, resetCtx);
    expect(ok.status).toBe("resolved");
    expect(resolveCalls).toBe(2);

    let rateLimitCalls = 0;
    const limitCtx: ProviderRuntimeContext = {
      providerId: "kaizoku",
      now: () => "2026-12-23T00:00:00.000Z",
      fetch: {
        runtime: "direct-http",
        fetch: async () => {
          rateLimitCalls += 1;
          return new Response("COOLDOWN", { status: 429 });
        },
      },
    };
    const limited = await kaizokuProviderModule.resolve(INPUT, limitCtx);
    expect(limited.status).toBe("exhausted");
    expect(rateLimitCalls).toBe(1);
  });
});
