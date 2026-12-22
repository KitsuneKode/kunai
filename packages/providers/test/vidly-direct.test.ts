import { describe, expect, test } from "bun:test";

import type { ProviderResolveInput, ProviderRuntimeContext } from "@kunai/types";

import {
  decodeVidlyPayload,
  extractVidlyToken,
  VIDLY_DECRYPT_KEY,
  vidlyProviderModule,
} from "../src/vidly/direct";

const INPUT: ProviderResolveInput = {
  title: { id: "tmdb:550", kind: "movie", title: "Fight Club", tmdbId: "550" },
  episode: { season: 1, episode: 1 },
  mediaKind: "movie",
  intent: "play",
  allowedRuntimes: ["direct-http"],
};

const PLAYLIST = "#EXTM3U\n#EXT-X-TARGETDURATION:6\n#EXTINF:6.0,\nseg-1.ts\n";
const SEGMENT = new Uint8Array(2048);

function encodeVidlyPayload(payload: object, key = VIDLY_DECRYPT_KEY): string {
  const nonce = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
  const data = new TextEncoder().encode(JSON.stringify(payload));
  const state: number[] = [];
  for (let n = 0; n < 4; n += 1) {
    let s = (0x811c9dc5 ^ Math.imul(0x9e3779b9, n)) >>> 0;
    for (let i = 0; i < key.length; i += 1) {
      s = Math.imul(s ^ key.charCodeAt(i), 0x1000193) >>> 0;
    }
    for (let i = 0; i < nonce.length; i += 1) {
      s = Math.imul(s ^ (nonce[i] ?? 0), 0x1000193) >>> 0;
    }
    state.push(s);
  }
  let a = state[0] ?? 0;
  let b = state[1] ?? 0;
  let c = state[2] ?? 0;
  let d = state[3] ?? 0;
  let word = 0;
  for (let i = 0; i < data.length; i += 1) {
    if ((i & 3) === 0) {
      a >>>= 0;
      b >>>= 0;
      c >>>= 0;
      d >>>= 0;
      const t = (a + b) | 0;
      a = b ^ (b >>> 9);
      b = (c + (c << 3)) | 0;
      c = (c << 21) | (c >>> 11);
      d = (d + 1) | 0;
      const e = (t + d) | 0;
      c = (c + e) | 0;
      word = e >>> 0;
    }
    data[i] = (data[i] ?? 0) ^ ((word >>> ((i & 3) * 8)) & 255);
  }
  const combined = new Uint8Array(nonce.length + data.length);
  combined.set(nonce, 0);
  combined.set(data, nonce.length);
  let bin = "";
  for (const byte of combined) bin += String.fromCharCode(byte);
  return `v1.${btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "")}`;
}

const SSR_HTML = `<script>self.__next_f.push([1,"{\\"token\\":\\"abc123def456.signature_token\\"}"])</script>`;

function contextWith(requests: string[] = [], segStatus = 206): ProviderRuntimeContext {
  return {
    providerId: "vidly",
    now: () => "2026-12-22T00:00:00.000Z",
    fetch: {
      runtime: "direct-http",
      fetch: async (url: string | URL | Request) => {
        const href = url instanceof Request ? url.url : url.toString();
        requests.push(href);
        if (href === "https://vidly.pro/movie/550" || href === "https://vidly.pro/tv/1396/1/2") {
          return new Response(SSR_HTML, { status: 200, headers: { "content-type": "text/html" } });
        }
        if (href.startsWith("https://vidly.pro/api/sources")) {
          const provider = new URL(href).searchParams.get("provider");
          if (provider === "flux") {
            return new Response(
              encodeVidlyPayload({
                streams: [
                  {
                    url: "https://flux.example/movies/550/master.m3u8",
                    type: "hls",
                    quality: "720p",
                    language: "French, English",
                  },
                ],
              }),
              { status: 200 },
            );
          }
          if (provider === "citadel") {
            return new Response(
              encodeVidlyPayload({
                streams: [
                  {
                    url: "https://citadel.example/m/abc",
                    type: "hls",
                    quality: "1080p",
                    language: "English",
                    subtitles: [
                      { url: "https://subs.example/en.vtt", lang: "en", label: "English" },
                    ],
                  },
                ],
              }),
              { status: 200 },
            );
          }
          return new Response(encodeVidlyPayload({ streams: [] }), { status: 200 });
        }
        if (href.includes("/master.m3u8") || href.includes("/m/abc")) {
          return new Response(PLAYLIST, {
            status: 200,
            headers: { "content-type": "application/vnd.apple.mpegurl" },
          });
        }
        if (href.endsWith("/seg-1.ts")) {
          return new Response(segStatus === 206 ? SEGMENT : "no", {
            status: segStatus,
            headers:
              segStatus === 206
                ? { "content-type": "video/mp2t", "content-range": "bytes 0-2047/2048" }
                : undefined,
          });
        }
        return new Response("miss", { status: 404 });
      },
    },
  };
}

describe("Vidly direct resolver", () => {
  test("extracts SSR token and round-trips v1 payload cipher", () => {
    expect(extractVidlyToken(SSR_HTML)).toBe("abc123def456.signature_token");
    const sample = { streams: [{ url: "https://stream.example/a.m3u8", quality: "1080p" }] };
    expect(decodeVidlyPayload(encodeVidlyPayload(sample))).toEqual(sample);
  });

  test("queries only independent servers, never orbit or prism duplicates", async () => {
    const requests: string[] = [];
    const result = await vidlyProviderModule.resolve(INPUT, contextWith(requests));

    expect(result.status).toBe("resolved");
    expect(result.streamReachabilityVerified).toBe(true);
    const providers = requests
      .filter((u) => u.startsWith("https://vidly.pro/api/sources"))
      .map((u) => new URL(u).searchParams.get("provider"));
    expect(providers).not.toContain("orbit");
    expect(providers).not.toContain("prism");
    expect(result.streams.map((s) => s.serverName)).toEqual(["Citadel", "Flux"]);
    expect(result.streams.find((s) => s.serverName === "Flux")?.audioLanguages).toEqual([
      "fr",
      "en",
    ]);
    expect(result.subtitles).toHaveLength(1);
    expect(result.subtitles[0]?.language).toBe("en");
  });

  test("fails closed when segments refuse", async () => {
    const result = await vidlyProviderModule.resolve(INPUT, contextWith([], 403));
    expect(result.status).not.toBe("resolved");
    expect(result.streams).toEqual([]);
  });
});
