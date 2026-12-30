import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { LooseJsonValue } from "@kunai/types";
import type {
  EndpointHealthPort,
  ProviderResolveInput,
  ProviderRuntimeContext,
} from "@kunai/types";

import {
  buildMovyCycleCandidates,
  clearMovySeedCacheForTest,
  MOVY_LANES,
  movyProviderModule,
} from "../src/movy/direct";
import { decryptMovyPayload, MovyDecryptError } from "../src/movy/streamcrypto";
import { movyApiFetch, coalesceMovySeedFetch } from "../src/movy/transport";

/**
 * Captured live from `api.wecollege.net/denver/sources` (TMDB 1423191,
 * "Resident Evil") before upstream removed the denver route (404 since
 * 2026-10-13) — the seed is single-use but the pair is deterministic for the
 * decrypt unit test, and the ciphertext is lane-agnostic: stubs below serve
 * it from live lanes.
 */
const FIXTURE = {
  mediaId: 1423191,
  seed: "59665995.3iGZoNse-HCabgy8zEUxzK",
  body: "Gc7BiP5izH7sRFsEkE6DekTjI3ic2TJrt_QWRED0K0FJMC45xn9xgQ_Exe5Bqlm_fHWLpBJ0F1lbBy-hcT-lExM5SiuEKgtyvxjL4XEY-bG0jxJ2q-8UTrRmyFyS_TXKIFu9IOqn2kEKzM2GPZbdCNobugnwA2tqbo8Xn0ZMI6bz2IW3VXfiCsj5nF54Ix1ACC_eIWUpxov6jNLxE2f0J6m8vqG0GZ54UomRdJAGEbeFpOasUvC7xzCNUkdgmKQN2p4sTMtCH-OTiSxkg0s7S-IpHDaQ35c8cxoW5uH4Ao-H9t2QWoBxOp6KdvimvD_hn9h_eVTN6o2Fd_fh5QQcf9wSKcwGESVwsbhXGOBURl7IYp4cK0l2M8EVt93_EnFaTH4tCCgp8IJf79grTz8YePFy7KNa5zRYt5ABDCc6HhDd6fd0M3oKkYuf1dRTFkddFqYkyD1nbqCox33D",
};

const TEST_CONTEXT: ProviderRuntimeContext = {
  providerId: "movy",
  now: () => "2026-09-21T00:00:00.000Z",
};

const MOVIE_INPUT: ProviderResolveInput = {
  title: {
    id: "tmdb:1423191",
    kind: "movie",
    title: "Resident Evil",
    year: 2026,
    tmdbId: "1423191",
    imdbId: "tt35538033",
  },
  episode: { season: 1, episode: 1 },
  mediaKind: "movie",
  intent: "play",
  allowedRuntimes: ["direct-http"],
};

function contextReturning(
  handler: (url: string, init?: RequestInit) => Response | Promise<Response>,
): ProviderRuntimeContext {
  return {
    ...TEST_CONTEXT,
    // SAFETY: test stub — supplies only the fetch surface this module calls.
    fetch: {
      runtime: "direct-http",
      fetch: async (url: string | URL | Request, init?: RequestInit) => handler(String(url), init),
    } as ProviderRuntimeContext["fetch"],
  };
}

