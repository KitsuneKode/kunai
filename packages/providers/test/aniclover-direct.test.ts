import { describe, expect, test } from "bun:test";

import type { LooseJsonValue, ProviderResolveInput, ProviderRuntimeContext } from "@kunai/types";

import { anicloverProviderModule, anicloverSubtitleLanguage } from "../src/aniclover/direct";
import fixture from "./fixtures/aniclover/frieren.json";

const INPUT: ProviderResolveInput = {
  title: { id: "anilist:154587", kind: "anime", title: "Frieren", anilistId: "154587" },
  episode: { episode: 1 },
  mediaKind: "anime",
  intent: "play",
  allowedRuntimes: ["direct-http"],
};

const MASTER = `#EXTM3U
#EXT-X-STREAM-INF:PROGRAM-ID=1,BANDWIDTH=1800112,RESOLUTION=1920x1080,FRAME-RATE=25.000,CODECS="avc1.640032,mp4a.40.2"
/api/hls?t=video-playlist-token
`;

const MEDIA = "#EXTM3U\n#EXTINF:6,\n/api/hls?t=segment-token\n#EXT-X-ENDLIST\n";

function transportStream(): Uint8Array {
  const bytes = new Uint8Array(188 * 32);
  for (let packet = 0; packet < 32; packet += 1) bytes[packet * 188] = 0x47;
  return bytes;
}

function makeSite(
  answer: LooseJsonValue,
  options: {
    readonly requireCookie?: boolean;
    readonly deadMedia?: boolean;
    readonly status?: number;
    readonly signal?: AbortSignal;
  } = {},
) {
  const requests: {
    readonly url: string;
    readonly referer: string | null;
    readonly secFetchSite: string | null;
    readonly cookie: string | null;
  }[] = [];
  const context: ProviderRuntimeContext = {
    providerId: "aniclover",
    signal: options.signal,
    now: () => "2026-12-29T00:00:00.000Z",
    fetch: {
      runtime: "direct-http",
      fetch: async (input: string | URL | Request, init?: RequestInit) => {
        const url = input instanceof Request ? input.url : String(input);
        const headers = new Headers(init?.headers);
        requests.push({
          url,
          referer: headers.get("referer"),
          secFetchSite: headers.get("sec-fetch-site"),
          cookie: headers.get("cookie"),
        });
        options.signal?.throwIfAborted();
        if (url.includes("/api/stream?")) {
          return new Response(JSON.stringify(answer), {
            status: options.status ?? 200,
            headers: {
              "content-type": "application/json",
              "set-cookie": "ac_ss=session-token-123; Path=/api; HttpOnly; Secure; SameSite=strict",
            },
          });
        }
        if (options.requireCookie && headers.get("cookie") !== "ac_ss=session-token-123") {
          return new Response("Forbidden", { status: 403 });
        }
        if (options.deadMedia) return new Response("gone", { status: 404 });
        if (url.includes("master-token")) return new Response(MASTER);
        if (url.includes("video-playlist-token")) return new Response(MEDIA);
        return new Response(transportStream(), {
          status: 206,
          headers: { "content-type": "video/mp2t" },
        });
      },
    },
  };
  return { context, requests };
}

