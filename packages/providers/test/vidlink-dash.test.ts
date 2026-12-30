import { describe, expect, test } from "bun:test";

import type {
  EndpointHealthPort,
  ProviderResolveInput,
  ProviderRuntimeContext,
} from "@kunai/types";

import {
  clearVidlinkEncDecCacheForTest,
  mergeVidlinkStreamHeaders,
  parseVidlinkRetryAfterMs,
  resolveVidlinkDirect,
  setVidlinkRetrySleepForTest,
} from "../src/vidlink/direct";

const COOKIE = "CloudFront-Policy=abc;CloudFront-Signature=def;CloudFront-Key-Pair-Id=ghi";

function buildContext(
  onRequest?: (url: string, init: RequestInit) => void,
  options: {
    endpointHealth?: EndpointHealthPort;
    /** Status override per host substring; defaults to the happy-path stub. */
    statuses?: Record<string, number>;
  } = {},
) {
  const fetchImpl = async (url: string, init: RequestInit = {}) => {
    onRequest?.(url, init);
    for (const [host, status] of Object.entries(options.statuses ?? {})) {
      if (url.includes(host)) {
        return new Response(`HTTP ${status}`, { status });
      }
    }
    onRequest?.(url, init);
    if (url.includes("enc-dec.app")) {
      return new Response(JSON.stringify({ result: "ENCRYPTED" }), { status: 200 });
    }
    if (url.includes("vidlink.pro/api/b")) {
      return new Response(
        JSON.stringify({
          stream: {
            type: "dash",
            playlist: "https://sacdn.hakunaymatata.com/dash/x_1080_h265/index_web.mpd",
            playlistHeaders: { Cookie: COOKIE },
            requiresProxy: true,
            playbackMetadata: {
              format: "DASH",
              codecName: "hevc",
              resolutions: ["480", "1080", "720"],
            },
            captions: [{ url: "https://cacdn.example/en.srt", language: "English", type: "srt" }],
          },
        }),
        { status: 200 },
      );
    }
    // Resolve-gate probe on the manifest: 200 only when the cookie rides along.
    const cookie = (init.headers as Record<string, string> | undefined)?.Cookie;
    return new Response(cookie === COOKIE ? '<?xml version="1.0"?><MPD/>' : "denied", {
      status: cookie === COOKIE ? 200 : 403,
    });
  };
  return {
    providerId: "vidlink",
    now: () => new Date().toISOString(),
    fetch: { runtime: "direct-http", fetch: fetchImpl },
    endpointHealth: options.endpointHealth,
  } as unknown as ProviderRuntimeContext;
}

function recordingEndpointHealth(quarantined: readonly string[] = []) {
  const failures: Array<{ endpoint: string; class: string; titleId?: string }> = [];
  const successes: string[] = [];
  const port: EndpointHealthPort = {
    shouldTry: (_providerId, endpoint) => !quarantined.includes(endpoint),
    recordFailure: (_providerId, endpoint, info) => {
      failures.push({ endpoint, class: info.class, titleId: info.titleId });
    },
    recordSuccess: (_providerId, endpoint) => {
      successes.push(endpoint);
    },
  };
  return { port, failures, successes };
}

const HLS_MASTER = `#EXTM3U
#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="aud",NAME="English",LANGUAGE="en",DEFAULT=YES
#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="aud",NAME="日本語",LANGUAGE="ja"
#EXT-X-MEDIA:TYPE=SUBTITLES,GROUP-ID="subs",NAME="English",LANGUAGE="en",URI="subs/en.m3u8"
#EXT-X-MEDIA:TYPE=SUBTITLES,GROUP-ID="subs",NAME="Español",LANGUAGE="es",URI="subs/es.m3u8"
#EXT-X-STREAM-INF:BANDWIDTH=1400000,RESOLUTION=1280x720,AUDIO="aud",SUBTITLES="subs"
720p.m3u8
#EXT-X-STREAM-INF:BANDWIDTH=2800000,RESOLUTION=1920x1080,AUDIO="aud",SUBTITLES="subs"
1080p.m3u8
`;