describe("decryptMovyPayload", () => {
  test("decrypts a real captured ciphertext into the sources JSON", () => {
    const plain = decryptMovyPayload(FIXTURE.body, FIXTURE.seed, FIXTURE.mediaId);
    // SAFETY: decrypted fixture is asserted structurally on the next lines;
    // a shape surprise fails the expectations, never ships silently.
    const parsed = JSON.parse(plain) as { sources?: { url?: string }[] };
    expect(Array.isArray(parsed.sources)).toBe(true);
    expect(parsed.sources?.length).toBe(1);
    expect(parsed.sources?.[0]?.url).toBe(
      "https://mbph.stillhaven.top/mp4/3mRCP1BX_cl-Yj_NcKYNQdKQuuqi6OW44Lyb7BXnLJUbeGfmEBhOkJ2Ext9sqv-Mt2ePyC6PuF49m0f1pCxgQlO_XCNVwu1GKF9oSV2VephzPXk9zBuVBOyypRCtJldYv866Hif8KOLrtXdUd6wo0tDGmsm3cdpdce6jawy6Gpj2z3A95OyXZkyPmRp0gkmHQ1BDZ1dhU5JXdjjUo9EdA-t-GA9l7R3pfZw3zOidE5I9Ey_Ecn3CiYvh432bBC0v",
    );
  });

  test("rejects a wrong seed via the mvm1 magic check", () => {
    expect(() => decryptMovyPayload(FIXTURE.body, "0.wrongseed", FIXTURE.mediaId)).toThrow(
      MovyDecryptError,
    );
  });

  test("rejects a wrong mediaId via the mvm1 magic check", () => {
    expect(() => decryptMovyPayload(FIXTURE.body, FIXTURE.seed, 999)).toThrow(MovyDecryptError);
  });

  test("decrypt is deterministic for the pinned seed vector", () => {
    // Rotation canary: the same (ciphertext, seed, mediaId) must always decode
    // to the same bytes — a drifting keystream fails here in CI, not in mpv.
    // Wire protocol: `.docs/provider-dossiers/movy.md` ("STREAMCRYPTO wire protocol").
    const first = decryptMovyPayload(FIXTURE.body, FIXTURE.seed, FIXTURE.mediaId);
    expect(decryptMovyPayload(FIXTURE.body, FIXTURE.seed, FIXTURE.mediaId)).toBe(first);
    // The `mvm1` magic prefix is stripped: the plaintext is bare JSON.
    expect(first.startsWith("{")).toBe(true);
  });
});

afterEach(() => {
  // The seed cache is module state — a cached seed from one resolve would
  // shadow the next test's seeded response.
  clearMovySeedCacheForTest();
});

