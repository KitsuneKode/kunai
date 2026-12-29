import { describe, expect, test } from "bun:test";

import type { ProviderRuntimeContext } from "@kunai/types";

import {
  dropRefusedStreams,
  selectProbedFinalStream,
  selectVerifiedStream,
  verifyCandidateStream,
} from "../src/shared/resolve-gate";

/**
 * The gate exists to make "verified" and "shipped" the same request.
 *
 * Videasy proved why: it probed a stream with `Origin: vidking.net`, got 200,
 * and shipped the identical URL with `Origin: cineby.at`, which the CDN
 * refused. Both halves were individually reasonable; the bug was that they were
 * assembled twice.
 */
function contextRecording(handler: (url: string, init?: RequestInit) => Response): {
  readonly context: ProviderRuntimeContext;
  readonly seen: RequestInit[];
} {
  const seen: RequestInit[] = [];
  const context = {
    fetch: {
      runtime: "direct-http" as const,
      fetch: async (url: string, init?: RequestInit) => {
        seen.push(init ?? {});
        return handler(String(url), init);
      },
    },
  } as unknown as ProviderRuntimeContext;
  return { context, seen };
}

const PLAYLIST = "#EXTM3U\n#EXTINF:4.0,\nsegment-0.ts\n";

describe("verifyCandidateStream", () => {
  test("skips a 200 error page instead of following its text as a segment path", async () => {
    const bad = { url: "https://cdn.example/broken.m3u8" };
    const good = { url: "https://cdn.example/good.m3u8" };
    const { context, seen } = contextRecording((url) => {
      if (url === bad.url) return new Response("<html>Service unavailable</html>");
      if (url === good.url) return new Response(PLAYLIST);
      return new Response(new Uint8Array(2048), { status: 206 });
    });
    const result = await selectVerifiedStream({ streams: [bad, good], context });
    expect(result).toMatchObject({ accepted: true, verified: true, stream: good });
    expect(seen).toHaveLength(3);
  });

  test("probes with the candidate's own headers, verbatim", async () => {
    const { context, seen } = contextRecording((url) =>
      url.endsWith(".m3u8")
        ? new Response(PLAYLIST, { status: 200 })
        : new Response(new Uint8Array(2048), { status: 206 }),
    );

    await verifyCandidateStream({
      stream: {
        url: "https://cdn.example/master.m3u8",
        headers: { referer: "https://site.example/watch", origin: "https://player.example" },
      },
      context,
    });

    expect(seen[0]?.headers).toMatchObject({
      referer: "https://site.example/watch",
      origin: "https://player.example",
    });
  });

  test("accepts a stream whose segment is reachable", async () => {
    const { context } = contextRecording((url) =>
      url.endsWith(".m3u8")
        ? new Response(PLAYLIST, { status: 200 })
        : new Response(new Uint8Array(2048), { status: 206 }),
    );

    const verdict = await verifyCandidateStream({
      stream: { url: "https://cdn.example/master.m3u8", headers: {} },
      context,
    });

    expect(verdict).toMatchObject({ accepted: true, verified: true });
  });

  test("rejects a stream whose segment is definitively refused", async () => {
    const { context } = contextRecording((url) =>
      url.endsWith(".m3u8")
        ? new Response(PLAYLIST, { status: 200 })
        : new Response("domain forbidden", { status: 403 }),
    );

    const verdict = await verifyCandidateStream({
      stream: { url: "https://cdn.example/master.m3u8", headers: {} },
      context,
    });

    expect(verdict.accepted).toBe(false);
    expect(verdict.accepted === false && verdict.reason).toContain("403");
  });

  test("a probe that never reached a verdict is accepted but not verified", async () => {
    // `verified` feeds `streamReachabilityVerified`, and that flag makes later
    // phases skip probing as "provider-attested". Letting a timeout or an
    // inconclusive probe set it promotes an unproven stream to a proven one and
    // switches off the playback preflight that would have caught it.
    const { context } = contextRecording(() => new Response("", { status: 500 }));

    const verdict = await verifyCandidateStream({
      stream: { url: "https://cdn.example/video.mp4", headers: {} },
      context,
    });

    expect(verdict).toMatchObject({ accepted: true, verified: false });
  });

  test("accepts when the refusal is not definitive", async () => {
    const { context } = contextRecording(() => new Response("", { status: 500 }));

    const verdict = await verifyCandidateStream({
      stream: { url: "https://cdn.example/video.mp4", headers: {} },
      context,
    });

    expect(verdict.accepted).toBe(true);
  });

  test("rejects a candidate with no url rather than probing nothing", async () => {
    const { context } = contextRecording(() => new Response("", { status: 200 }));

    const verdict = await verifyCandidateStream({ stream: { url: "  ", headers: {} }, context });

    expect(verdict).toMatchObject({ accepted: false });
  });

  test("denies a private-target stream before any fetch (SSRF guard)", async () => {
    // A provider-supplied URL can name loopback, LAN, or cloud metadata. The
    // deny lives inside the probe path, so the gate must surface it as a
    // refusal without the injected fetch ever firing.
    const { context, seen } = contextRecording(() => new Response("", { status: 200 }));

    for (const url of [
      "http://169.254.169.254/latest/meta-data",
      "http://127.0.0.1:8080/internal",
      "http://10.0.0.4/lan",
      "http://172.16.0.9/lan",
      "http://192.168.1.10/media",
      "http://0.0.0.0/internal",
      "http://[::1]/loopback",
    ]) {
      const verdict = await verifyCandidateStream({ stream: { url, headers: {} }, context });
      expect(verdict.accepted).toBe(false);
      if (verdict.accepted === false) expect(verdict.reason).toContain("blocked stream target");
    }
    expect(seen).toEqual([]);
  });
});