function buildHlsContext(onRequest?: (url: string) => void) {
  const fetchImpl = async (url: string) => {
    onRequest?.(url);
    if (url.includes("enc-dec.app")) {
      return new Response(JSON.stringify({ result: "ENCRYPTED" }), { status: 200 });
    }
    if (url.includes("vidlink.pro/api/b")) {
      return new Response(
        JSON.stringify({
          stream: {
            type: "hls",
            playlist: "https://cdn.example/master.m3u8",
            captions: [],
          },
        }),
        { status: 200 },
      );
    }
    if (url.endsWith("master.m3u8")) {
      return new Response(HLS_MASTER, { status: 200 });
    }
    if (url.endsWith(".m3u8")) {
      // Variant media playlist — the stream health check needs real segment rows.
      return new Response("#EXTM3U\n#EXTINF:4,\nseg0.ts\n", { status: 200 });
    }
    // Segment probe: reachability requires ≥ HLS_SEGMENT_PROBE_MIN_BYTES (1 KiB).
    return new Response(new Uint8Array(2048), {
      status: 200,
      headers: { "content-type": "video/mp2t" },
    });
  };
  return {
    providerId: "vidlink",
    now: () => new Date().toISOString(),
    fetch: { runtime: "direct-http", fetch: fetchImpl },
  } as unknown as ProviderRuntimeContext;
}

const INPUT = {
  mediaKind: "movie",
  title: { id: "tmdb:27205", title: "Inception", tmdbId: 27205 },
  allowedRuntimes: ["direct-http"],
  qualityPreference: "best",
  startupPriority: "balanced",
} as unknown as ProviderResolveInput;

describe("vidlink DASH delivery", () => {
  test("asks for the webkit playback environment", async () => {
    const seen: Record<string, RequestInit> = {};
    await resolveVidlinkDirect(
      INPUT,
      buildContext((url, init) => {
        if (url.includes("vidlink.pro/api/b")) seen.api = init;
      }),
    );

    const headers = seen.api?.headers as Record<string, string>;
    // Without this VidLink returns proxy-locked MP4s that answer 429 to any CLI.
    expect(headers["x-playback-environment"]).toBe("webkit");
  });

  test("carries the CloudFront cookie onto the stream, so gate and mpv both pass", async () => {
    const result = await resolveVidlinkDirect(INPUT, buildContext());

    expect(result.status).toBe("resolved");
    const stream = result.streams[0];
    expect(stream?.url).toContain(".mpd");
    expect(stream?.protocol).toBe("dash");
    expect(stream?.headers?.Cookie).toBe(COOKIE);
  });

  test("keeps adaptive DASH as one Auto choice without pretending to select a representation", async () => {
    const result = await resolveVidlinkDirect(INPUT, buildContext());
    expect(result.streams).toHaveLength(1);
    expect(result.streams[0]?.qualityLabel).toBe("auto");
    expect(result.streams[0]?.url).not.toContain("#");
  });

  test("keeps the provider's subtitle inventory", async () => {
    const result = await resolveVidlinkDirect(INPUT, buildContext());
    expect(result.subtitles.length).toBe(1);
    expect(result.subtitles[0]?.language).toBe("en");
  });

  test("master-manifest renditions feed audioLanguages and subtitle inventory (#189)", async () => {
    const result = await resolveVidlinkDirect(INPUT, buildHlsContext());

    expect(result.status).toBe("resolved");
    expect(result.streams.map((stream) => stream.qualityLabel)).toEqual(
      expect.arrayContaining(["1080p", "720p"]),
    );
    for (const stream of result.streams) {
      expect(stream.audioLanguages).toEqual(expect.arrayContaining(["en", "ja"]));
    }
    const subUrls = result.subtitles.map((subtitle) => subtitle.url);
    expect(subUrls).toEqual(
      expect.arrayContaining([
        "https://cdn.example/subs/en.m3u8",
        "https://cdn.example/subs/es.m3u8",
      ]),
    );
  });

  test("a dead HLS master host drops the row instead of emitting a corpse auto stream", async () => {
    const base = buildHlsContext();
    const inner = (base.fetch as { fetch: (url: string) => Promise<Response> }).fetch;
    const ctx = {
      ...base,
      fetch: {
        runtime: "direct-http",
        fetch: (url: string) =>
          url.endsWith("master.m3u8")
            ? Promise.resolve(new Response("dead", { status: 503 }))
            : inner(url),
      },
    } as unknown as ProviderRuntimeContext;

    const result = await resolveVidlinkDirect(INPUT, ctx);
    expect(result.streams.every((stream) => !stream.url?.includes("master.m3u8"))).toBe(true);
  });
});