describe("resolveMovyDirect", () => {
  test.each([401, 403])("reports a seed API HTTP %d as access refused", async (status) => {
    const ctx = contextReturning(() => new Response(null, { status }));
    const result = await movyProviderModule.resolve(MOVIE_INPUT, ctx);

    expect(result.status).toBe("exhausted");
    expect(result.failures[0]).toMatchObject({ code: "blocked", retryable: false });
  });

  test.each([401, 403])("reports a sources API HTTP %d as access refused", async (status) => {
    const ctx = contextReturning((url) =>
      url.includes("/seed")
        ? Response.json({ seed: FIXTURE.seed, ttlMs: 30_000 })
        : new Response(null, { status }),
    );
    const result = await movyProviderModule.resolve(MOVIE_INPUT, ctx);

    expect(result.status).toBe("exhausted");
    expect(result.failures[0]).toMatchObject({ code: "blocked", retryable: false });
  });

  test.each(["refused", "cancelled"])(
    "a %s selected CDN never reports provider success",
    async (outcome) => {
      const controller = new AbortController();
      const ctx = {
        ...contextReturning((url, init) => {
          if (url.includes("/seed"))
            return new Response(JSON.stringify({ seed: FIXTURE.seed, ttlMs: 30000 }));
          if (url.includes("/boise/sources")) return new Response(FIXTURE.body);
          if (outcome === "cancelled" && init?.redirect === "manual") controller.abort();
          return new Response("fixture refusal", { status: 403 });
        }),
        signal: controller.signal,
      };
      const result = await movyProviderModule.resolve(MOVIE_INPUT, ctx);
      expect(result.status).toBe("exhausted");
      if (outcome === "cancelled")
        expect(result.failures.some((failure) => failure.code === "cancelled")).toBe(true);
      expect(result.trace.events?.some((event) => event.type === "provider:success")).toBe(false);
    },
  );

  test("rejects non-movie/series titles", async () => {
    const result = await movyProviderModule.resolve(
      { ...MOVIE_INPUT, mediaKind: "anime" },
      TEST_CONTEXT,
    );
    expect(result.status).toBe("exhausted");
    expect(result.failures?.[0]?.code).toBe("unsupported-title");
  });

  test("rejects titles without a TMDB id", async () => {
    const result = await movyProviderModule.resolve(
      {
        ...MOVIE_INPUT,
        title: { id: "anilist:1", kind: "movie", title: "X" },
      },
      TEST_CONTEXT,
    );
    expect(result.status).toBe("exhausted");
  });

  test("resolves a live lane into streams and keeps all lanes in the source inventory", async () => {
    const ctx = contextReturning((url) => {
      if (url.includes("/seed")) {
        return new Response(JSON.stringify({ seed: FIXTURE.seed, ttlMs: 30000 }), { status: 200 });
      }
      if (url.includes("/berlin/sources")) {
        return new Response(FIXTURE.body, { status: 200 });
      }
      if (url.includes("/sources")) {
        return new Response(JSON.stringify({ error: "Error", message: "lane down" }), {
          status: 500,
        });
      }
      return new Response(null, {
        status: 200,
        headers: { "content-type": "video/mp4", "content-length": "1024" },
      });
    });

    const result = await movyProviderModule.resolve(MOVIE_INPUT, ctx);
    expect(result.status).toBe("resolved");
    expect(result.streams.length).toBeGreaterThan(0);
    // Every lane stays visible for server switching in the tracks panel.
    expect(result.sources?.length).toBe(MOVY_LANES.length);
    expect(
      result.sources?.some((s) => s.id === "source:movy:berlin" && s.status === "selected"),
    ).toBe(true);
  });

  test("consults endpoint health and skips a quarantined lane without fetching it", async () => {
    const seen: string[] = [];
    const requestedLanes: string[] = [];
    const endpointHealth: EndpointHealthPort = {
      shouldTry: (_providerId, endpoint) => {
        seen.push(endpoint);
        return endpoint !== "boise";
      },
      recordSuccess: () => {},
      recordFailure: () => {},
    };
    const ctx = {
      ...contextReturning((url) => {
        const lane = url.match(/\/(\w+)\/sources/)?.[1];
        if (lane) requestedLanes.push(lane);
        if (url.includes("/seed")) {
          return new Response(JSON.stringify({ seed: FIXTURE.seed, ttlMs: 30000 }), {
            status: 200,
          });
        }
        if (url.includes("/seattle/sources")) {
          return new Response(FIXTURE.body, { status: 200 });
        }
        if (url.includes("/sources")) {
          return new Response(JSON.stringify({ error: "Error", message: "lane down" }), {
            status: 500,
          });
        }
        return new Response(null, {
          status: 200,
          headers: { "content-type": "video/mp4", "content-length": "1024" },
        });
      }),
      endpointHealth,
    };

    const result = await movyProviderModule.resolve(MOVIE_INPUT, ctx);
    expect(result.status).toBe("resolved");
    // Health was consulted for boise, but the quarantined lane was never
    // asked over HTTP — the cycle skipped it before any sources fetch.
    expect(seen).toContain("boise");
    expect(requestedLanes).not.toContain("boise");
  });

  test("reports quarantine honestly when every lane is skipped", async () => {
    // Endpoint quarantine refuses every lane. No automatic canary is wired
    // in the production cycle: preserve the refusal and report its reason.
    let fetches = 0;
    const endpointHealth: EndpointHealthPort = {
      shouldTry: () => false,
      recordSuccess: () => {},
      recordFailure: () => {},
    };
    const ctx = {
      ...contextReturning(() => {
        fetches += 1;
        return new Response("{}", { status: 500 });
      }),
      endpointHealth,
    };

    const result = await movyProviderModule.resolve(MOVIE_INPUT, ctx);
    expect(result.status).toBe("exhausted");
    expect(fetches).toBe(0);
    expect(result.failures?.[0]?.code).toBe("provider-unavailable");
    expect(result.failures?.[0]?.message).toContain("quarantined");
    expect(
      result.trace.events?.some(
        (event) => event.type === "provider:exhausted" && event.message.includes("quarantined"),
      ),
    ).toBe(true);
  });

  test("lanes become resolvable again when endpoint health readmits them", async () => {
    let allowed = false;
    const endpointHealth: EndpointHealthPort = {
      shouldTry: () => allowed,
      recordSuccess: () => {},
      recordFailure: () => {},
    };
    const ctx = {
      ...contextReturning((url) => {
        if (url.includes("/seed")) {
          return new Response(JSON.stringify({ seed: FIXTURE.seed, ttlMs: 30000 }), {
            status: 200,
          });
        }
        if (url.includes("/sources")) {
          return new Response(FIXTURE.body, { status: 200 });
        }
        return new Response("{}", { status: 200 });
      }),
      endpointHealth,
    };

    expect((await movyProviderModule.resolve(MOVIE_INPUT, ctx)).status).toBe("exhausted");
    allowed = true;
    const result = await movyProviderModule.resolve(MOVIE_INPUT, ctx);
    expect(result.status).toBe("resolved");
  });

  test("exhausts when every lane fails", async () => {
    const ctx = contextReturning((url) => {
      if (url.includes("/seed")) {
        return new Response(JSON.stringify({ seed: FIXTURE.seed, ttlMs: 30000 }), { status: 200 });
      }
      return new Response(JSON.stringify({ error: "Error", message: "down" }), { status: 500 });
    });

    const result = await movyProviderModule.resolve(MOVIE_INPUT, ctx);
    expect(result.status).toBe("exhausted");
    expect(result.failures?.length).toBeGreaterThan(0);
    // A lane 500 is upstream evidence, not a parse bug: network-error and
    // retryable, so provider health and the offline gate read it correctly.
    expect(result.failures?.every((f) => f.code === "network-error" && f.retryable === true)).toBe(
      true,
    );
  });

  test("a title Movy does not have is a miss that is not asked for again", async () => {
    const ctx = contextReturning((url) =>
      url.includes("/seed")
        ? new Response(JSON.stringify({ seed: FIXTURE.seed, ttlMs: 30000 }), { status: 200 })
        : new Response(JSON.stringify({ message: "title not found on kinoger" }), { status: 500 }),
    );
    const result = await movyProviderModule.resolve(MOVIE_INPUT, ctx);
    expect(result.status).toBe("exhausted");
    expect(result.failures?.every((f) => f.code === "not-found" && !f.retryable)).toBe(true);
  });

  test("a decrypt failure classifies as parse-failed and non-retryable, not a network error", async () => {
    const ctx = contextReturning((url) => {
      if (url.includes("/seed")) {
        return new Response(JSON.stringify({ seed: "0.bogus-seed", ttlMs: 30000 }), {
          status: 200,
        });
      }
      // Validly-encrypted-looking body under the wrong seed → mvm1 check fails.
      return new Response(FIXTURE.body, { status: 200 });
    });

    const result = await movyProviderModule.resolve(MOVIE_INPUT, ctx);
    expect(result.status).toBe("exhausted");
    expect(result.failures?.every((f) => f.code === "parse-failed" && f.retryable === false)).toBe(
      true,
    );
  });

  test("a pinned preferredSourceId wins the cycle", async () => {
    const calls: string[] = [];
    const ctx = contextReturning((url) => {
      calls.push(url);
      if (url.includes("/seed")) {
        return new Response(JSON.stringify({ seed: FIXTURE.seed, ttlMs: 30000 }), { status: 200 });
      }
      return new Response(FIXTURE.body, { status: 200 });
    });

    const result = await movyProviderModule.resolve(
      { ...MOVIE_INPUT, preferredSourceId: "source:movy:austin" },
      ctx,
    );
    expect(result.status).toBe("resolved");
    // Austin answered first — the cycle never needed other lanes.
    expect(calls.some((u) => u.includes("/austin/sources"))).toBe(true);
  });
});

