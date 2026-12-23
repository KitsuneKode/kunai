import { afterEach, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import type { ProviderRuntimeContext } from "@kunai/types";

import { clearMiruroCachesForTest, miruroProviderModule } from "../src/miruro/direct";
import { __testing as mirrorsTesting } from "../src/miruro/mirrors";
import {
  buildMiruroV1Candidates,
  decodeMiruroCatalogBytes,
  miruroV1AvailableAudioModes,
  normalizeMiruroV1SubtitleLanguage,
  parseMiruroV1EpisodesResponse,
  parseMiruroV1SearchResponse,
  splitCurlHttpOutput,
} from "../src/miruro/v1-api";

const FIXTURES_DIR = join(import.meta.dir, "fixtures/miruro");
const XOR_KEY = new TextEncoder().encode("miruro/catalog");
const SEARCH_FIXTURE = JSON.parse(
  readFileSync(join(FIXTURES_DIR, "v1-search-success.json"), "utf8"),
);
const EPISODES_FIXTURE = JSON.parse(
  readFileSync(join(FIXTURES_DIR, "v1-episodes-success.json"), "utf8"),
);
const PLAY_FIXTURE = JSON.parse(readFileSync(join(FIXTURES_DIR, "v1-play-success.json"), "utf8"));

const VALID_HLS_MEDIA = "#EXTM3U\n#EXT-X-VERSION:3\n#EXTINF:6.0,\nseg0.ts\n";
const VALID_TS_BYTES = (() => {
  const bytes = new Uint8Array(188 * 8);
  for (let i = 0; i < bytes.length; i += 188) bytes[i] = 0x47;
  return bytes;
})();

function encodeCatalog(value: unknown): Uint8Array {
  const compressed = Bun.gzipSync(new TextEncoder().encode(JSON.stringify(value)));
  const out = new Uint8Array(compressed.length);
  for (let i = 0; i < compressed.length; i += 1) {
    out[i] = (compressed[i] ?? 0) ^ (XOR_KEY[i % XOR_KEY.length] ?? 0);
  }
  return out;
}

describe("miruro v1 API helpers", () => {
  afterEach(() => {
    clearMiruroCachesForTest();
    mirrorsTesting.reset();
  });

  test("decodes XOR + gzip application/octet-stream catalog payloads", () => {
    const encoded = encodeCatalog(SEARCH_FIXTURE);
    const decoded = JSON.parse(decodeMiruroCatalogBytes(encoded));
    const rows = parseMiruroV1SearchResponse(decoded);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.external_ids?.anilist).toEqual(["154587"]);
  });

  test("splits raw curl -i output across redirects without mangling binary body", () => {
    const body = encodeCatalog(EPISODES_FIXTURE);
    const headers = new TextEncoder().encode(
      "HTTP/2 302 \r\nlocation: https://www.miruro.cx/\r\n\r\n" +
        "HTTP/2 200 \r\ncontent-type: application/octet-stream\r\n\r\n",
    );
    const combined = new Uint8Array(headers.length + body.length);
    combined.set(headers, 0);
    combined.set(body, headers.length);

    const parsed = splitCurlHttpOutput(combined);
    expect(parsed?.status).toBe(200);
    expect(parsed?.contentType).toBe("application/octet-stream");
    if (!parsed) throw new Error("expected parsed curl output");
    const rows = parseMiruroV1EpisodesResponse(JSON.parse(decodeMiruroCatalogBytes(parsed.body)));
    expect(rows.map((r) => r.episode_number)).toEqual([1, 2]);
  });

  test("normalizes truncated icarus subtitle codes using label first", () => {
    expect(normalizeMiruroV1SubtitleLanguage("in", "Indonesian")).toBe("id");
    expect(normalizeMiruroV1SubtitleLanguage("fi", "Filipino (CC)")).toBe("tl");
    expect(normalizeMiruroV1SubtitleLanguage("ma", "Malay")).toBe("ms");
    expect(normalizeMiruroV1SubtitleLanguage("po", "Portuguese (Brazil)")).toBe("pt");
    expect(normalizeMiruroV1SubtitleLanguage("ge", "German")).toBe("de");
    expect(normalizeMiruroV1SubtitleLanguage("ch", "Chinese")).toBe("zh");
    expect(normalizeMiruroV1SubtitleLanguage("in", undefined)).toBe("id");
    expect(normalizeMiruroV1SubtitleLanguage("fi", undefined)).toBe("tl");
    expect(normalizeMiruroV1SubtitleLanguage("fi", "Finnish")).toBe("fi");
  });

  test("ranks icarus ahead of anikoto and drops embed/http streams", () => {
    const subCandidates = buildMiruroV1Candidates(PLAY_FIXTURE, "sub", "https://www.miruro.bz");
    expect(subCandidates.map((c) => `${c.provider}:${c.track}`)).toEqual([
      "icarus:ssub",
      "anikoto:ssub",
      "icarus:dub",
    ]);
    expect(subCandidates[0]?.streamUrl).toBe("https://example-icarus.invalid/hls/ep1/master.m3u8");
    expect(subCandidates[0]?.resolutionHeight).toBe(1080);

    const dubCandidates = buildMiruroV1Candidates(PLAY_FIXTURE, "dub", "https://www.miruro.bz");
    expect(dubCandidates[0]?.provider).toBe("icarus");
    expect(dubCandidates[0]?.track).toBe("dub");

    expect(miruroV1AvailableAudioModes(PLAY_FIXTURE)).toEqual(["sub", "dub"]);
  });

  test("resolves v1 fixtures end-to-end with normalized subtitle codes and intro/outro", async () => {
    const context = {
      providerId: "miruro",
      now: () => "2026-12-24T00:00:00.000Z",
      fetch: {
        runtime: "direct-http" as const,
        async fetch(input: string | URL | Request) {
          const url = new URL(String(input));
          if (url.pathname === "/api/v1/anime") {
            return new Response(encodeCatalog(SEARCH_FIXTURE), {
              status: 200,
              headers: { "content-type": "application/octet-stream" },
            });
          }
          if (url.pathname.endsWith("/episodes")) {
            return new Response(encodeCatalog(EPISODES_FIXTURE), {
              status: 200,
              headers: { "content-type": "application/octet-stream" },
            });
          }
          if (url.pathname.endsWith("/play")) {
            return new Response(encodeCatalog(PLAY_FIXTURE), {
              status: 200,
              headers: { "content-type": "application/octet-stream" },
            });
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
        },
      },
    } as unknown as ProviderRuntimeContext;

    // SAFETY: partial resolve input matches fields read by miruroProviderModule.resolve.
    const result = await miruroProviderModule.resolve(
      {
        title: { id: "anilist:154587", anilistId: "154587", kind: "anime", title: "Frieren" },
        episode: { season: 1, episode: 1 },
        mediaKind: "anime",
        intent: "play",
        startupPriority: "balanced",
        preferredAudioLanguage: "original",
        allowedRuntimes: ["direct-http"],
      } as never,
      context,
    );

    expect(result.status).toBe("resolved");
    expect(result.streamReachabilityVerified).toBe(true);
    expect(result.streams[0]?.url).toBe("https://example-icarus.invalid/hls/ep1/master.m3u8");
    expect(result.streams[0]?.metadata).toMatchObject({
      intro: { start: 0, end: 90 },
      outro: { start: 1320, end: 1410 },
    });
    expect(result.subtitles.map((sub) => sub.language)).toEqual(["en", "id", "tl"]);
  });

  test("returns not-found when v1 catalog has no matching AniList ID", async () => {
    const context = {
      providerId: "miruro",
      now: () => "2026-12-24T00:00:00.000Z",
      fetch: {
        runtime: "direct-http" as const,
        async fetch() {
          return new Response(encodeCatalog({ data: [] }), {
            status: 200,
            headers: { "content-type": "application/octet-stream" },
          });
        },
      },
    } as unknown as ProviderRuntimeContext;

    // SAFETY: partial resolve input matches fields read by miruroProviderModule.resolve.
    const result = await miruroProviderModule.resolve(
      {
        title: { id: "anilist:99999999", anilistId: "99999999", kind: "anime", title: "Missing" },
        episode: { season: 1, episode: 1 },
        mediaKind: "anime",
        intent: "play",
        startupPriority: "balanced",
        preferredAudioLanguage: "original",
        allowedRuntimes: ["direct-http"],
      } as never,
      context,
    );

    expect(result.status).toBe("exhausted");
    expect(result.failures[0]?.code).toBe("not-found");
  });

  test("returns parse-failed when v1 returns malformed JSON", async () => {
    const context = {
      providerId: "miruro",
      now: () => "2026-12-24T00:00:00.000Z",
      fetch: {
        runtime: "direct-http" as const,
        async fetch() {
          return new Response("not-json{", {
            status: 200,
            headers: { "content-type": "application/json" },
          });
        },
      },
    } as unknown as ProviderRuntimeContext;

    // SAFETY: partial resolve input matches fields read by miruroProviderModule.resolve.
    const result = await miruroProviderModule.resolve(
      {
        title: { id: "anilist:154587", anilistId: "154587", kind: "anime", title: "Frieren" },
        episode: { season: 1, episode: 1 },
        mediaKind: "anime",
        intent: "play",
        startupPriority: "balanced",
        preferredAudioLanguage: "original",
        allowedRuntimes: ["direct-http"],
      } as never,
      context,
    );

    expect(result.status).toBe("exhausted");
    expect(result.failures[0]).toMatchObject({ code: "parse-failed", retryable: false });
  });
});