/**
 * A source can offer several qualities, and they do not always share a host. A
 * refused stream is evidence about that stream, so discarding the whole source
 * on the first refusal throws away rungs that might play — the difference
 * between falling back to another server and falling back to another quality on
 * the server that works.
 */
describe("selectVerifiedStream", () => {
  const stream = (id: string, url: string) => ({ id, url, headers: {} });

  test("returns the first stream that verifies", async () => {
    const { context } = contextRecording((url) =>
      url.includes("dead")
        ? new Response("forbidden", { status: 403 })
        : new Response(null, { status: 200 }),
    );

    const result = await selectVerifiedStream({
      streams: [
        stream("a", "https://dead.example/a.mp4"),
        stream("b", "https://live.example/b.mp4"),
      ],
      context,
    });

    expect(result.accepted).toBe(true);
    expect(result.accepted === true && result.stream.id).toBe("b");
  });

  test("rejects only when every stream is refused", async () => {
    const { context } = contextRecording(() => new Response("forbidden", { status: 403 }));

    const result = await selectVerifiedStream({
      streams: [stream("a", "https://a.example/a.mp4"), stream("b", "https://b.example/b.mp4")],
      context,
    });

    expect(result.accepted).toBe(false);
    expect(result.accepted === false && result.reason).toContain("403");
  });

  test("a URL-scoped refusal does not indict the same URL with different request headers", async () => {
    const url = "https://cdn.example/shared.mp4";
    const probedReferers: string[] = [];
    const { context } = contextRecording((target, init) => {
      if (target !== url) return new Response("not found", { status: 404 });
      const referer = new Headers(init?.headers).get("referer") ?? "";
      probedReferers.push(referer);
      if (referer === "https://refused.example/") {
        return new Response("forbidden", { status: 403 });
      }
      return new Response(null, {
        status: 200,
        headers: { "content-type": "video/mp4" },
      });
    });

    const streams = [
      { id: "refused", url, headers: { referer: "https://refused.example/" } },
      { id: "allowed", url, headers: { referer: "https://allowed.example/" } },
    ];
    const result = await selectVerifiedStream({ streams, context });

    expect(result.accepted).toBe(true);
    expect(result.accepted === true && result.stream.id).toBe("allowed");
    expect(probedReferers).toContain("https://refused.example/");
    expect(probedReferers).toContain("https://allowed.example/");
    expect(dropRefusedStreams(streams, result.refusals).map((entry) => entry.id)).toEqual([
      "allowed",
    ]);
  });

  test("probes a sibling URL on the same host after a URL-scoped refusal", async () => {
    // Counted by distinct URL, not by fetch: one probe of a direct stream is
    // itself a HEAD plus a ranged GET, so raw request count measures the
    // probe's internals rather than this walk.
    const probed: string[] = [];
    const { context } = contextRecording((url) => {
      probed.push(url);
      if (url.includes("1080")) return new Response("forbidden", { status: 403 });
      return new Response(null, { status: 200 });
    });

    const streams = [
      stream("a", "https://same.example/1080.mp4"),
      stream("b", "https://same.example/720.mp4"),
      stream("c", "https://same.example/480.mp4"),
    ];
    const result = await selectVerifiedStream({ streams, context });

    expect(result.accepted).toBe(true);
    expect(result.accepted === true && result.stream.id).toBe("b");
    expect(new Set(probed)).toEqual(
      new Set(["https://same.example/1080.mp4", "https://same.example/720.mp4"]),
    );
    expect(dropRefusedStreams(streams, result.refusals).map((entry) => entry.id)).toEqual([
      "b",
      "c",
    ]);
  });

  test("skips sibling URLs after a host-scoped transport refusal", async () => {
    const probed: string[] = [];
    const { context } = contextRecording((url) => {
      probed.push(url);
      if (url.includes("dead.example")) {
        throw new Error("getaddrinfo ENOTFOUND dead.example");
      }
      return new Response(null, { status: 200 });
    });

    const result = await selectVerifiedStream({
      streams: [
        stream("a", "https://dead.example/1080.mp4"),
        stream("b", "https://dead.example/720.mp4"),
        stream("c", "https://live.example/480.mp4"),
      ],
      context,
    });

    expect(result.accepted).toBe(true);
    expect(result.accepted === true && result.stream.id).toBe("c");
    expect(new Set(probed)).toEqual(
      new Set(["https://dead.example/1080.mp4", "https://live.example/480.mp4"]),
    );
  });

  test("host-skipped siblings do not consume the probe budget", async () => {
    const probed: string[] = [];
    const { context } = contextRecording((url) => {
      probed.push(url);
      if (url.includes("dead.example")) {
        throw new Error("getaddrinfo ENOTFOUND dead.example");
      }
      return new Response(null, { status: 200 });
    });

    const result = await selectVerifiedStream({
      streams: [
        stream("a", "https://dead.example/1080.mp4"),
        stream("b", "https://dead.example/720.mp4"),
        stream("c", "https://live.example/480.mp4"),
      ],
      context,
      maxProbes: 2,
    });

    expect(result.accepted).toBe(true);
    expect(result.accepted === true && result.stream.id).toBe("c");
    expect(new Set(probed)).toEqual(
      new Set(["https://dead.example/1080.mp4", "https://live.example/480.mp4"]),
    );
  });

  test("the probe budget stops the walk after actual attempts", async () => {
    const probed: string[] = [];
    const { context } = contextRecording((url) => {
      probed.push(url);
      return new Response("forbidden", { status: 403 });
    });

    const result = await selectVerifiedStream({
      streams: [
        stream("a", "https://a.example/1080.mp4"),
        stream("b", "https://b.example/720.mp4"),
        stream("c", "https://c.example/480.mp4"),
      ],
      context,
      maxProbes: 1,
    });

    expect(result.accepted).toBe(false);
    expect(new Set(probed)).toEqual(new Set(["https://a.example/1080.mp4"]));
  });

  test("a cross-host HLS variant failure does not suppress siblings on the master host", async () => {
    const masterUrl = "https://master.example/master.m3u8";
    const variantHostUrl = "https://dead-variant.example/720.m3u8";
    const siblingUrl = "https://master.example/720.mp4";
    const probed: string[] = [];
    const { context } = contextRecording((url) => {
      probed.push(url);
      if (url === masterUrl) {
        return new Response(
          `#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1000,RESOLUTION=1280x720\n${variantHostUrl}\n`,
          { status: 200 },
        );
      }
      if (url === variantHostUrl) {
        throw new Error("getaddrinfo ENOTFOUND dead-variant.example");
      }
      return new Response(null, {
        status: 200,
        headers: { "content-type": "video/mp4" },
      });
    });

    const streams = [stream("master", masterUrl), stream("sibling", siblingUrl)];
    const result = await selectVerifiedStream({ streams, context });

    expect(result.accepted).toBe(true);
    expect(result.accepted === true && result.stream.id).toBe("sibling");
    expect(probed).toContain(masterUrl);
    expect(probed).toContain(variantHostUrl);
    expect(probed).toContain(siblingUrl);
    expect(dropRefusedStreams(streams, result.refusals).map((entry) => entry.id)).toEqual([
      "sibling",
    ]);
  });

  test("rejects an empty candidate rather than reporting success", async () => {
    const { context } = contextRecording(() => new Response(null, { status: 200 }));

    const result = await selectVerifiedStream({ streams: [], context });

    expect(result.accepted).toBe(false);
  });
});