describe("buildMovyCycleCandidates", () => {
  test("produces one candidate per lane in lane order with fast lanes ahead of berlin", () => {
    const candidates = buildMovyCycleCandidates(MOVY_LANES);
    expect(candidates.length).toBe(MOVY_LANES.length);
    expect(candidates[0]?.serverId).toBe("boise");
    expect(candidates.at(-1)?.serverId).toBe("berlin");
    expect(candidates.some((c) => c.serverId === "dallas")).toBe(false);
  });

  test("skips IMDB-only lanes when imdbId is empty unless explicitly pinned", () => {
    const withoutImdb = buildMovyCycleCandidates(MOVY_LANES, undefined, "");
    expect(withoutImdb.some((c) => c.serverId === "austin" || c.serverId === "delhi")).toBe(false);

    const pinned = buildMovyCycleCandidates(MOVY_LANES, "source:movy:austin", "");
    expect(pinned.some((c) => c.serverId === "austin")).toBe(true);
    expect(pinned.some((c) => c.serverId === "delhi")).toBe(false);
  });

  test("preferred source outranks lane order", () => {
    const candidates = buildMovyCycleCandidates(MOVY_LANES, "source:movy:paris");
    const paris = candidates.find((c) => c.serverId === "paris");
    expect(paris).toBeDefined();
    expect(Math.min(...candidates.map((c) => c.priority ?? 0))).toBe(paris?.priority ?? -1);
  });
});