// encDecCache is module-level and keyed on tmdbId — enc-dec tests each need a
// fresh id or they resolve from the happy-path cache without a request.
const INPUT_ENC_DEC = {
  ...INPUT,
  title: { id: "tmdb:998877", title: "Cache Buster", tmdbId: 998877 },
} as unknown as ProviderResolveInput;
const INPUT_ENC_DEC_2 = {
  ...INPUT,
  title: { id: "tmdb:998878", title: "Cache Buster 2", tmdbId: 998878 },
} as unknown as ProviderResolveInput;

describe("vidlink endpoint health", () => {
  test("classifies a 429 as rate-limited and records a transient failure", async () => {
    const health = recordingEndpointHealth();
    const result = await resolveVidlinkDirect(
      INPUT,
      buildContext(undefined, {
        endpointHealth: health.port,
        statuses: { "vidlink.pro/api/b": 429 },
      }),
    );

    expect(result.status).toBe("exhausted");
    expect(result.failures[0]?.code).toBe("rate-limited");
    expect(result.failures[0]?.retryable).toBe(true);
    expect(
      health.failures.some((f) => f.endpoint === "vidlink.pro" && f.class === "transient"),
    ).toBe(true);
    expect(health.failures[0]?.titleId).toBe("tmdb:27205");
  });

  test("classifies a 403 as blocked", async () => {
    const health = recordingEndpointHealth();
    const result = await resolveVidlinkDirect(
      INPUT,
      buildContext(undefined, {
        endpointHealth: health.port,
        statuses: { "vidlink.pro/api/b": 403 },
      }),
    );

    expect(result.status).toBe("exhausted");
    expect(result.failures[0]?.code).toBe("blocked");
    expect(result.failures[0]?.retryable).toBe(false);
  });

  test("a 404 is title-shaped, not health evidence: no endpoint failure is recorded", async () => {
    const health = recordingEndpointHealth();
    const result = await resolveVidlinkDirect(
      INPUT,
      buildContext(undefined, {
        endpointHealth: health.port,
        statuses: { "vidlink.pro/api/b": 404 },
      }),
    );

    expect(result.status).toBe("exhausted");
    expect(result.failures[0]?.code).toBe("not-found");
    expect(health.failures.filter((f) => f.endpoint === "vidlink.pro")).toHaveLength(0);
  });

  test("records a server-error class for a persistent 5xx on enc-dec.app", async () => {
    const health = recordingEndpointHealth();
    const result = await resolveVidlinkDirect(
      INPUT_ENC_DEC,
      buildContext(undefined, {
        endpointHealth: health.port,
        statuses: { "enc-dec.app": 500 },
      }),
    );

    expect(result.status).toBe("exhausted");
    expect(result.failures[0]?.code).toBe("provider-unavailable");
    const recorded = health.failures.filter((f) => f.endpoint === "enc-dec.app");
    expect(recorded.length).toBeGreaterThan(0);
    expect(recorded.every((f) => f.class === "server-error")).toBe(true);
  });

  test("skips enc-dec.app entirely while it is quarantined", async () => {
    const health = recordingEndpointHealth(["enc-dec.app"]);
    const requestedUrls: string[] = [];
    const result = await resolveVidlinkDirect(
      INPUT_ENC_DEC_2,
      buildContext((url) => requestedUrls.push(url), { endpointHealth: health.port }),
    );

    expect(result.status).toBe("exhausted");
    expect(result.failures[0]?.code).toBe("provider-unavailable");
    expect(requestedUrls.some((u) => u.includes("enc-dec.app"))).toBe(false);
    expect(requestedUrls.some((u) => u.includes("vidlink.pro/api/b"))).toBe(false);
  });

  test("records success on a healthy resolve", async () => {
    const health = recordingEndpointHealth();
    const result = await resolveVidlinkDirect(
      INPUT_ENC_DEC,
      buildContext(undefined, { endpointHealth: health.port }),
    );

    expect(result.status).toBe("resolved");
    expect(health.successes).toContain("enc-dec.app");
    expect(health.successes).toContain("vidlink.pro");
    expect(health.failures).toHaveLength(0);
  });
});

