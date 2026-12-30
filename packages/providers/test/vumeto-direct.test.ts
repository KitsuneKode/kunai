import { describe, expect, test } from "bun:test";

import type { ProviderResolveInput, ProviderRuntimeContext } from "@kunai/types";

import { MAX_PROBE_BODY_BYTES } from "../src/shared/bounded-text-body";
import {
  extractVumetoEmbedSession,
  extractVumetoSessionToken,
  vumetoProviderModule,
} from "../src/vumeto/direct";
const fixture = {
  sources: [
    {
      url: "https://media.vumeto.live/streams/redacted/master.m3u8",
      type: "hls",
      subtitles: [{ url: "https://media.vumeto.live/english.vtt", lang: "en" }],
    },
  ],
};

const MOVIE_INPUT: ProviderResolveInput = {
  title: { id: "tmdb:438631", kind: "movie", title: "Dune", year: 2021, tmdbId: "438631" },
  episode: { season: 1, episode: 1 },
  mediaKind: "movie",
  intent: "play",
  allowedRuntimes: ["direct-http"],
};

const EMBED_HTML = `<!doctype html><html><head><meta name="vumeto-session" content="redacted-session-token-1234" data-providers="stream-library"></head></html>`;
const MASTER = `#EXTM3U
#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="audio",NAME="Hindi",LANGUAGE="Hindi",AUTOSELECT=YES,URI="audio_hi.m3u8"
#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="audio",NAME="English",LANGUAGE="English",AUTOSELECT=YES,URI="audio_en.m3u8"
#EXT-X-MEDIA:TYPE=SUBTITLES,GROUP-ID="subs",NAME="English",LANGUAGE="English",URI="subs_en.m3u8"
#EXT-X-STREAM-INF:BANDWIDTH=8000000,RESOLUTION=1920x804,AUDIO="audio",SUBTITLES="subs"
video_main.m3u8
`;
const CHILD = "#EXTM3U\n#EXT-X-TARGETDURATION:4\n#EXTINF:4.0,\nseg-000.png\n";
// MPEG-TS sync bytes at 188-byte intervals disguised as image/png — mirrors live media.vumeto.live.
const SEGMENT = new Uint8Array(2048);
SEGMENT[0] = 0x47;
SEGMENT[188] = 0x47;
SEGMENT[376] = 0x47;

function contextWith(
  handler?: (url: string, init?: RequestInit) => Response | undefined,
): ProviderRuntimeContext {
  return {
    providerId: "vumeto",
    now: () => "2026-12-23T00:00:00.000Z",
    fetch: {
      runtime: "direct-http",
      fetch: async (url: string | URL | Request, init?: RequestInit) => {
        const href = url instanceof Request ? url.url : url.toString();
        const override = handler?.(href, init);
        if (override) return override;
        if (href.startsWith("https://player.vumeto.live/embed/")) {
          return new Response(EMBED_HTML, { status: 200 });
        }
        if (href.startsWith("https://player.vumeto.live/_player/resolve?")) {
          return Response.json(fixture);
        }
        if (href === "https://media.vumeto.live/streams/redacted/master.m3u8") {
          return new Response(MASTER, {
            status: 200,
            headers: { "content-type": "application/vnd.apple.mpegurl" },
          });
        }
        if (href === "https://media.vumeto.live/streams/redacted/video_main.m3u8") {
          return new Response(CHILD, {
            status: 200,
            headers: { "content-type": "application/vnd.apple.mpegurl" },
          });
        }
        if (href === "https://media.vumeto.live/streams/redacted/seg-000.png") {
          return new Response(SEGMENT, {
            status: 206,
            headers: { "content-type": "image/png", "content-range": "bytes 0-2047/2048" },
          });
        }
        return new Response("miss", { status: 404 });
      },
    },
  };
}