describe("movy seed cache — untrusted envelope", () => {
  test("a non-string seed fails closed and is never cached", async () => {
    let seedCalls = 0;
    const ctx = contextReturning((url) => {
      if (url.includes("/seed")) {
        seedCalls += 1;
        return new Response(JSON.stringify({ seed: 12345, ttlMs: 30000 }), { status: 200 });
      }
      return new Response(FIXTURE.body, { status: 200 });
    });

    const r1 = await movyProviderModule.resolve(MOVIE_INPUT, ctx);
    expect(r1.status).toBe("exhausted");
    const r2 = await movyProviderModule.resolve(MOVIE_INPUT, ctx);
    expect(r2.status).toBe("exhausted");
    // A poisoned seed must not be cached — every lane refetches rather than
    // reusing a stored non-string.
    expect(seedCalls).toBeGreaterThan(2);
  });

  test("a null body fails closed instead of throwing a TypeError", async () => {
    const ctx = contextReturning((url) =>
      url.includes("/seed")
        ? new Response("null", { status: 200 })
        : new Response(FIXTURE.body, { status: 200 }),
    );
    const result = await movyProviderModule.resolve(MOVIE_INPUT, ctx);
    expect(result.status).toBe("exhausted");
    expect(result.failures?.some((f) => f.code === "parse-failed")).toBe(true);
  });

  test("a string ttlMs degrades to the default TTL rather than corrupting expiry", async () => {
    let seedCalls = 0;
    const ctx = contextReturning((url) => {
      if (url.includes("/seed")) {
        seedCalls += 1;
        return new Response(JSON.stringify({ seed: FIXTURE.seed, ttlMs: "30000" }), {
          status: 200,
        });
      }
      if (url.includes("/miami/sources")) return new Response(FIXTURE.body, { status: 200 });
      if (url.includes("/sources")) return new Response("{}", { status: 500 });
      return new Response(null, {
        status: 200,
        headers: { "content-type": "video/mp4", "content-length": "1024" },
      });
    });

    const r1 = await movyProviderModule.resolve(MOVIE_INPUT, ctx);
    expect(r1.status).toBe("resolved");
    const r2 = await movyProviderModule.resolve(MOVIE_INPUT, ctx);
    expect(r2.status).toBe("resolved");
    // The entry is cached on sane arithmetic — no second seed fetch.
    expect(seedCalls).toBe(1);
  });

  test("a seed that cannot decrypt a lane is dropped, refetched, and retried once", async () => {
    let seedCalls = 0;
    const ctx = contextReturning((url) => {
      if (url.includes("/seed")) {
        seedCalls += 1;
        // First draw is a well-formed seed that does not fit the ciphertext;
        // the retry draw serves the good one — the site's own 401 recovery.
        const seed = seedCalls === 1 ? "0.wrongseed" : FIXTURE.seed;
        return new Response(JSON.stringify({ seed, ttlMs: 30000 }), { status: 200 });
      }
      if (url.includes("/miami/sources")) return new Response(FIXTURE.body, { status: 200 });
      if (url.includes("/sources")) return new Response("{}", { status: 500 });
      return new Response(null, {
        status: 200,
        headers: { "content-type": "video/mp4", "content-length": "1024" },
      });
    });

    const result = await movyProviderModule.resolve(MOVIE_INPUT, ctx);
    expect(result.status).toBe("resolved");
    expect(seedCalls).toBe(2);
  });
});

// XOR the known captured plaintext/ciphertext pair to reuse its keystream for
// shorter synthetic payloads. No production crypto or decoder is mocked.
function encryptFixturePayload(payload: LooseJsonValue): string {
  const cipher = Buffer.from(FIXTURE.body, "base64url");
  const known = Buffer.from(
    `mvm1${decryptMovyPayload(FIXTURE.body, FIXTURE.seed, FIXTURE.mediaId)}`,
  );
  const plain = Buffer.from(`mvm1${JSON.stringify(payload)}`);
  if (plain.length > known.length) throw new Error("fixture keystream too short");
  return Buffer.from(plain.map((byte, i) => byte ^ (cipher[i] ?? 0) ^ (known[i] ?? 0))).toString(
    "base64url",
  );
}