describe("Aniclover", () => {
  test("queries by AniList id with browser headers, forwards ac_ss cookie, and resolves 1080p HLS with subtitles and skips", async () => {
    const { context, requests } = makeSite(fixture.ok, { requireCookie: true });
    const result = await anicloverProviderModule.resolve(INPUT, context);

    expect(requests[0]).toMatchObject({
      url: "https://aniclover.cc/api/stream?anilistId=154587&ep=1&track=sub",
      referer: "https://aniclover.cc/",
      secFetchSite: "same-origin",
    });
    expect(result.status).toBe("resolved");
    expect(result.streamReachabilityVerified).toBe(true);
    expect(result.streams[0]).toMatchObject({
      url: "https://aniclover.cc/api/hls?t=sub-master-token",
      protocol: "hls",
      presentation: "sub",
      qualityLabel: "1080p",
      audioLanguages: ["ja"],
      headers: {
        Origin: "https://aniclover.cc",
        Referer: "https://aniclover.cc/",
        "Sec-Fetch-Site": "same-origin",
        Cookie: "ac_ss=session-token-123",
      },
    });
    expect(result.subtitles.map((row) => row.language)).toEqual(["ar", "en", "pt", "es"]);
    expect(result.streams[0]?.metadata).toMatchObject({
      intro: { start: 0, end: 89 },
      outro: { start: 1460, end: 1549 },
    });
  });

  test("requests dub mode and reports the returned track", async () => {
    const { context, requests } = makeSite(fixture.dub, { requireCookie: true });
    const result = await anicloverProviderModule.resolve(
      { ...INPUT, preferredAudioLanguage: "en" },
      context,
    );
    expect(requests[0]?.url).toContain("&track=dub");
    expect(result.status).toBe("resolved");
    expect(result.streams[0]?.presentation).toBe("dub");
    expect(result.streams[0]?.audioLanguages).toEqual(["en"]);
  });

  test("exhausts cleanly when cookie is missing and media returns 403, or when empty or missing AniList id", async () => {
    const empty = await anicloverProviderModule.resolve(INPUT, makeSite(fixture.empty).context);
    expect(empty.status).toBe("exhausted");

    const dead = await anicloverProviderModule.resolve(
      INPUT,
      makeSite(fixture.ok, { deadMedia: true }).context,
    );
    expect(dead.status).toBe("exhausted");
    expect(dead.streams).toEqual([]);

    const { context, requests } = makeSite(fixture.ok);
    const noId = await anicloverProviderModule.resolve(
      { ...INPUT, title: { id: "tmdb:1", kind: "anime", title: "Frieren" } },
      context,
    );
    expect(noId.status).toBe("exhausted");
    expect(requests).toEqual([]);
  });

  test("normalizes regional subtitle labels", () => {
    expect(
      anicloverSubtitleLanguage({
        url: "/api/hls?t=x",
        label: "Portuguese (- Portuguese(Brazil))",
      }),
    ).toBe("pt");
    expect(
      anicloverSubtitleLanguage({
        url: "/api/hls?t=x",
        label: "Spanish (- Spanish(Latin America))",
      }),
    ).toBe("es");
    expect(
      anicloverSubtitleLanguage({
        url: "/api/hls?t=x",
        label: "Unknown",
      }),
    ).toBeUndefined();
  });

  test("drops a cached session cookie that is within 4 hours of expiry before requesting a stream", async () => {
    const sentCookies: (string | null)[] = [];
    const fetchPort = {
      runtime: "direct-http" as const,
      fetch: async (input: string | URL | Request, init?: RequestInit) => {
        const url = input instanceof Request ? input.url : String(input);
        if (url.includes("/api/stream?")) {
          sentCookies.push(new Headers(init?.headers).get("cookie"));
          return new Response(JSON.stringify(fixture.ok), {
            status: 200,
            headers: {
              "content-type": "application/json",
              "set-cookie": "ac_ss=tok-1; Path=/api; Max-Age=3600; HttpOnly; Secure",
            },
          });
        }
        if (url.includes("master-token")) return new Response(MASTER);
        if (url.includes("video-playlist-token")) return new Response(MEDIA);
        return new Response(transportStream(), {
          status: 206,
          headers: { "content-type": "video/mp2t" },
        });
      },
    };
    const ctx: ProviderRuntimeContext = {
      providerId: "aniclover",
      now: () => "2026-12-29T00:00:00.000Z",
      fetch: fetchPort,
    };
    await anicloverProviderModule.resolve(INPUT, ctx);
    await anicloverProviderModule.resolve(INPUT, ctx);
    // Max-Age=3600 is inside the 4-hour headroom, so the second call omits it.
    expect(sentCookies).toEqual([null, null]);
  });
});