describe("Vumeto direct resolver", () => {
  test("extracts session token from meta tag", () => {
    expect(extractVumetoSessionToken(EMBED_HTML)).toBe("redacted-session-token-1234");
    expect(extractVumetoSessionToken("<html></html>")).toBeUndefined();
  });

  test("reads either attribute order without mistaking unrelated attributes for the session", () => {
    const content = 'content="redacted-session-token-1234"';
    const name = 'name="vumeto-session"';
    expect(
      extractVumetoSessionToken("<META " + content + ' data-version="1" ' + name + " />"),
    ).toBe("redacted-session-token-1234");
    expect(
      extractVumetoSessionToken(
        "<meta NAME = 'vumeto-session' CONTENT = 'redacted-session-token-1234'>",
      ),
    ).toBe("redacted-session-token-1234");
    for (const html of [
      "<meta data-" + name + " " + content + ">",
      "<meta " + name + " data-" + content + ">",
      "<meta " + name + "><meta " + content + ">",
      "<meta title='" + name + "' " + content + ">",
      "<meta " + name + " " + content,
      "<meta " + name + " " + name + " " + content + ">",
    ])
      expect(extractVumetoSessionToken(html)).toBeUndefined();
  });

  test("consumes long separators and quoted delimiters without losing tag boundaries", () => {
    const pad = " ".repeat(100_000);
    const token = "test-session-token-1234";
    const fields = 'name="vumeto-session"' + pad + 'content="' + token + '"';
    const markup = "<meta" + pad + 'title="Part > 1" ' + fields + pad + "/>";
    expect(extractVumetoSessionToken("<meta data-active " + fields + ">")).toBe(token);
    expect(extractVumetoSessionToken(markup)).toBe(token);
    expect(extractVumetoSessionToken("<meta " + fields + pad + "/ junk>")).toBeUndefined();
    expect(extractVumetoSessionToken("<meta " + fields + pad)).toBeUndefined();
    expect(
      extractVumetoSessionToken("<meta " + fields + ' content="another-token-1234">'),
    ).toBeUndefined();
    expect(
      extractVumetoSessionToken("<meta " + fields.replace('"' + pad, '"') + ">"),
    ).toBeUndefined();
  });

  test("skips malformed metadata with long spaces or repeated fields in either order", () => {
    for (const fields of [
      " ".repeat(100_000),
      ' name="vumeto-session"'.repeat(10_000),
      ' content="redacted-session-token-1234"'.repeat(10_000),
    ]) {
      expect(extractVumetoSessionToken("<meta " + fields + ">" + EMBED_HTML)).toBe(
        "redacted-session-token-1234",
      );
    }
    expect(extractVumetoSessionToken("<meta ".repeat(10_000))).toBeUndefined();
  });

  test("does not forward an invalid token or a token from an oversized page", async () => {
    const calls: string[] = [];
    const result = await vumetoProviderModule.resolve(
      MOVIE_INPUT,
      contextWith((url) => {
        calls.push(new URL(url).pathname);
        if (url.includes("/embed/"))
          return new Response(EMBED_HTML + " ".repeat(MAX_PROBE_BODY_BYTES));
        return undefined;
      }),
    );
    expect(calls).toHaveLength(1);
    expect(result.status).toBe("exhausted");
    for (const value of ["short", "a".repeat(257), "not a valid session value"]) {
      expect(
        extractVumetoSessionToken(EMBED_HTML.replace("redacted-session-token-1234", value)),
      ).toBeUndefined();
    }
  });

  test("resolves movie HLS with normalized ISO audio/subtitle codes and PNG-labeled TS segments", async () => {
    let sentSession = "";
    let masters = 0;
    const result = await vumetoProviderModule.resolve(
      MOVIE_INPUT,
      contextWith((url, init) => {
        if (url.endsWith("master.m3u8")) masters++;
        if (url.includes("/_player/resolve")) {
          sentSession = new Headers(init?.headers).get("x-vumeto-session") ?? "";
        }
        return undefined;
      }),
    );

    expect(sentSession).toBe("redacted-session-token-1234");
    expect(result.status).toBe("resolved");
    expect(result.streamReachabilityVerified).toBe(true);
    expect(result.streams).toHaveLength(1);
    expect(masters).toBe(1);
    expect(result.streams[0]?.headers).not.toHaveProperty("X-Vumeto-Session");
    expect(result.streams[0]?.qualityLabel).toBe("1080p");
    expect(result.streams[0]?.audioLanguages).toEqual(["hi", "en"]);
    expect(result.subtitles.map((sub) => sub.language)).toEqual(["en"]);
  });

  test("addresses TV episodes via /embed/tv and season/episode query params", async () => {
    const seen: string[] = [];
    const result = await vumetoProviderModule.resolve(
      {
        title: { id: "tmdb:1396", kind: "series", title: "Breaking Bad", tmdbId: "1396" },
        episode: { season: 2, episode: 3 },
        mediaKind: "series",
        intent: "play",
        allowedRuntimes: ["direct-http"],
      },
      contextWith((url) => {
        seen.push(url);
        return undefined;
      }),
    );

    expect(result.status).toBe("resolved");
    expect(seen).toContain("https://player.vumeto.live/embed/tv/1396/2/3");
    const resolveUrl = new URL(seen.find((u) => u.includes("/_player/resolve")) ?? "");
    expect(resolveUrl.searchParams.get("type")).toBe("tv");
    expect(resolveUrl.searchParams.get("season")).toBe("2");
    expect(resolveUrl.searchParams.get("episode")).toBe("3");
  });

  test("fails closed on missing session, not-found, and malformed JSON", async () => {
    const missingSession = await vumetoProviderModule.resolve(
      MOVIE_INPUT,
      contextWith((url) => (url.includes("/embed/") ? new Response("<html></html>") : undefined)),
    );
    expect(missingSession.status).toBe("exhausted");

    const notFound = await vumetoProviderModule.resolve(
      MOVIE_INPUT,
      contextWith((url) =>
        url.includes("/_player/resolve") ? new Response("missing", { status: 404 }) : undefined,
      ),
    );
    expect(notFound.status).toBe("exhausted");
    expect(notFound.failures[0]?.code).toBe("not-found");

    const malformed = await vumetoProviderModule.resolve(
      MOVIE_INPUT,
      contextWith((url) =>
        url.includes("/_player/resolve") ? new Response("{broken", { status: 200 }) : undefined,
      ),
    );
    expect(malformed.status).toBe("exhausted");
    expect(malformed.streams).toEqual([]);
  });
});