describe("vidlink enc-dec persistent cache (#205)", () => {
  test("writes the encrypted id to the port on fetch", async () => {
    clearVidlinkEncDecCacheForTest();
    const writes: string[] = [];
    const ctx = {
      ...buildContext(),
      cache: {
        read: async <T>(): Promise<T | null> => null,
        write: async (ns: string, key: string) => {
          writes.push(`${ns}:${key}`);
        },
      },
    } as unknown as ProviderRuntimeContext;
    const result = await resolveVidlinkDirect(INPUT, ctx);
    expect(result.status).toBe("resolved");
    expect(writes).toContain("vidlink:enc-dec:27205");
  });

  test("a port hit serves the id without touching enc-dec.app", async () => {
    clearVidlinkEncDecCacheForTest();
    const ctx = {
      ...buildContext((url) => {
        if (url.includes("enc-dec.app")) throw new Error("enc-dec must not be called");
      }),
      cache: {
        read: async <T>(ns: string, key: string): Promise<T | null> =>
          (ns === "vidlink:enc-dec" && key === "27205" ? "SEEDED" : null) as T,
        write: async () => {},
      },
    } as unknown as ProviderRuntimeContext;
    const result = await resolveVidlinkDirect(INPUT, ctx);
    expect(result.status).toBe("resolved");
  });

  test("a 200 with a null body is no source, not a crash", async () => {
    // What VidLink actually answers for every title while its backend has
    // nothing (2026-09-12). Reading `.stream` off it threw `null is not an
    // object`, so the lane reported an internal error instead of stepping aside.
    const context = {
      providerId: "vidlink",
      now: () => new Date().toISOString(),
      fetch: {
        runtime: "direct-http",
        fetch: async (url: string) =>
          url.includes("enc-dec.app")
            ? new Response(JSON.stringify({ result: "ENCRYPTED" }), { status: 200 })
            : new Response("null", {
                status: 200,
                headers: { "content-type": "application/json" },
              }),
      },
      // SAFETY: partial ProviderRuntimeContext stub — only providerId/now/fetch are read by resolveVidlinkDirect.
    } as never;

    const result = await resolveVidlinkDirect(INPUT, context);

    expect(result.status).toBe("exhausted");
    expect(result.streams).toEqual([]);
    expect(result.failures.map((failure) => failure.message).join(" ")).not.toContain(
      "is not an object",
    );
  });
});

