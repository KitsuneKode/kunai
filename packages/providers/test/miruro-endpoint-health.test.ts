import { afterEach, describe, expect, test } from "bun:test";

import type { EndpointHealthFailureInfo, ProviderRuntimeContext } from "@kunai/types";

import { clearMiruroCachesForTest, miruroProviderModule } from "../src/miruro/direct";
import { __testing as mirrorsTesting } from "../src/miruro/mirrors";

/**
 * Drives the real Miruro v1 cycle against stubbed `/api/v1/anime...` routes, so
 * what is pinned is the behavior a user sees — whether a known-dead backend is
 * skipped, whether rate-limit evidence is recorded, and whether malformed JSON
 * fails fast as `parse-failed`.
 */

const V1_ID = "h1_0123456789abcdef0123456789abcdef";
const ICARUS_MASTER = "https://drift-72.fernecho.top/hls/stream-1/master.m3u8";
const ANIKOTO_MASTER = "https://fetch1.nexabloom.top/hls/stream-2/master.m3u8";
const VALID_HLS_MEDIA = "#EXTM3U\n#EXT-X-VERSION:3\n#EXTINF:6.0,\nseg0.ts\n";
const VALID_TS_BYTES = (() => {
  const bytes = new Uint8Array(188 * 8);
  for (let i = 0; i < bytes.length; i += 188) bytes[i] = 0x47;
  return bytes;
})();

const XOR_KEY = new TextEncoder().encode("miruro/catalog");

function encodeCatalog(value: unknown): Response {
  const compressed = Bun.gzipSync(new TextEncoder().encode(JSON.stringify(value)));
  const xored = new Uint8Array(compressed.length);
  for (let i = 0; i < compressed.length; i += 1) {
    xored[i] = (compressed[i] ?? 0) ^ (XOR_KEY[i % XOR_KEY.length] ?? 0);
  }
  return new Response(xored, {
    status: 200,
    headers: { "content-type": "application/octet-stream" },
  });
}

type Recorded = { endpoint: string; info: EndpointHealthFailureInfo };

function harness(options: {
  readonly quarantined?: readonly string[];
  readonly icarusStatus?: number | "network-error";
  readonly icarusStreams?: boolean;
  readonly playRaw?: string;
}) {
  const requests: string[] = [];
  const failures: Recorded[] = [];
  const successes: string[] = [];
  const context = {
    providerId: "miruro",
    now: () => "2026-12-24T00:00:00.000Z",
    endpointHealth: {
      shouldTry: (_providerId: string, endpoint: string) =>
        !(options.quarantined ?? []).includes(endpoint),
      recordFailure: (_providerId: string, endpoint: string, info: EndpointHealthFailureInfo) =>
        void failures.push({ endpoint, info }),
      recordSuccess: (_providerId: string, endpoint: string) => void successes.push(endpoint),
    },
    fetch: {
      runtime: "direct-http" as const,
      async fetch(input: string | URL | Request) {
        const url = new URL(String(input));
        requests.push(`${url.host}${url.pathname}`);
        if (url.pathname === "/api/v1/anime") {
          return encodeCatalog({
            data: [
              {
                id: V1_ID,
                external_ids: { anilist: ["154587"], mal: ["52991"] },
                title: { english: "Frieren", romaji: "Sousou no Frieren" },
              },
            ],
          });
        }
        if (url.pathname === `/api/v1/anime/${V1_ID}/episodes`) {
          return encodeCatalog({
            data: [{ episode_number: 1, title: "The Journey's End" }],
          });
        }
        if (url.pathname === `/api/v1/anime/${V1_ID}/episodes/1/play`) {
          if (options.playRaw !== undefined) {
            return new Response(options.playRaw, {
              status: 200,
              headers: { "content-type": "application/json" },
            });
          }
          return encodeCatalog({
            episode_number: 1,
            tracks: [
              {
                track: "ssub",
                providers: [
                  {
                    provider: "icarus",
                    subtitles: [
                      {
                        language: "en",
                        label: "English",
                        file: "https://drift-72.fernecho.top/subs/en.vtt",
                        format: "vtt",
                      },
                    ],
                    servers: [
                      {
                        server: "hd-1",
                        headers: { Referer: "https://ultracloud.cc/" },
                        streams:
                          options.icarusStreams === false
                            ? []
                            : [{ url: ICARUS_MASTER, format: "hls", quality: "1080p" }],
                      },
                    ],
                  },
                  {
                    provider: "anikoto",
                    servers: [
                      {
                        server: "mega-1",
                        headers: { Referer: "https://megaplay.buzz/" },
                        streams: [{ url: ANIKOTO_MASTER, format: "hls", quality: "1080p" }],
                      },
                    ],
                  },
                ],
              },
            ],
          });
        }
        if (url.host === "drift-72.fernecho.top") {
          if (options.icarusStatus === "network-error") throw new TypeError("fetch failed");
          if (options.icarusStatus !== undefined) {
            return new Response("", { status: options.icarusStatus });
          }
          if (url.pathname.endsWith(".m3u8")) {
            return new Response(VALID_HLS_MEDIA, {
              status: 200,
              headers: { "content-type": "application/vnd.apple.mpegurl" },
            });
          }
          return new Response(VALID_TS_BYTES, {
            status: 206,
            headers: { "content-type": "video/mp2t" },
          });
        }
        if (url.host === "fetch1.nexabloom.top") {
          if (url.pathname.endsWith(".m3u8")) {
            return new Response(VALID_HLS_MEDIA, {
              status: 200,
              headers: { "content-type": "application/vnd.apple.mpegurl" },
            });
          }
          return new Response(VALID_TS_BYTES, {
            status: 206,
            headers: { "content-type": "video/mp2t" },
          });
        }
        return new Response("not found", { status: 404 });
      },
    },
  } as unknown as ProviderRuntimeContext;
  return { context, requests, failures, successes };
}