test("Movy expands real HLS qualities and preserves manifest-only subtitles", async () => {
  const body = encryptFixturePayload({
    sources: [{ url: "https://cdn.example/master.m3u8", type: "hls", quality: "Auto" }],
    subtitles: [{ file: "https://cdn.example/en.vtt", language: "en" }],
  });
  const ctx = contextReturning((url) => {
    if (url.includes("/seed")) return Response.json({ seed: FIXTURE.seed, ttlMs: 30000 });
    if (url.includes("/miami/sources")) return new Response(body);
    if (url.includes("/sources")) return new Response("down", { status: 500 });
    if (url.endsWith("master.m3u8"))
      return new Response(
        '#EXTM3U\n#EXT-X-MEDIA:TYPE=SUBTITLES,GROUP-ID="s",NAME="English",LANGUAGE="en",URI="en.vtt"\n#EXT-X-STREAM-INF:BANDWIDTH=4000000,RESOLUTION=1920x1080,SUBTITLES="s"\n1080.m3u8\n#EXT-X-STREAM-INF:BANDWIDTH=2000000,RESOLUTION=1280x720,SUBTITLES="s"\n720.m3u8\n',
      );
    if (url.endsWith(".m3u8")) return new Response("#EXTM3U\n#EXTINF:5,\nsegment.ts\n");
    return new Response(new Uint8Array(2048));
  });
  const result = await movyProviderModule.resolve(MOVIE_INPUT, ctx);
  expect(result.status).toBe("resolved");
  expect(result.streams.map((s) => s.qualityLabel)).toEqual(["1080p", "720p"]);
  expect(result.streams.map((s) => s.url)).toEqual([
    "https://cdn.example/1080.m3u8",
    "https://cdn.example/720.m3u8",
  ]);
  expect(result.subtitles.map((s) => s.url)).toEqual(["https://cdn.example/en.vtt"]);
});

test("Movy drops refused qualities and ships the verified alternative", async () => {
  const lowUrl = "https://low.example/720.mp4";
  const highUrls = [
    "https://high-a.example/2160.mp4",
    "https://high-b.example/1440.mp4",
    "https://high-c.example/1080.mp4",
  ];
  const body = encryptFixturePayload({
    sources: [
      { url: lowUrl, type: "mp4", quality: "720p" },
      { url: highUrls[0], type: "mp4", quality: "2160p" },
      { url: highUrls[1], type: "mp4", quality: "1440p" },
      { url: highUrls[2], type: "mp4", quality: "1080p" },
    ],
  });
  const ctx = contextReturning((url) => {
    if (url.includes("/seed")) return Response.json({ seed: FIXTURE.seed, ttlMs: 30000 });
    if (url.includes("/miami/sources")) return new Response(body);
    if (url.includes("/sources")) return new Response("down", { status: 500 });
    if (highUrls.includes(url)) return new Response("forbidden", { status: 403 });
    if (url === lowUrl) {
      return new Response(null, {
        status: 200,
        headers: { "content-type": "video/mp4", "content-length": "1024" },
      });
    }
    return new Response("not found", { status: 404 });
  });

  const result = await movyProviderModule.resolve(
    { ...MOVIE_INPUT, startupPriority: "quality-first" },
    ctx,
  );

  expect(result.status).toBe("resolved");
  const selected = result.streams.find((stream) => stream.id === result.selectedStreamId);
  expect(selected?.url).toBe(lowUrl);
  expect(result.streams.map((stream) => stream.url)).toEqual([lowUrl]);
});

test("Movy checks the stream it plays once, and asks for subtitles once", async () => {
  const requests: string[] = [];
  const best = "https://cdn.example/1080.mp4";
  const body = encryptFixturePayload({
    sources: [
      { url: "https://cdn.example/360.mp4", type: "mp4", quality: "360p" },
      { url: best, type: "mp4", quality: "1080p" },
    ],
  });
  const ctx = contextReturning((url) => {
    requests.push(new URL(url).host + new URL(url).pathname);
    if (url.includes("/seed")) return Response.json({ seed: FIXTURE.seed, ttlMs: 30000 });
    if (url.includes("/sources")) return new Response(body);
    if (url.includes("sub.vdrk.site"))
      return Response.json([{ label: "English", file: "https://sub.example/en.vtt" }]);
    return new Response(null, {
      status: 200,
      headers: { "content-type": "video/mp4", "content-length": "1024" },
    });
  });

  const result = await movyProviderModule.resolve(MOVIE_INPUT, ctx);

  const selected = result.streams.find((stream) => stream.id === result.selectedStreamId);
  expect(selected?.url).toBe(best);
  expect(requests.filter((path) => path.startsWith("cdn.example"))).toEqual([
    "cdn.example/1080.mp4",
  ]);
  expect(requests.filter((path) => path.startsWith("sub."))).toHaveLength(1);
  expect(result.subtitles).toMatchObject([{ language: "en", sourceId: selected?.sourceId }]);
});