test("extracts advertised provider slots and falls back to directUrl when primary returns 503", async () => {
  const html = `<!doctype html><html><head><meta name="vumeto-session" content="redacted-session-token-1234" data-providers="stream-library,uwu,aniembed,bad slot!,uwu" data-primary-provider="stream-library"></head></html>`;
  expect(extractVumetoEmbedSession(html)).toEqual({
    token: "redacted-session-token-1234",
    providers: ["stream-library", "uwu", "aniembed"],
    primaryProvider: "stream-library",
  });

  const calledSlots: string[] = [];
  const result = await vumetoProviderModule.resolve(
    MOVIE_INPUT,
    contextWith((url, init) => {
      if (url.includes("/embed/")) return new Response(html, { status: 200 });
      if (url.includes("/_player/resolve?")) {
        const slot = new URL(url).searchParams.get("provider") ?? "";
        calledSlots.push(slot);
        if (slot === "stream-library") return new Response("unavailable", { status: 503 });
        if (slot === "uwu") {
          return Response.json({
            sources: [
              {
                url: "/media/redacted/index.m3u8",
                directUrl: "https://media.vumeto.live/streams/redacted/master.m3u8",
                type: "application/x-mpegurl",
                quality: "720p",
              },
            ],
          });
        }
      }
      if (!url.includes("/_player/resolve")) {
        expect(new Headers(init?.headers).has("X-Vumeto-Session")).toBe(false);
      }
      return undefined;
    }),
  );

  expect(result.status).toBe("resolved");
  expect(calledSlots).toEqual(["stream-library", "uwu"]);
  expect(result.streams[0]?.url).toBe("https://media.vumeto.live/streams/redacted/master.m3u8");
});

test("skips relative-only /media/ proxy sources and stops fallback on 403/429", async () => {
  const html = `<!doctype html><html><head><meta name="vumeto-session" content="redacted-session-token-1234" data-providers="stream-library,uwu"></head></html>`;
  const relativeOnly = await vumetoProviderModule.resolve(
    MOVIE_INPUT,
    contextWith((url) => {
      if (url.includes("/embed/")) return new Response(html, { status: 200 });
      if (url.includes("/_player/resolve?")) {
        return Response.json({
          sources: [{ url: "/media/redacted/stream.mp4", type: "video/mp4" }],
        });
      }
      return undefined;
    }),
  );
  expect(relativeOnly.status).toBe("exhausted");

  const calledSlots: string[] = [];
  const rateLimited = await vumetoProviderModule.resolve(
    MOVIE_INPUT,
    contextWith((url) => {
      if (url.includes("/embed/")) return new Response(html, { status: 200 });
      if (url.includes("/_player/resolve?")) {
        calledSlots.push(new URL(url).searchParams.get("provider") ?? "");
        return new Response("rate limited", { status: 429 });
      }
      return undefined;
    }),
  );
  expect(rateLimited.status).toBe("exhausted");
  expect(calledSlots).toEqual(["stream-library"]);
});

test("does not send session headers outside the player or accept a refused segment", async () => {
  const result = await vumetoProviderModule.resolve(
    MOVIE_INPUT,
    contextWith((url, init) => {
      if (url.includes("/_player/resolve")) expect(init?.redirect).toBe("error");
      else expect(new Headers(init?.headers).has("X-Vumeto-Session")).toBe(false);
      if (url.endsWith(".png")) return new Response(null, { status: 403 });
      return undefined;
    }),
  );
  expect(result.status).toBe("exhausted");
  expect(result.failures[0]?.code).toBe("blocked");
});