describe("vidlink 429 backoff", () => {
  test("parseVidlinkRetryAfterMs preserves server windows and handles invalid values", () => {
    expect(parseVidlinkRetryAfterMs("2")).toBe(2000);
    expect(parseVidlinkRetryAfterMs("0")).toBe(0);
    expect(parseVidlinkRetryAfterMs(null)).toBe(0);
    expect(parseVidlinkRetryAfterMs("   ")).toBe(0);
    expect(parseVidlinkRetryAfterMs("garbage")).toBe(0);
    expect(parseVidlinkRetryAfterMs("120")).toBe(120_000);
    const now = Date.UTC(2026, 9, 15);
    expect(parseVidlinkRetryAfterMs(new Date(now + 3_000).toUTCString(), now)).toBe(3_000);
    expect(parseVidlinkRetryAfterMs(new Date(now - 3_000).toUTCString(), now)).toBe(0);
  });

  test("a 429 with Retry-After waits out the window before quarantining/retrying", async () => {
    const calls: Array<{ kind: string; ms?: number; endpoint?: string; cls?: string }> = [];
    setVidlinkRetrySleepForTest(async (ms: number) => {
      calls.push({ kind: "sleep", ms });
    });
    try {
      let apiAttempts = 0;
      const ctx: ProviderRuntimeContext = {
        providerId: "vidlink",
        now: () => new Date().toISOString(),
        fetch: {
          runtime: "direct-http",
          fetch: async (url) => {
            const target = String(url);
            if (target.includes("enc-dec.app")) {
              return new Response(JSON.stringify({ result: "ENCRYPTED429" }), { status: 200 });
            }
            if (target.includes("vidlink.pro/api/b")) {
              apiAttempts += 1;
              if (apiAttempts === 1) {
                return new Response("slow down", {
                  status: 429,
                  headers: { "Retry-After": "2" },
                });
              }
              return new Response(
                JSON.stringify({
                  stream: {
                    type: "dash",
                    playlist: "https://sacdn.example/x/index.mpd",
                    playbackMetadata: { resolutions: ["1080"] },
                    captions: [],
                  },
                }),
                { status: 200 },
              );
            }
            return new Response("ok", { status: 200 });
          },
        },
        endpointHealth: {
          shouldTry: () => true,
          recordFailure: (_providerId, endpoint, info) => {
            calls.push({ kind: "record", endpoint, cls: info.class });
          },
          recordSuccess: () => {},
        },
      };
      const input: ProviderResolveInput = {
        ...INPUT,
        title: { id: "tmdb:910001", kind: "movie", title: "Backoff", tmdbId: "910001" },
      };

      const result = await resolveVidlinkDirect(input, ctx);

      // The retry lands after the cooldown instead of inside it, so it succeeds.
      expect(apiAttempts).toBe(2);
      expect(result.status).toBe("resolved");
      expect(result.streams[0]?.qualityLabel).toBe("auto");
      // The header is respected BEFORE the quarantine evidence is recorded.
      const sleepIndex = calls.findIndex((call) => call.kind === "sleep");
      const recordIndex = calls.findIndex((call) => call.kind === "record");
      expect(calls[sleepIndex]?.ms).toBe(2000);
      expect(recordIndex).toBeGreaterThan(sleepIndex);
      expect(calls[recordIndex]?.endpoint).toBe("vidlink.pro");
      expect(calls[recordIndex]?.cls).toBe("transient");
    } finally {
      setVidlinkRetrySleepForTest(null);
    }
  });

  test.each(["enc-dec.app", "vidlink.pro/api/b"])(
    "a throttle window longer than the fast startup budget from %s yields to fallback without retrying early",
    async (throttledHost) => {
      clearVidlinkEncDecCacheForTest();
      let throttledRequests = 0;
      const sleeps: number[] = [];
      const disposed: string[] = [];
      setVidlinkRetrySleepForTest(async (ms) => {
        sleeps.push(ms);
      });
      try {
        const context: ProviderRuntimeContext = {
          providerId: "vidlink",
          now: () => new Date().toISOString(),
          fetch: {
            runtime: "direct-http",
            fetch: async (url) => {
              const target = String(url);
              if (target.includes(throttledHost)) {
                throttledRequests += 1;
                return new Response(
                  new ReadableStream({
                    cancel: () => {
                      disposed.push(throttledHost);
                    },
                  }),
                  { status: 429, headers: { "retry-after": "7" } },
                );
              }
              return new Response(JSON.stringify({ result: "THROTTLED" }), { status: 200 });
            },
          },
        };
        const result = await resolveVidlinkDirect({ ...INPUT, startupPriority: "fast" }, context);
        expect(result.status).toBe("exhausted");
        expect(result.failures[0]?.code).toBe("rate-limited");
        expect(throttledRequests).toBe(1);
        expect(sleeps).toEqual([]);
        expect(disposed).toEqual([throttledHost]);
      } finally {
        setVidlinkRetrySleepForTest(null);
      }
    },
  );

  test("a persistent 429 without Retry-After spaces retries and still exhausts", async () => {
    const sleeps: number[] = [];
    setVidlinkRetrySleepForTest(async (ms: number) => {
      sleeps.push(ms);
    });
    try {
      let apiAttempts = 0;
      const ctx: ProviderRuntimeContext = {
        providerId: "vidlink",
        now: () => new Date().toISOString(),
        fetch: {
          runtime: "direct-http",
          fetch: async (url) => {
            const target = String(url);
            if (target.includes("enc-dec.app")) {
              return new Response(JSON.stringify({ result: "ENCRYPTED429B" }), { status: 200 });
            }
            if (target.includes("vidlink.pro/api/b")) {
              apiAttempts += 1;
              return new Response("slow down", { status: 429 });
            }
            return new Response("ok", { status: 200 });
          },
        },
      };
      const input: ProviderResolveInput = {
        ...INPUT,
        title: { id: "tmdb:910002", kind: "movie", title: "Backoff Persistent", tmdbId: "910002" },
      };

      const result = await resolveVidlinkDirect(input, ctx);

      expect(apiAttempts).toBe(2);
      expect(result.status).toBe("exhausted");
      expect(result.failures[0]?.code).toBe("rate-limited");
      expect(sleeps).toEqual([500]);
    } finally {
      setVidlinkRetrySleepForTest(null);
    }
  });
});