test("Movy moves on to the next lane without quarantining when a lane's HLS probe times out", async () => {
  const slowBody = encryptFixturePayload({
    sources: [{ url: "https://slow.example/master.m3u8", type: "hls", quality: "Auto" }],
  });
  const fastBody = encryptFixturePayload({
    sources: [{ url: "https://fast.example/master.m3u8", type: "hls", quality: "Auto" }],
  });
  const recordedFailures: string[] = [];
  const ctx: ProviderRuntimeContext = {
    providerId: "movy",
    now: () => "2026-12-29T00:00:00.000Z",
    endpointHealth: {
      shouldTry: () => true,
      recordSuccess: () => {},
      recordFailure: (_p, endpoint, failureClass) => {
        recordedFailures.push(`${endpoint}:${failureClass}`);
      },
    },
    fetch: {
      runtime: "direct-http",
      fetch: async (url: string | URL | Request) => {
        const href = String(url);
        if (href.includes("/seed")) return Response.json({ seed: FIXTURE.seed, ttlMs: 30000 });
        if (href.includes("/boise/sources")) return new Response(slowBody);
        if (href.includes("/seattle/sources")) return new Response(fastBody);
        if (href.includes("/sources")) return new Response("down", { status: 500 });
        if (href.endsWith("master.m3u8")) {
          return new Response(
            "#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=4000000,RESOLUTION=1920x1080\n1080.m3u8\n",
          );
        }
        if (href.endsWith("1080.m3u8")) {
          return new Response("#EXTM3U\n#EXTINF:4,\nsegment.ts\n");
        }
        if (href.startsWith("https://slow.example/")) {
          throw new DOMException("The operation timed out.", "TimeoutError");
        }
        return new Response(new Uint8Array(2048), {
          status: 206,
          headers: { "content-range": "bytes 0-2047/2048" },
        });
      },
    } as ProviderRuntimeContext["fetch"],
  };

  const result = await movyProviderModule.resolve(MOVIE_INPUT, ctx);
  expect(result.status).toBe("resolved");
  expect(result.streamReachabilityVerified).toBe(true);
  const selected = result.streams.find((stream) => stream.id === result.selectedStreamId);
  expect(selected?.url).toBe("https://fast.example/1080.m3u8");
  expect(selected?.sourceId).toBe("source:movy:seattle");
  expect(recordedFailures.some((entry) => entry.startsWith("boise:candidate-blocked"))).toBe(false);
});

test("Movy moves on to the next lane when a lane's stream probe times out", async () => {
  const timeoutBody = encryptFixturePayload({
    sources: [{ url: "https://hung.example/video.mp4", type: "mp4", quality: "1080p" }],
  });
  const okBody = encryptFixturePayload({
    sources: [{ url: "https://ok.example/video.mp4", type: "mp4", quality: "1080p" }],
  });
  const ctx = contextReturning((url) => {
    if (url.includes("/seed")) return Response.json({ seed: FIXTURE.seed, ttlMs: 30000 });
    if (url.includes("/boise/sources")) return new Response(timeoutBody);
    if (url.includes("/seattle/sources")) return new Response(okBody);
    if (url.includes("/sources")) return new Response("down", { status: 500 });
    if (url.startsWith("https://hung.example/")) {
      throw new DOMException("The operation timed out.", "TimeoutError");
    }
    return new Response(null, {
      status: 200,
      headers: { "content-type": "video/mp4", "content-length": "1024" },
    });
  });

  const result = await movyProviderModule.resolve(MOVIE_INPUT, ctx);
  expect(result.status).toBe("resolved");
  const selected = result.streams.find((stream) => stream.id === result.selectedStreamId);
  expect(selected?.url).toBe("https://ok.example/video.mp4");
  expect(selected?.sourceId).toBe("source:movy:seattle");
});

test("Movy keeps the verified lower quality when the preferred quality times out", async () => {
  const body = encryptFixturePayload({
    sources: [
      { url: "https://slow.example/1080.mp4", type: "mp4", quality: "1080p" },
      { url: "https://fast.example/720.mp4", type: "mp4", quality: "720p" },
    ],
  });
  const ctx = contextReturning((url) => {
    if (url.includes("/seed")) return Response.json({ seed: FIXTURE.seed, ttlMs: 30000 });
    if (url.includes("/sources")) return new Response(body);
    if (url.includes("slow.example")) throw new DOMException("timeout", "TimeoutError");
    return new Response(null, {
      headers: { "content-type": "video/mp4", "content-length": "1024" },
    });
  });
  const result = await movyProviderModule.resolve(
    { ...MOVIE_INPUT, startupPriority: "quality-first" },
    ctx,
  );
  expect(result.streams.find((s) => s.id === result.selectedStreamId)?.url).toBe(
    "https://fast.example/720.mp4",
  );
});

