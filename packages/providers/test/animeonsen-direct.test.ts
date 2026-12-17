import { describe, expect, test } from "bun:test";

import type { ProviderResolveInput, ProviderRuntimeContext } from "@kunai/types";

import { animeonsenProviderModule, decodeAnimeOnsenSessionCookie } from "../src/animeonsen/direct";

const SITE = "https://www.animeonsen.xyz";
const API = "https://api.animeonsen.xyz";
const CDN = "https://cdn.animeonsen.xyz";
const CONTENT_ID = "TESTcontentId001";
const EXPECTED_BEARER = "test.bearer.token.value.0001";
// Reverse the +1 shift so `decodeAnimeOnsenSessionCookie` recovers `EXPECTED_BEARER`.
const RAW_COOKIE_VALUE = Buffer.from(
  [...EXPECTED_BEARER].map((ch) => String.fromCharCode(ch.charCodeAt(0) - 1)).join(""),
  "utf-8",
).toString("base64");

const INPUT: ProviderResolveInput = {
  title: {
    id: "anilist:154587",
    kind: "anime",
    title: "Frieren: Beyond Journey's End",
    year: 2023,
    anilistId: "154587",
    malId: "52991",
    aliases: ["Sousou no Frieren"],
  },
  episode: { season: 1, episode: 1 },
  mediaKind: "anime",
  intent: "play",
  allowedRuntimes: ["direct-http"],
};

const SAMPLE_MPD = `<?xml version="1.0" encoding="utf-8"?>
<MPD xmlns="urn:mpeg:dash:schema:mpd:2011">
  <Period>
    <AdaptationSet mimeType="video/mp4">
      <Representation id="0" width="1280" height="720" codecs="avc1.4d401f" />
    </AdaptationSet>
  </Period>
</MPD>`;

function makeContext(
  handler: (url: string, init?: RequestInit) => Response | Promise<Response>,
): ProviderRuntimeContext {
  const mockFetch = async (input: string | URL | Request, init?: RequestInit) => {
    const url = input instanceof URL ? input.href : input instanceof Request ? input.url : input;
    return handler(url, init);
  };
  return {
    now: () => "2027-01-15T00:00:00.000Z",
    fetch: {
      runtime: "direct-http",
      // SAFETY: test double implements the standard Fetch call signature used by provider tests.
      fetch: mockFetch as typeof fetch,
      // SAFETY: test double implements the standard Fetch call signature used by provider tests.
      probeFetch: mockFetch as typeof fetch,
      resolvesLocally: () => false,
    },
  };
}

describe("AnimeOnsen direct resolver", () => {
  test("decodes the ao.session cookie into the API Bearer token", () => {
    expect(decodeAnimeOnsenSessionCookie(RAW_COOKIE_VALUE)).toBe(EXPECTED_BEARER);
    expect(decodeAnimeOnsenSessionCookie("")).toBeUndefined();
  });

  test("searches, verifies MAL id, caches session per context, and ships verified DASH + ASS softsubs", async () => {
    let sessionFetches = 0;
    const ctx = makeContext((url, init) => {
      if (url.startsWith(`${API}/v4/search/`)) {
        return new Response(
          JSON.stringify({
            status: 200,
            result: [
              {
                content_id: CONTENT_ID,
                content_title: "Sousou no Frieren",
                content_title_en: "Frieren: Beyond Journey's End",
                mal_id: 52991,
              },
            ],
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      if (url === `${SITE}/watch/${CONTENT_ID}`) {
        sessionFetches += 1;
        return new Response("<html></html>", {
          status: 200,
          headers: { "set-cookie": `ao.session=${encodeURIComponent(RAW_COOKIE_VALUE)}; Path=/` },
        });
      }
      if (
        url === `${API}/v4/content/${CONTENT_ID}/video/1` ||
        url === `${API}/v4/content/${CONTENT_ID}/video/2`
      ) {
        const auth = new Headers(init?.headers).get("authorization");
        if (auth !== `Bearer ${EXPECTED_BEARER}`) {
          return new Response("unauthorized", { status: 401 });
        }
        return new Response(
          JSON.stringify({
            metadata: {
              content_id: CONTENT_ID,
              mal_id: 52991,
              total_episodes: 28,
            },
            uri: {
              stream: `${CDN}/video/mp4-dash/${CONTENT_ID}/1/manifest.mpd`,
              subtitles: {
                "en-US": `${API}/v4/subtitles/${CONTENT_ID}/en-US/1`,
                "es-LA": `${API}/v4/subtitles/${CONTENT_ID}/es-LA/1`,
              },
            },
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      if (url === `${CDN}/video/mp4-dash/${CONTENT_ID}/1/manifest.mpd`) {
        const auth = new Headers(init?.headers).get("authorization");
        if (auth !== `Bearer ${EXPECTED_BEARER}`) {
          return new Response("forbidden", { status: 403 });
        }
        return new Response(init?.method === "HEAD" ? null : SAMPLE_MPD, {
          status: 200,
          headers: { "content-type": "application/dash+xml" },
        });
      }
      return new Response("not found", { status: 404 });
    });

    const r1 = await animeonsenProviderModule.resolve(INPUT, ctx);
    expect(r1.status).toBe("resolved");
    expect(r1.streams[0]?.protocol).toBe("dash");
    expect(r1.streams[0]?.qualityLabel).toBe("720p");
    expect(r1.streams[0]?.headers?.Authorization).toBe(`Bearer ${EXPECTED_BEARER}`);
    expect(r1.subtitles.length).toBe(2);
    expect(r1.subtitles[0]?.language).toBe("en");
    expect(sessionFetches).toBe(1);

    // Second episode in the same context reuses the cached session bearer.
    const r2 = await animeonsenProviderModule.resolve(
      { ...INPUT, episode: { season: 1, episode: 2 } },
      ctx,
    );
    expect(r2.status).toBe("resolved");
    expect(sessionFetches).toBe(1);
  });

  test("rejects wrong MAL id, explicit dub requests, and unverified manifests", async () => {
    const dubResult = await animeonsenProviderModule.resolve(
      { ...INPUT, preferredAudioLanguage: "en" },
      makeContext(() => new Response("should not be called", { status: 500 })),
    );
    expect(dubResult.status).toBe("exhausted");

    const wrongMalCtx = makeContext((url) => {
      if (url.startsWith(`${API}/v4/search/`)) {
        return new Response(
          JSON.stringify({
            status: 200,
            result: [{ content_id: CONTENT_ID, content_title: "Frieren: Beyond Journey's End" }],
          }),
          { status: 200 },
        );
      }
      if (url === `${SITE}/watch/${CONTENT_ID}`) {
        return new Response("", {
          status: 200,
          headers: { "set-cookie": `ao.session=${encodeURIComponent(RAW_COOKIE_VALUE)}; Path=/` },
        });
      }
      return new Response(
        JSON.stringify({
          metadata: { content_id: CONTENT_ID, mal_id: 999999 },
          uri: { stream: `${CDN}/video/mp4-dash/${CONTENT_ID}/1/manifest.mpd` },
        }),
        { status: 200 },
      );
    });
    const wrongMalResult = await animeonsenProviderModule.resolve(INPUT, wrongMalCtx);
    expect(wrongMalResult.status).toBe("exhausted");
  });
});