describe("mergeVidlinkStreamHeaders", () => {
  test("upstream title-case headers override lowercase defaults without duplicates", () => {
    const merged = mergeVidlinkStreamHeaders({
      playlistHeaders: {
        Cookie: COOKIE,
        Referer: "https://cdn-referer.example/",
        Origin: "https://cdn-referer.example",
      },
      headers: {
        "User-Agent": "CustomUA/1.0",
      },
    });

    expect(merged).toEqual({
      Referer: "https://cdn-referer.example/",
      Origin: "https://cdn-referer.example",
      "User-Agent": "CustomUA/1.0",
      Cookie: COOKIE,
    });
    expect("referer" in merged).toBe(false);
    expect("origin" in merged).toBe(false);
    expect("user-agent" in merged).toBe(false);
  });

  test("stream.headers overrides playlistHeaders case-insensitively", () => {
    const merged = mergeVidlinkStreamHeaders({
      playlistHeaders: { Referer: "https://playlist.example/", Cookie: COOKIE },
      headers: { referer: "https://override.example/" },
    });

    expect(merged.referer).toBe("https://override.example/");
    expect("Referer" in merged).toBe(false);
    expect(merged.Cookie).toBe(COOKIE);
  });
});

test("a quarantined VidLink catalog skips even a cold upstream lookup", async () => {
  clearVidlinkEncDecCacheForTest();
  const health = recordingEndpointHealth(["vidlink.pro"]);
  const seen: string[] = [];
  const result = await resolveVidlinkDirect(
    INPUT,
    buildContext((url) => seen.push(url), { endpointHealth: health.port }),
  );
  expect(result.failures[0]?.code).toBe("provider-unavailable");
  expect(seen).toHaveLength(0);
  expect(health.failures).toHaveLength(0);
});

test("cancellation during a VidLink lookup stops retries without penalizing the host", async () => {
  clearVidlinkEncDecCacheForTest();
  const controller = new AbortController();
  const health = recordingEndpointHealth();
  let calls = 0;
  const context = buildContext(
    () => {
      calls++;
      controller.abort();
      controller.signal.throwIfAborted();
    },
    { endpointHealth: health.port },
  );
  const result = await resolveVidlinkDirect(INPUT, { ...context, signal: controller.signal });
  expect(result.failures[0]?.code).toBe("cancelled");
  expect(calls).toBe(1);
  expect(health.failures).toHaveLength(0);
});