describe("selectProbedFinalStream", () => {
  const low = { url: "https://a.example/720.m3u8" };
  const high = { url: "https://b.example/1080.m3u8" };
  const probes = async (selected: typeof low, candidateGateVerified: boolean) => {
    const { context, seen } = contextRecording((url) =>
      url.endsWith(".ts") ? new Response("x".repeat(2_048)) : new Response(PLAYLIST),
    );
    const result = await selectProbedFinalStream({
      selected,
      selectableStreams: [high, low],
      candidateGateStream: low,
      candidateGateVerified,
      context,
      maxProbes: 3,
    });
    expect(result).toMatchObject({ accepted: true, stream: selected });
    return seen.length;
  };

  test("does not repeat the proof of the stream the candidate gate just verified", async () => {
    expect(await probes(low, true)).toBe(0);
  });

  test("still probes another stream, or one whose first probe was inconclusive", async () => {
    expect(await probes(high, true)).toBeGreaterThan(0);
    expect(await probes(low, false)).toBeGreaterThan(0);
  });
});

describe("automatic playback measures the same request it verifies", () => {
  const stream = {
    url: "https://cdn.example/s.m3u8",
    headers: { referer: "https://site.example" },
  };
  test("a slow segment is reported without another read or a change to request headers", async () => {
    const samples: boolean[] = [];
    const { context, seen } = contextRecording((url) =>
      url === stream.url
        ? new Response(PLAYLIST)
        : new Response(new Uint8Array(524288), {
            status: 206,
            headers: { "content-range": "bytes 0-524287/4194304" },
          }),
    );
    let clock = 0;
    const result = await verifyCandidateStream({
      stream,
      context: {
        ...context,
        now: () => new Date((clock += 900)).toISOString(),
        onStreamPace: (_, quick) => samples.push(quick),
      },
    });
    expect(result).toEqual({ accepted: true, verified: true });
    expect(samples).toEqual([false]);
    expect(seen).toHaveLength(2);
    expect(new Headers(seen[1]?.headers).get("referer")).toBe(stream.headers.referer);
  });

  test("a still image labelled as a direct video cannot win the race", async () => {
    const image = new Uint8Array(2048);
    image.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const video = new Uint8Array(2048);
    video.set([0, 0, 0, 16, ...new TextEncoder().encode("ftypisom")]);
    const { context, seen } = contextRecording(
      (url) =>
        new Response(url.includes("still") ? image : video, {
          status: 206,
          headers: { "content-type": "video/mp4" },
        }),
    );
    const samples: string[] = [];
    const still = { url: "https://cdn.example/still.mp4", protocol: "mp4" } as const;
    const movie = { url: "https://cdn.example/movie.mp4", protocol: "mp4" } as const;
    const selection = await selectVerifiedStream({
      streams: [still, movie],
      context: {
        ...context,
        now: () => new Date().toISOString(),
        onStreamPace: (url) => samples.push(url),
      },
    });
    expect(selection).toMatchObject({ accepted: true, verified: true, stream: movie });
    expect(samples).toEqual([movie.url]);
    expect(seen).toHaveLength(2);
  });

  test.each([403, 503, 0])(
    "dead or refused video (%i) never qualifies by headers alone",
    async (status) => {
      const { context, seen } = contextRecording((_, init) => {
        if (init?.method === "HEAD") return new Response(null);
        if (!status) throw new Error("socket closed");
        return new Response("no", { status });
      });
      const result = await verifyCandidateStream({
        stream: { url: "https://cdn.example/film.mp4", protocol: "mp4" },
        context: { ...context, now: () => new Date().toISOString(), onStreamPace: () => {} },
      });
      expect(result.accepted).toBe(false);
      expect(seen).toHaveLength(1);
    },
  );
});