const INPUT = {
  title: { id: "anilist:154587", anilistId: "154587", kind: "anime", title: "Frieren" },
  episode: { season: 1, episode: 1 },
  mediaKind: "anime",
  intent: "play",
  startupPriority: "balanced",
  preferredAudioLanguage: "original",
  allowedRuntimes: ["direct-http"],
} as const;

describe("miruro endpoint health", () => {
  afterEach(() => {
    clearMiruroCachesForTest();
    mirrorsTesting.reset();
  });

  test("a rate-limited backend is recorded against its provider, and the next one plays", async () => {
    const { context, failures } = harness({ icarusStatus: 429 });

    // SAFETY: deliberately partial test stub — the test only exercises the members it defines.
    const result = await miruroProviderModule.resolve(INPUT as never, context);

    expect(result.status).toBe("resolved");
    expect(result.streams[0]?.url).toBe(ANIKOTO_MASTER);
    expect(failures).toEqual([
      {
        endpoint: "icarus",
        info: { class: "server-error", titleId: "anilist:154587", at: "2026-12-24T00:00:00.000Z" },
      },
    ]);
  });

  test("a quarantined backend is not asked at all", async () => {
    const { context, requests } = harness({ quarantined: ["icarus"] });

    // SAFETY: deliberately partial test stub — the test only exercises the members it defines.
    const result = await miruroProviderModule.resolve(INPUT as never, context);

    expect(result.status).toBe("resolved");
    expect(result.streams[0]?.url).toBe(ANIKOTO_MASTER);
    expect(requests.some((request) => request.startsWith("drift-72.fernecho.top"))).toBe(false);
  });

  test("a probe that could not reach the backend is no evidence against it", async () => {
    const { context, failures } = harness({ icarusStatus: "network-error" });

    // SAFETY: deliberately partial test stub — the test only exercises the members it defines.
    await miruroProviderModule.resolve(INPUT as never, context);

    expect(failures.filter((failure) => failure.endpoint === "icarus")).toEqual([]);
  });

  test("an episode a provider simply lacks is no evidence against the provider", async () => {
    const { context, failures } = harness({ icarusStreams: false });

    // SAFETY: deliberately partial test stub — the test only exercises the members it defines.
    const result = await miruroProviderModule.resolve(INPUT as never, context);

    expect(result.status).toBe("resolved");
    expect(result.streams[0]?.url).toBe(ANIKOTO_MASTER);
    expect(failures.filter((failure) => failure.endpoint === "icarus")).toEqual([]);
  });

  test("a provider that plays clears its record", async () => {
    const { context, successes } = harness({ quarantined: ["icarus"] });

    // SAFETY: deliberately partial test stub — the test only exercises the members it defines.
    await miruroProviderModule.resolve(INPUT as never, context);

    expect(successes).toContain("anikoto");
  });

  test("a malformed v1 play payload fails fast as parse-failed", async () => {
    const { context, failures } = harness({ playRaw: "{oops" });

    // SAFETY: deliberately partial test stub — the test only exercises the members it defines.
    const result = await miruroProviderModule.resolve(INPUT as never, context);

    expect(result.status).toBe("exhausted");
    expect(result.failures[0]).toMatchObject({ code: "parse-failed", retryable: false });
    expect(failures.map((failure) => failure.info.class)).toContain("server-error");
  });
});