test("Movy stops the cycle after a seed HTTP 429 and classifies it as rate-limited", async () => {
  let seedCalls = 0;
  let laneCalls = 0;
  const ctx = contextReturning((url) => {
    if (url.includes("/seed")) {
      seedCalls += 1;
      return new Response("too many requests", { status: 429 });
    }
    laneCalls += 1;
    return new Response("should not be called", { status: 500 });
  });
  const result = await movyProviderModule.resolve(MOVIE_INPUT, ctx);
  expect(result.status).toBe("exhausted");
  expect(result.failures[0]).toMatchObject({ code: "rate-limited", retryable: true });
  expect(seedCalls).toBe(1);
  expect(laneCalls).toBe(0);
});

test("Movy treats missing-stream lane messages as non-retryable not-found", async () => {
  const ctx = contextReturning((url) => {
    if (url.includes("/seed")) return Response.json({ seed: FIXTURE.seed, ttlMs: 30_000 });
    return new Response(
      JSON.stringify({ message: "No streams available for the requested content (S8E3)" }),
      { status: 500 },
    );
  });
  const result = await movyProviderModule.resolve(MOVIE_INPUT, ctx);
  expect(result.status).toBe("exhausted");
  expect(result.failures.every((f) => f.code === "not-found" && !f.retryable)).toBe(true);
});

test("coalesceMovySeedFetch shares a single in-flight seed request", async () => {
  let calls = 0;
  const fetcher = async () => {
    calls += 1;
    return FIXTURE.seed;
  };
  const context = contextReturning(() => new Response());
  const [a, b, other] = await Promise.all([
    coalesceMovySeedFetch(context, "k", fetcher),
    coalesceMovySeedFetch(context, "k", fetcher),
    coalesceMovySeedFetch({ ...context }, "k", async () => "separate"),
  ]);
  expect(other).toBe("separate");
  expect(a).toBe(FIXTURE.seed);
  expect(b).toBe(FIXTURE.seed);
  expect(calls).toBe(1);
});

test("a losing Movy lane detaches without cancelling a sibling's lookup", async () => {
  const ctx = contextReturning(() => new Response());
  const stop = new AbortController();
  const pending = Promise.withResolvers<string>();
  let upstream: AbortSignal | undefined;
  const start = (signal: AbortSignal) => {
    upstream = signal;
    return pending.promise;
  };
  const first = coalesceMovySeedFetch(ctx, "shared", start, stop.signal);
  const second = coalesceMovySeedFetch(ctx, "shared", start);
  stop.abort();
  expect(upstream?.aborted).toBe(false);
  pending.resolve("result");
  await expect(first).rejects.toThrow();
  expect(await second).toBe("result");
});

test("Movy prioritizes portland and phoenix ahead of paris and miami", () => {
  expect(MOVY_LANES.indexOf("portland")).toBeLessThan(MOVY_LANES.indexOf("paris"));
  expect(MOVY_LANES.indexOf("phoenix")).toBeLessThan(MOVY_LANES.indexOf("miami"));
});

test.skipIf(process.platform === "win32")(
  "Movy uses local curl on the first request and fetch when the wrapper is absent",
  async () => {
    const dir = mkdtempSync(join(tmpdir(), "movy-transport-"));
    const savedPath = process.env.PATH;
    let calls = 0;
    const context: ProviderRuntimeContext = {
      ...TEST_CONTEXT,
      fetch: {
        runtime: "direct-http",
        resolvesLocally: () => true,
        fetch: async () => {
          calls++;
          return new Response("fetch");
        },
      },
    };
    const request = () => movyApiFetch(context, "https://movy.invalid/seed", {});
    try {
      process.env.PATH = dir;
      expect(await (await request()).text()).toBe("fetch");
      const bin = join(dir, "bin");
      mkdirSync(bin);
      writeFileSync(
        join(bin, "curl_chrome151"),
        "#!/bin/sh\nprintf 'curl\\n__MOVY_HTTP_STATUS__:200'\n",
        { mode: 0o755 },
      );
      process.env.PATH = bin;
      expect(await (await request()).text()).toBe("curl");
      expect(calls).toBe(1);
    } finally {
      process.env.PATH = savedPath;
      rmSync(dir, { recursive: true, force: true });
    }
  },
);