test("a cancelled stalled media read releases its body and never reports a quick stream", async () => {
  const started = Promise.withResolvers<void>();
  let closed = false;
  const signal = new AbortController();
  const { context } = contextRecording(
    () =>
      new Response(
        new ReadableStream({
          pull() {
            started.resolve();
          },
          cancel() {
            closed = true;
          },
        }),
      ),
  );
  const verdict = verifyCandidateStream({
    context: {
      ...context,
      now: () => new Date().toISOString(),
      onStreamPace: () => {
        throw new Error("cancelled sample");
      },
    },
    stream: { url: "https://cdn.example/movie.mp4", protocol: "mp4" },
    signal: signal.signal,
  });
  await started.promise;
  signal.abort();
  for (let n = 0; n < 10; n++) await Promise.resolve();
  expect(closed).toBe(true);
  expect((await verdict).accepted).toBe(false);
});

test("a server capping each file range at 32 KiB cannot win on a slow partial sample", async () => {
  const { context } = contextRecording(
    () =>
      new Response(new Uint8Array(32 * 1024), {
        status: 206,
        headers: { "content-type": "video/mp4", "content-range": "bytes 0-32767/100000000" },
      }),
  );
  const samples: boolean[] = [];
  let clock = 0;
  const verdict = await verifyCandidateStream({
    stream: { url: "https://cdn.example/movie.mp4", protocol: "mp4" },
    context: {
      ...context,
      now: () => new Date((clock += 400)).toISOString(),
      onStreamPace: (_, quick) => samples.push(quick),
    },
  });
  expect(verdict).toEqual({ accepted: true, verified: true });
  expect(samples).toEqual([false]);
});
