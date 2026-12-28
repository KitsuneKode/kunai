import { describe, expect, test } from "bun:test";

import { HLS_SEGMENT_PROBE_MIN_BYTES } from "../src/shared/hls-manifest";
import {
  fetchGuardedStreamTarget,
  isGuardedPlatformFetch,
  isStreamReachableForPlaybackPreflight,
  isStreamReachableForResolve,
  probeStreamReachability,
  shouldAbortPlaybackForPreflight,
} from "../src/shared/stream-reachability";
import { asMockFetch } from "./support/mock-fetch";

function response(
  status: number,
  body: string | Uint8Array = "",
  headers?: Record<string, string>,
): Response {
  return new Response(body, { status, headers });
}

function mediaBytes(size = HLS_SEGMENT_PROBE_MIN_BYTES): Uint8Array {
  return new Uint8Array(size).fill(0xab);
}

function mp4Box(type: string, ...parts: readonly Uint8Array[]): Uint8Array {
  const payload = Buffer.concat(parts);
  const header = Buffer.alloc(8);
  header.writeUInt32BE(payload.length + 8);
  header.write(type, 4, "ascii");
  return Buffer.concat([header, payload]);
}

function fmp4Segment(withDecodeTime = true, sampleCount = 1): Uint8Array {
  const tfhd = Buffer.alloc(8);
  tfhd.writeUInt32BE(0x020000, 0); // default-base-is-moof
  tfhd.writeUInt32BE(1, 4); // track id
  const trun = Buffer.alloc(12 + sampleCount * 4);
  trun.writeUInt32BE(0x201, 0); // data-offset-present + sample-size-present
  trun.writeUInt32BE(sampleCount, 4);
  for (let index = 0; index < sampleCount; index++) trun.writeUInt32BE(1, 12 + index * 4);
  const fragmentParts = [mp4Box("tfhd", tfhd)];
  if (withDecodeTime) fragmentParts.push(mp4Box("tfdt", Buffer.alloc(8)));
  fragmentParts.push(mp4Box("trun", trun));
  const fragment = mp4Box(
    "moof",
    mp4Box("mfhd", Buffer.alloc(8)),
    mp4Box("traf", ...fragmentParts),
  );
  trun.writeInt32BE(fragment.length + 8, 8);
  const finalized = mp4Box(
    "moof",
    mp4Box("mfhd", Buffer.alloc(8)),
    mp4Box(
      "traf",
      mp4Box("tfhd", tfhd),
      ...(withDecodeTime ? [mp4Box("tfdt", Buffer.alloc(8))] : []),
      mp4Box("trun", trun),
    ),
  );
  return Buffer.concat([
    finalized,
    mp4Box("mdat", mediaBytes(Math.max(sampleCount, HLS_SEGMENT_PROBE_MIN_BYTES))),
  ]);
}

function extendedMdatSegment(validSize: boolean): Uint8Array {
  const segment = Buffer.from(fmp4Segment());
  const dataOffset = segment.indexOf("mdat") - 4;
  const header = Buffer.alloc(16);
  header.writeUInt32BE(1);
  header.write("mdat", 4, "ascii");
  header.writeBigUInt64BE(validSize ? BigInt(16 + HLS_SEGMENT_PROBE_MIN_BYTES) : 0n, 8);
  segment.writeInt32BE(dataOffset + 16, segment.indexOf("trun") + 12);
  return Buffer.concat([segment.subarray(0, dataOffset), header, mediaBytes()]);
}

/** Complete small fragments, padded with a valid free box to reach the probe floor. */
function sampleExtentFragment(
  sizes: readonly number[],
  payloadSize: number,
  mode: "trun" | "tfhd" | "override" | "trex" = "trun",
  extraRunFields = false,
  runBeforeHeader = false,
): Uint8Array {
  const hasDefault = mode === "tfhd" || mode === "override";
  const explicitSizes = mode === "trun" || mode === "override";
  const tfhd = Buffer.alloc(hasDefault ? 20 : 8);
  tfhd.writeUInt32BE(hasDefault ? 0x02001a : 0x020000);
  tfhd.writeUInt32BE(1, 4);
  if (hasDefault) {
    tfhd.writeUInt32BE(1, 8); // sample description
    tfhd.writeUInt32BE(1000, 12); // default duration
    tfhd.writeUInt32BE(mode === "override" ? 1000000 : (sizes[0] ?? 0), 16);
  }
  const fields = explicitSizes ? (extraRunFields ? 0xb05 : 0x201) : 1;
  const fieldCount = explicitSizes ? (extraRunFields ? 3 : 1) : 0;
  const firstSample = extraRunFields && explicitSizes ? 16 : 12;
  const trun = Buffer.alloc(firstSample + sizes.length * fieldCount * 4);
  trun.writeUInt32BE(fields);
  trun.writeUInt32BE(sizes.length, 4);
  if (explicitSizes) {
    for (let index = 0; index < sizes.length; index++) {
      const sample = firstSample + index * fieldCount * 4;
      if (extraRunFields) trun.writeUInt32BE(1000, sample);
      trun.writeUInt32BE(sizes[index] ?? 0, sample + (extraRunFields ? 4 : 0));
    }
  }
  const moof = () =>
    mp4Box(
      "moof",
      mp4Box("mfhd", Buffer.alloc(8)),
      mp4Box(
        "traf",
        ...(runBeforeHeader
          ? [mp4Box("trun", trun), mp4Box("tfhd", tfhd)]
          : [mp4Box("tfhd", tfhd), mp4Box("trun", trun)]),
        mp4Box("tfdt", Buffer.alloc(8)),
      ),
    );
  trun.writeInt32BE(moof().length + 8, 8);
  return Buffer.concat([
    mp4Box("free", mediaBytes()),
    moof(),
    mp4Box("mdat", mediaBytes(payloadSize)),
  ]);
}

describe("stream reachability", () => {
  test("HLS media playlists probe first media segment after playlist fetch", async () => {
    const urls: string[] = [];
    const fetchImpl = async (url: string, init: RequestInit) => {
      urls.push(url);
      if (url.endsWith("stream.m3u8")) {
        return response(200, "#EXTM3U\n#EXTINF:3,\n/seg-1.jpg\n");
      }
      expect(init.headers).toMatchObject({
        Range: "bytes=0-65535",
      });
      return response(206, mediaBytes());
    };

    const probe = await probeStreamReachability({
      url: "https://cdn.example/stream.m3u8",
      headers: { referer: "https://provider.example" },
      fetchImpl,
      timeoutMs: 200,
    });

    expect(probe).toEqual({ status: "reachable" });
    expect(urls).toEqual(["https://cdn.example/stream.m3u8", "https://cdn.example/seg-1.jpg"]);
  });

  test("HLS master playlists follow video variant then media segment", async () => {
    const urls: string[] = [];
    const fetchImpl = async (url: string) => {
      urls.push(url);
      if (url.endsWith("master.m3u8")) {
        return response(
          200,
          [
            "#EXTM3U",
            "#EXT-X-STREAM-INF:BANDWIDTH=800000",
            "index-v1-a1.m3u8",
            "#EXT-X-STREAM-INF:BANDWIDTH=400000",
            "index-a1.m3u8",
          ].join("\n"),
        );
      }
      if (url.endsWith("index-v1-a1.m3u8")) {
        return response(200, "#EXTM3U\n#EXTINF:4,\nseg-1-v1-a1.ts.html\n");
      }
      return response(206, mediaBytes());
    };

    const probe = await probeStreamReachability({
      url: "https://cdn.example/token/master.m3u8",
      fetchImpl,
      timeoutMs: 500,
    });

    expect(probe).toEqual({ status: "reachable" });
    expect(urls).toEqual([
      "https://cdn.example/token/master.m3u8",
      "https://cdn.example/token/index-v1-a1.m3u8",
      "https://cdn.example/token/seg-1-v1-a1.ts.html",
    ]);
  });

  test("an obfuscated .m3u8.png master served as image/png is probed through its variant", async () => {
    // A HEAD used to settle this as verified-reachable: neither the URL nor the
    // content type said HLS, so the dead variant behind it was never fetched.
    const urls: string[] = [];
    const fetchImpl = async (url: string) => {
      urls.push(url);
      if (url.includes("index.m3u8.png")) {
        return response(
          200,
          [
            "#EXTM3U",
            "#EXT-X-STREAM-INF:BANDWIDTH=800000,RESOLUTION=1920x1080",
            "v1080.m3u8.png",
          ].join("\n"),
          { "content-type": "image/png" },
        );
      }
      return response(404, "gone");
    };

    const probe = await probeStreamReachability({
      url: "https://cdn.example/token/index.m3u8.png?exp=1",
      fetchImpl,
      timeoutMs: 500,
    });

    expect(probe.status).not.toBe("reachable");
    expect(urls).toContain("https://cdn.example/token/v1080.m3u8.png");
  });

  test("a redirect whose target fails to connect blames the target host, not the first one", async () => {
    const fetchImpl = async (url: string) => {
      if (url.startsWith("https://front.example/")) {
        return response(302, "", { location: "https://cdn.example/media.mp4" });
      }
      throw new TypeError("fetch failed: ECONNREFUSED");
    };

    const probe = await probeStreamReachability({
      url: "https://front.example/play/1",
      fetchImpl,
      timeoutMs: 500,
    });

    expect(probe.status).toBe("unreachable");
    expect(probe).toMatchObject({ refusalScope: "host", refusalHost: "cdn.example" });
  });

  test("a body that fails after a redirect blames the host that served it", async () => {
    const fetchImpl = async (url: string) => {
      if (url.startsWith("https://front.example/")) {
        return response(302, "", { location: "https://cdn.example/live/index.m3u8" });
      }
      const body = new ReadableStream<Uint8Array>({
        pull(controller) {
          controller.error(new TypeError("socket closed mid-body"));
        },
      });
      return new Response(body, { status: 200 });
    };

    const probe = await probeStreamReachability({
      url: "https://front.example/live/index.m3u8",
      fetchImpl,
      timeoutMs: 500,
    });

    expect(probe.status).toBe("unreachable");
    expect(probe).toMatchObject({ refusalScope: "host", refusalHost: "cdn.example" });
  });

  test("HLS segment probe fails when first segment is unreachable", async () => {
    const probe = await probeStreamReachability({
      url: "https://cdn.example/stream.m3u8",
      headers: { referer: "https://provider.example" },
      fetchImpl: async (url: string) => {
        if (url.endsWith("stream.m3u8")) {
          return response(200, "#EXTM3U\n#EXTINF:3,\n/seg-1.jpg\n");
        }
        return response(404, "missing");
      },
      timeoutMs: 200,
    });

    expect(probe.status).toBe("unreachable");
    if (probe.status === "unreachable") {
      expect(probe.reason).toContain("HLS segment unreachable");
    }
    expect(isStreamReachableForResolve(probe)).toBe(false);
  });

  test("master OK + segment 403 is unreachable", async () => {
    const probe = await probeStreamReachability({
      url: "https://cdn.example/master.m3u8",
      fetchImpl: async (url: string) => {
        if (url.endsWith("master.m3u8")) {
          return response(200, "#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1\nindex-v1.m3u8\n");
        }
        if (url.endsWith("index-v1.m3u8")) {
          return response(200, "#EXTM3U\n#EXTINF:3,\n/seg.ts\n");
        }
        return response(403, "blocked");
      },
      timeoutMs: 500,
    });

    expect(probe.status).toBe("unreachable");
    expect(isStreamReachableForResolve(probe)).toBe(false);
  });

  test("a mid-body segment read error is not misclassified as a definitive small body", async () => {
    const probe = await probeStreamReachability({
      url: "https://cdn.example/stream.m3u8",
      fetchImpl: async (url: string) => {
        if (url.endsWith("stream.m3u8")) {
          return response(200, "#EXTM3U\n#EXTINF:3,\n/seg-1.ts\n");
        }
        // Fewer bytes than the probe needs, then the socket dies — a transient
        // failure, not a server truthfully answering with a tiny body.
        return new Response(
          new ReadableStream<Uint8Array>({
            start(controller) {
              controller.enqueue(new Uint8Array(8).fill(0xab));
              controller.error(new Error("socket hang up"));
            },
          }),
          { status: 200, headers: { "content-type": "video/mp2t" } },
        );
      },
      timeoutMs: 500,
    });

    expect(probe.status).toBe("unreachable");
    if (probe.status === "unreachable") {
      expect(probe.reason).toContain("socket hang up");
      expect(probe.reason).not.toContain("body too small");
      expect(probe.definitive).toBe(false);
    }
  });

  test("junk tiny segment body is unreachable", async () => {
    const probe = await probeStreamReachability({
      url: "https://cdn.example/stream.m3u8",
      fetchImpl: async (url: string) => {
        if (url.endsWith("stream.m3u8")) {
          return response(200, "#EXTM3U\n#EXTINF:3,\n/seg-1.jpg\n");
        }
        return response(200, "x", { "content-type": "application/octet-stream" });
      },
      timeoutMs: 200,
    });

    expect(probe.status).toBe("unreachable");
    if (probe.status === "unreachable") {
      expect(probe.reason).toContain("body too small");
      expect(probe.definitive).toBe(true);
    }
  });

  test("HTML content-type on segment is unreachable", async () => {
    const probe = await probeStreamReachability({
      url: "https://cdn.example/stream.m3u8",
      fetchImpl: async (url: string) => {
        if (url.endsWith("stream.m3u8")) {
          return response(200, "#EXTM3U\n#EXTINF:3,\n/seg-1.jpg\n");
        }
        return response(200, mediaBytes(), { "content-type": "text/html; charset=utf-8" });
      },
      timeoutMs: 200,
    });

    expect(probe.status).toBe("unreachable");
    if (probe.status === "unreachable") {
      expect(probe.reason).toContain("text/html");
    }
  });

  for (const syncCount of [1, 2, 3]) {
    test(`HTML MIME override requires three TS sync boundaries (${syncCount} present)`, async () => {
      const bytes = mediaBytes();
      for (let packet = 0; packet < syncCount; packet++) bytes[packet * 188] = 0x47;
      const probe = await probeStreamReachability({
        url: "https://cdn.example/stream.m3u8",
        fetchImpl: async (url: string) =>
          url.endsWith("stream.m3u8")
            ? response(200, "#EXTM3U\n#EXTINF:3,\n/seg.ts\n")
            : response(200, bytes, { "content-type": "text/html" }),
      });
      expect(probe.status).toBe(syncCount === 3 ? "reachable" : "unreachable");
    });
  }

  test("mislabeled TS probes cancel after the prefix when Range is ignored", async () => {
    let chunksRead = 0;
    let cancelled = false;
    const bytes = mediaBytes();
    for (const offset of [0, 188, 376]) bytes[offset] = 0x47;
    const body = new ReadableStream<Uint8Array>(
      {
        pull(controller) {
          chunksRead++;
          controller.enqueue(bytes);
          if (chunksRead === 100) controller.close();
        },
        cancel() {
          cancelled = true;
        },
      },
      { highWaterMark: 0 },
    );
    const probe = await probeStreamReachability({
      url: "https://cdn.example/stream.m3u8",
      fetchImpl: async (url: string) =>
        url.endsWith("stream.m3u8")
          ? response(200, "#EXTM3U\n#EXTINF:3,\n/seg.ts\n")
          : new Response(body, { status: 200, headers: { "content-type": "text/html" } }),
    });
    expect(probe.status).toBe("reachable");
    expect(cancelled).toBe(true);
    expect(chunksRead).toBe(1);
  });

  for (const [contentType, expectedChunks] of [
    ["text/html", 64],
    ["video/mp2t", 1],
  ] as const) {
    test(`segment probe caps reads when Range is ignored (${contentType})`, async () => {
      let chunksRead = 0;
      let cancelled = false;
      const body = new ReadableStream<Uint8Array>(
        {
          pull(controller) {
            chunksRead++;
            controller.enqueue(mediaBytes());
          },
          cancel() {
            cancelled = true;
          },
        },
        { highWaterMark: 0 },
      );
      const probe = await probeStreamReachability({
        url: "https://cdn.example/stream.m3u8",
        fetchImpl: async (url: string) =>
          url.endsWith("stream.m3u8")
            ? response(200, "#EXTM3U\n#EXTINF:3,\n/seg.m4s\n")
            : new Response(body, { status: 200, headers: { "content-type": contentType } }),
      });
      expect(probe.status).toBe(contentType === "text/html" ? "unreachable" : "reachable");
      expect(chunksRead).toBe(expectedChunks);
      expect(cancelled).toBe(true);
    });
  }

  for (const [label, bytes, accepted] of [
    ["moof/mdat", fmp4Segment(), true],
    ["movie fragment larger than 1 KiB", fmp4Segment(true, 512), true],
    ["extended mdat", extendedMdatSegment(true), true],
    ["single sample extends past mdat", sampleExtentFragment([2], 1), false],
    ["cumulative samples extend past mdat", sampleExtentFragment([1, 1], 1), false],
    ["sample sizes exactly fill mdat", sampleExtentFragment([2, 3], 5), true],
    [
      "all trun fields still locate sample sizes",
      sampleExtentFragment([2, 3], 5, "trun", true),
      true,
    ],
    [
      "all trun fields still reject an overrun",
      sampleExtentFragment([2, 3], 4, "trun", true),
      false,
    ],
    ["tfhd default sizes fit", sampleExtentFragment([2, 2], 4, "tfhd"), true],
    ["tfhd default sizes overrun", sampleExtentFragment([2, 2], 3, "tfhd"), false],
    ["trun sizes override the tfhd default", sampleExtentFragment([1, 1], 2, "override"), true],
    [
      "tfhd order cannot bypass default-size check",
      sampleExtentFragment([2, 2], 3, "tfhd", false, true),
      false,
    ],
    ["invalid extended mdat size", extendedMdatSegment(false), false],
    [
      "sizes supplied by init retain prefix validation",
      sampleExtentFragment([1, 1], 2, "trex"),
      true,
    ],
    [
      "field-free large counts cannot overflow size arithmetic",
      (() => {
        const fragment = Buffer.from(sampleExtentFragment([0xffffffff], 1, "tfhd"));
        fragment.writeUInt32BE(0xffffffff, fragment.indexOf("trun") + 8);
        return fragment;
      })(),
      false,
    ],
    [
      "open-ended mdat retains known default sizes",
      (() => {
        const fragment = Buffer.from(sampleExtentFragment([2, 2], 4, "tfhd"));
        fragment.writeUInt32BE(0, fragment.indexOf("mdat") - 4);
        return fragment;
      })(),
      true,
    ],
    [
      "box end exceeds safe integer precision",
      (() => {
        const fragment = Buffer.from(extendedMdatSegment(true));
        fragment.writeBigUInt64BE(BigInt(Number.MAX_SAFE_INTEGER), fragment.indexOf("mdat") + 4);
        return fragment;
      })(),
      false,
    ],
    ...[0, 1, 400].map((beyond) => {
      const fragment = Buffer.from(fmp4Segment());
      const mdatStart = fragment.indexOf("mdat") - 4;
      fragment.writeUInt32BE(9, mdatStart); // Declares a single media byte.
      fragment.writeInt32BE(mdatStart + 9 + beyond, fragment.indexOf("trun") + 12);
      return [`sample offset at/past mdat end +${beyond}`, fragment, false] as const;
    }),
    [
      "styp/moof/mdat",
      Buffer.concat([mp4Box("styp", Buffer.from("msdh0000msdh", "ascii")), fmp4Segment()]),
      true,
    ],
    ["missing decode-time box", fmp4Segment(false), false],
    ["empty fragment", Buffer.concat([mp4Box("moof"), mp4Box("mdat", mediaBytes())]), false],
    [
      "MP4 marker without fragment",
      Buffer.concat([mp4Box("ftyp", Buffer.from("iso60000iso6", "ascii")), mediaBytes()]),
      false,
    ],
  ] as const) {
    test(`HTML-labeled fMP4 prefix: ${label}`, async () => {
      const probe = await probeStreamReachability({
        url: "https://cdn.example/stream.m3u8",
        fetchImpl: async (url: string) =>
          url.endsWith("stream.m3u8")
            ? response(200, "#EXTM3U\n#EXTINF:3,\n/seg.m4s\n")
            : response(200, bytes, { "content-type": "text/html" }),
      });
      expect(probe.status).toBe(accepted ? "reachable" : "unreachable");
    });
  }

  test("a segment body that errors mid-read is not reported as a small body", async () => {
    // readPrefixBytes used to catch the read failure and return the partial
    // count, so a dying socket masqueraded as a definitive "body too small".
    const failingBody = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new Uint8Array(8).fill(0xab));
      },
      pull() {
        throw new Error("socket reset mid-body");
      },
    });
    const probe = await probeStreamReachability({
      url: "https://cdn.example/stream.m3u8",
      fetchImpl: async (url: string) => {
        if (url.endsWith("stream.m3u8")) {
          return response(200, "#EXTM3U\n#EXTINF:3,\n/seg-1.jpg\n");
        }
        return new Response(failingBody, { status: 200 });
      },
      timeoutMs: 500,
    });

    expect(probe.status).toBe("unreachable");
    if (probe.status === "unreachable") {
      expect(probe.reason).toContain("socket reset mid-body");
      expect(probe.reason).not.toContain("body too small");
      // A transient network failure is retryable — not a definitive refusal.
      expect(probe.definitive).toBe(false);
    }
  });

  test("abort mid-probe returns timeout", async () => {
    const controller = new AbortController();
    const probe = await probeStreamReachability({
      url: "https://cdn.example/master.m3u8",
      signal: controller.signal,
      fetchImpl: async () => {
        controller.abort();
        const err = new Error("The operation was aborted");
        err.name = "AbortError";
        throw err;
      },
      timeoutMs: 500,
    });

    expect(probe).toEqual({ status: "timeout" });
  });

  test("resolve gate rejects definitive unreachable probes", async () => {
    const probe = await probeStreamReachability({
      url: "https://cdn.example/dead.m3u8",
      fetchImpl: async () => response(403, "blocked"),
      timeoutMs: 50,
    });

    expect(probe.status).toBe("unreachable");
    expect(isStreamReachableForResolve(probe)).toBe(false);
    expect(isStreamReachableForPlaybackPreflight(probe)).toBe(false);
    expect(shouldAbortPlaybackForPreflight(probe, false)).toBe(true);
  });

  test("a rate-limited CDN blocks the resolve gate", async () => {
    // Treating 429 as transient let the gate pass a stream whose CDN was
    // refusing every request, so mpv received an nginx error page. Verified
    // live against bcdn.hakunaymatata.com on 2026-08-24.
    const probe = await probeStreamReachability({
      url: "https://cdn.example/rate-limited.m3u8",
      fetchImpl: async () => response(429, "slow down"),
      timeoutMs: 50,
    });

    expect(probe.status).toBe("unreachable");
    expect(isStreamReachableForResolve(probe)).toBe(false);
  });

  test("404 stays definitive", async () => {
    const probe = await probeStreamReachability({
      url: "https://cdn.example/missing.m3u8",
      fetchImpl: async () => response(404, "gone"),
      timeoutMs: 50,
    });

    expect(probe.status).toBe("unreachable");
    expect(isStreamReachableForResolve(probe)).toBe(false);
  });

  test("unverifiable TLS chain is definitive, not a retryable transport blip", async () => {
    // hls.aniwatch.al served a chain OpenSSL could not verify (2026-10): the
    // probe used to retry then pass the dead stream through leniently, and
    // mpv's TLS stack failed on the exact same trust decision.
    const probe = await probeStreamReachability({
      url: "https://cdn.example/master.m3u8",
      fetchImpl: async () => {
        throw new TypeError("unable to verify the first certificate");
      },
      timeoutMs: 50,
    });

    expect(probe.status).toBe("unreachable");
    if (probe.status === "unreachable") {
      expect(probe.definitive).toBe(true);
    }
    expect(isStreamReachableForResolve(probe)).toBe(false);
  });

  test("self-signed and issuer-chain failures are definitive too", async () => {
    for (const message of [
      "self signed certificate in certificate chain",
      "unable to get local issuer certificate",
      "certificate verify failed",
    ]) {
      const probe = await probeStreamReachability({
        url: "https://cdn.example/stream.m3u8",
        fetchImpl: async () => {
          throw new TypeError(message);
        },
        timeoutMs: 50,
      });
      expect(probe.status).toBe("unreachable");
      if (probe.status === "unreachable") {
        expect(probe.definitive).toBe(true);
      }
    }
  });

  test("playback preflight stays lenient on timeout", async () => {
    const probe = { status: "timeout" } as const;
    expect(isStreamReachableForResolve(probe)).toBe(true);
    expect(isStreamReachableForPlaybackPreflight(probe)).toBe(true);
    expect(shouldAbortPlaybackForPreflight(probe, false)).toBe(false);
  });

  test("non-HLS URLs fall back from HEAD to ranged GET", async () => {
    const methods: string[] = [];
    const fetchImpl = async (_url: string, init: RequestInit) => {
      methods.push(String(init.method));
      if (init.method === "HEAD") return response(405);
      return response(206);
    };

    const probe = await probeStreamReachability({
      url: "https://cdn.example/movie.mp4",
      fetchImpl,
      timeoutMs: 50,
    });

    expect(probe).toEqual({ status: "reachable" });
    expect(methods).toEqual(["HEAD", "GET"]);
  });

  test("rejects a provider URL aimed at a private literal host without fetching", async () => {
    for (const url of [
      "http://169.254.169.254/latest/meta-data",
      "http://127.0.0.1:8080/internal",
      "http://10.0.0.4/lan",
      "http://172.16.5.4/lan",
      "http://172.31.255.250/lan",
      "http://192.168.1.10/jellyfin",
      "http://0.0.0.0/internal",
      "http://[::1]/loopback",
      "http://[::ffff:7f00:1]/mapped-loopback",
      "http://[fd00::5]/ula",
      "https://localhost/private",
      "http://nas/intranet",
      "file:///etc/passwd",
    ]) {
      let called = false;
      const probe = await probeStreamReachability({
        url,
        fetchImpl: async () => {
          called = true;
          return response(200);
        },
        timeoutMs: 50,
      });
      expect(probe.status).toBe("unreachable");
      if (probe.status === "unreachable") {
        expect(probe.reason).toContain("blocked stream target");
        expect(probe.definitive).toBe(true);
      }
      expect(called).toBe(false);
    }
  });

  test("a normal public CDN host is fetched, not blocked", async () => {
    let called = false;
    const probe = await probeStreamReachability({
      url: "https://cdn.example/movie.mp4",
      fetchImpl: async () => {
        called = true;
        return response(200);
      },
      timeoutMs: 50,
    });

    expect(called).toBe(true);
    expect(probe).toEqual({ status: "reachable" });
  });

  test("follows a public redirect but refuses a redirect into a private target", async () => {
    const urls: string[] = [];
    const fetchImpl = async (url: string) => {
      urls.push(url);
      if (url === "https://cdn.example/start.mp4") {
        return response(302, "", { location: "http://169.254.169.254/meta" });
      }
      return response(200);
    };

    const probe = await probeStreamReachability({
      url: "https://cdn.example/start.mp4",
      fetchImpl,
      timeoutMs: 100,
    });

    expect(urls).toEqual(["https://cdn.example/start.mp4"]);
    expect(probe.status).toBe("unreachable");
    if (probe.status === "unreachable") {
      expect(probe.reason).toContain("blocked stream target");
      expect(probe.definitive).toBe(true);
    }
  });

  test("public redirect hops still resolve to reachable", async () => {
    const urls: string[] = [];
    const fetchImpl = async (url: string) => {
      urls.push(url);
      if (url === "https://cdn.example/start.mp4") {
        return response(302, "", { location: "/v2/start.mp4" });
      }
      return response(206);
    };

    const probe = await probeStreamReachability({
      url: "https://cdn.example/start.mp4",
      fetchImpl,
      timeoutMs: 100,
    });

    expect(urls).toEqual(["https://cdn.example/start.mp4", "https://cdn.example/v2/start.mp4"]);
    expect(probe).toEqual({ status: "reachable" });
  });

  test("an HLS playlist cannot name a private absolute variant or segment URI", async () => {
    const urls: string[] = [];
    const fetchImpl = async (url: string) => {
      urls.push(url);
      return response(
        200,
        ["#EXTM3U", "#EXT-X-STREAM-INF:BANDWIDTH=800000", "http://169.254.169.254/steal.m3u8"].join(
          "\n",
        ),
      );
    };

    const probe = await probeStreamReachability({
      url: "https://cdn.example/master.m3u8",
      fetchImpl,
      timeoutMs: 100,
    });

    expect(urls).toEqual(["https://cdn.example/master.m3u8"]);
    expect(probe.status).toBe("unreachable");
    if (probe.status === "unreachable") {
      expect(probe.reason).toContain("blocked stream target");
      expect(probe.definitive).toBe(true);
    }
  });

  test("HLS probe resolves relative variant and segment URIs against redirected finalUrl", async () => {
    const urls: string[] = [];
    const fetchImpl = async (url: string) => {
      urls.push(url);
      if (url === "https://router.example/go/master.m3u8") {
        return response(302, "", { location: "https://edge-a.example/hls/master.m3u8" });
      }
      if (url === "https://edge-a.example/hls/master.m3u8") {
        return response(200, "#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=800000\n1080p/index.m3u8\n");
      }
      if (url === "https://edge-a.example/hls/1080p/index.m3u8") {
        return response(302, "", { location: "https://edge-b.example/vod/1080p/index.m3u8" });
      }
      if (url === "https://edge-b.example/vod/1080p/index.m3u8") {
        return response(200, "#EXTM3U\n#EXTINF:4,\nseg-001.ts\n");
      }
      if (url === "https://edge-b.example/vod/1080p/seg-001.ts") {
        return response(206, mediaBytes());
      }
      return response(404, "wrong base");
    };

    const probe = await probeStreamReachability({
      url: "https://router.example/go/master.m3u8",
      fetchImpl,
      timeoutMs: 500,
    });

    expect(probe).toEqual({ status: "reachable" });
    expect(urls).toEqual([
      "https://router.example/go/master.m3u8",
      "https://edge-a.example/hls/master.m3u8",
      "https://edge-a.example/hls/1080p/index.m3u8",
      "https://edge-b.example/vod/1080p/index.m3u8",
      "https://edge-b.example/vod/1080p/seg-001.ts",
    ]);
  });
});

describe("direct-media probes", () => {
  const strict = (
    body: string | Uint8Array,
    init?: { status?: number; headers?: Record<string, string> },
  ) =>
    probeStreamReachability({
      url: "https://cdn.example/movie.mp4",
      fetchImpl: async () => response(init?.status ?? 200, body, init?.headers),
      requireVerifiedMedia: true,
    });

  /** EBML element: pre-encoded id bytes + 1-byte size + payload. */
  const ebml = (id: Buffer, payload: Buffer): Buffer =>
    Buffer.concat([id, Buffer.from([0x80 | payload.length]), payload]);
  /** The EBML header element (`0x1A45DFA3`) wrapping its children. */
  const ebmlHeader = (...children: Buffer[]): Buffer =>
    Buffer.concat([
      Buffer.from([0x1a, 0x45, 0xdf, 0xa3]),
      Buffer.from([0x80 | Buffer.concat(children).length]),
      ...children,
    ]);
  const EBML_VERSION = ebml(Buffer.from([0x42, 0x86]), Buffer.from([0x01]));
  const docType = (name: string) => ebml(Buffer.from([0x42, 0x82]), Buffer.from(name, "ascii"));

  /** A Segment element (`0x18538067`) with the "unknown length" size streams use. */
  const SEGMENT_UNKNOWN = Buffer.from([
    0x18, 0x53, 0x80, 0x67, 0x01, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0x1f,
  ]);
  /** A Segment element with a 1-byte size and payload. */
  const SEGMENT_SIZED = Buffer.concat([
    Buffer.from([0x18, 0x53, 0x80, 0x67, 0x84]),
    Buffer.from([0x15, 0x49, 0xa9, 0x66]),
  ]);

  test.each([
    ["webm", Buffer.concat([ebmlHeader(docType("webm")), SEGMENT_UNKNOWN])],
    ["matroska", Buffer.concat([ebmlHeader(EBML_VERSION, docType("matroska")), SEGMENT_SIZED])],
  ])("accepts a complete EBML body naming DocType %s with a Segment", async (_name, bytes) => {
    expect((await strict(bytes)).status).toBe("reachable");
  });

  test("rejects a complete 200 body that ends at its EBML header", async () => {
    expect((await strict(ebmlHeader(docType("webm")))).status).toBe("unreachable");
  });

  test("rejects a complete body whose next element after the header is not a Segment", async () => {
    const notSegment = Buffer.from([0x1f, 0x43, 0xb6, 0x75, 0x81, 0x00]);
    expect((await strict(Buffer.concat([ebmlHeader(docType("webm")), notSegment]))).status).toBe(
      "unreachable",
    );
  });

  test("accepts a header-only prefix of a larger file served as a 206", async () => {
    const header = ebmlHeader(docType("webm"));
    const probe = await strict(header, {
      status: 206,
      headers: { "content-range": `bytes 0-${header.length - 1}/1000000` },
    });
    expect(probe.status).toBe("reachable");
  });

  test.each([
    [
      "'webm' bytes under an unrelated element id",
      ebmlHeader(ebml(Buffer.from([0x42, 0xa7]), Buffer.from("webm", "ascii"))),
    ],
    ["an unsupported DocType", ebmlHeader(docType("quicktime"))],
    ["no DocType at all", ebmlHeader(EBML_VERSION)],
    ["the magic with no header children", Buffer.from([0x1a, 0x45, 0xdf, 0xa3])],
    [
      "a header whose size overruns the body",
      Buffer.concat([Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 0xff]), EBML_VERSION]),
    ],
    [
      "a truncated DocType payload",
      Buffer.concat([
        Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 0x84, 0x42, 0x82, 0x84]),
        Buffer.from("we"),
      ]),
    ],
  ])("rejects EBML with %s", async (_name, bytes) => {
    expect((await strict(bytes)).status).toBe("unreachable");
  });

  const FTYP = mp4Box("ftyp", Buffer.from("iso60000iso6", "ascii"));
  const FTYP_MDAT = Buffer.concat([FTYP, mp4Box("mdat", mediaBytes())]);

  test("rejects a complete 200 body that ends at its ftyp box", async () => {
    expect((await strict(FTYP)).status).toBe("unreachable");
  });

  test("rejects a complete 200 body that ends one byte into the next box header", async () => {
    // A trailing byte is not a complete box — it cannot be positive media evidence.
    expect((await strict(FTYP_MDAT.subarray(0, FTYP.length + 1))).status).toBe("unreachable");
  });

  test("rejects a complete 200 body that truncates a declared post-ftyp box", async () => {
    // The mdat header is readable but its declared size overruns the body.
    expect((await strict(FTYP_MDAT.subarray(0, FTYP_MDAT.length - 1))).status).toBe("unreachable");
  });

  test("rejects a complete 200 body whose post-ftyp boxes are all unknown", async () => {
    const body = Buffer.concat([FTYP, mp4Box("zzzz", mediaBytes(64))]);
    expect((await strict(body)).status).toBe("unreachable");
  });

  test("accepts a complete 200 body with an unknown ancillary box before media", async () => {
    // Unknown-but-complete boxes around known media boxes are not a refusal —
    // only a prefix with no known media box at all is.
    const body = Buffer.concat([FTYP, mp4Box("junk", mediaBytes(8)), mp4Box("mdat", mediaBytes())]);
    expect((await strict(body)).status).toBe("reachable");
  });

  test("accepts a complete 200 body with media after its ftyp box", async () => {
    expect((await strict(FTYP_MDAT)).status).toBe("reachable");
  });

  test("accepts a capped 206 prefix whose leading box is ftyp", async () => {
    const padded = Buffer.concat([FTYP_MDAT, mediaBytes(4096 - FTYP_MDAT.length)]);
    const probe = await strict(padded, {
      status: 206,
      headers: { "content-range": "bytes 0-4095/8192" },
    });
    expect(probe.status).toBe("reachable");
  });

  test("accepts a 206 answer for the requested leading range", async () => {
    const probe = await strict(FTYP_MDAT, {
      status: 206,
      headers: { "content-range": `bytes 0-${FTYP_MDAT.length - 1}/8192` },
    });
    expect(probe.status).toBe("reachable");
  });

  test.each([
    ["no content-range header", undefined],
    ["a malformed range", "bytes 0-xx/8192"],
    ["a nonzero start", `bytes 1-${FTYP_MDAT.length}/8192`],
    ["an impossible total", `bytes 0-${FTYP_MDAT.length - 1}/${FTYP_MDAT.length - 1}`],
    ["a range past the probe cap", "bytes 0-4096/8192"],
  ])("rejects a 206 answer with %s", async (_name, contentRange) => {
    const probe = await strict(FTYP_MDAT, {
      status: 206,
      headers: contentRange === undefined ? {} : { "content-range": contentRange },
    });
    expect(probe.status).toBe("unreachable");
  });

  test("rejects a 206 whose body does not match the declared range length", async () => {
    const probe = await strict(FTYP_MDAT, {
      status: 206,
      headers: { "content-range": "bytes 0-99/8192" },
    });
    expect(probe.status).toBe("unreachable");
  });

  test("rejects a 206 whose body overflows the declared range by one byte", async () => {
    const padded = Buffer.concat([FTYP_MDAT, mediaBytes(4097 - FTYP_MDAT.length)]);
    const probe = await strict(padded, {
      status: 206,
      headers: { "content-range": "bytes 0-4095/8192" },
    });
    expect(probe.status).toBe("unreachable");
  });

  test("rejects a 206 when the excess byte arrives as a separate stream chunk", async () => {
    const head = Buffer.concat([FTYP_MDAT, mediaBytes(4096 - FTYP_MDAT.length)]);
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(head);
        // Byte 4097 — one past the declared range, in its own chunk.
        controller.enqueue(mediaBytes(1));
        controller.close();
      },
    });
    const probe = await probeStreamReachability({
      url: "https://cdn.example/movie.mp4",
      fetchImpl: async () =>
        new Response(stream, {
          status: 206,
          headers: { "content-range": "bytes 0-4095/8192" },
        }),
      requireVerifiedMedia: true,
    });
    expect(probe.status).toBe("unreachable");
  });

  test.each([
    ["conflicting", "4096"],
    ["non-numeric", "chunked"],
  ])("rejects a 206 whose %s content-length disagrees with the range", async (_name, length) => {
    const probe = await strict(FTYP_MDAT, {
      status: 206,
      headers: {
        "content-range": `bytes 0-${FTYP_MDAT.length - 1}/8192`,
        "content-length": length,
      },
    });
    expect(probe.status).toBe("unreachable");
  });

  test("accepts a 206 whose content-length agrees with the range", async () => {
    const probe = await strict(FTYP_MDAT, {
      status: 206,
      headers: {
        "content-range": `bytes 0-${FTYP_MDAT.length - 1}/8192`,
        "content-length": `${FTYP_MDAT.length}`,
      },
    });
    expect(probe.status).toBe("reachable");
  });

  test("a 200 body ignores a content-range header it should not carry", async () => {
    const probe = await strict(FTYP_MDAT, {
      headers: { "content-range": "bytes 1-5/8192" },
    });
    expect(probe.status).toBe("reachable");
  });

  const tsSegment = () => {
    const buf = new Uint8Array(188 * 6);
    for (let i = 0; i < 6; i += 1) buf[i * 188] = 0x47;
    return buf;
  };

  test("follows redirects hop by hop through the guard for direct media files", async () => {
    const requested: string[] = [];
    const probe = await probeStreamReachability({
      url: "https://addon.example/stream/1",
      requireVerifiedMedia: true,
      fetchImpl: async (url) => {
        requested.push(url);
        if (url === "https://addon.example/stream/1") {
          return response(302, "", { location: "https://cdn.example/video.mp4" });
        }
        return response(200, FTYP_MDAT);
      },
    });
    expect(probe).toEqual({ status: "reachable" });
    expect(requested).toEqual(["https://addon.example/stream/1", "https://cdn.example/video.mp4"]);
  });

  test.each([
    ["127.0.0.1", "http://127.0.0.1/secret.mp4"],
    ["192.168.1.5", "http://192.168.1.5/secret.mp4"],
    ["local name", "http://router.local/secret.mp4"],
  ])("blocks a file redirect to %s without requesting it", async (_label, target) => {
    const requested: string[] = [];
    const probe = await probeStreamReachability({
      url: "https://addon.example/stream/1",
      requireVerifiedMedia: true,
      fetchImpl: async (url) => {
        requested.push(url);
        return response(302, "", { location: target });
      },
    });
    expect(probe.status).toBe("unreachable");
    expect(requested).toEqual(["https://addon.example/stream/1"]);
  });

  test("blocks a hostname whose DNS resolves to a private address without requesting it", async () => {
    const requested: string[] = [];
    const probe = await probeStreamReachability({
      url: "https://addon.example/stream/1",
      requireVerifiedMedia: true,
      resolveAddresses: async (host) =>
        host === "rebind.example" ? ["192.168.1.10"] : ["93.184.216.34"],
      fetchImpl: async (url) => {
        requested.push(url);
        return response(302, "", { location: "https://rebind.example/movie.mp4" });
      },
    });
    expect(probe.status).toBe("unreachable");
    expect(requested).toHaveLength(1);
  });

  test("accepts an HLS master playlist backed by a real MPEG-TS segment", async () => {
    const requested: string[] = [];
    const probe = await probeStreamReachability({
      url: "https://cdn.example/master.m3u8",
      requireVerifiedMedia: true,
      fetchImpl: async (url) => {
        requested.push(url);
        if (url === "https://cdn.example/master.m3u8") {
          return response(
            200,
            "#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=800000,RESOLUTION=1280x720\n720p/index.m3u8\n",
          );
        }
        if (url === "https://cdn.example/720p/index.m3u8") {
          return response(200, "#EXTM3U\n#EXTINF:4.0,\nseg0.ts\n");
        }
        if (url === "https://cdn.example/720p/seg0.ts") {
          return response(206, tsSegment(), { "content-type": "video/mp2t" });
        }
        return response(404);
      },
    });
    expect(probe).toEqual({ status: "reachable" });
    expect(requested).toEqual([
      "https://cdn.example/master.m3u8",
      "https://cdn.example/720p/index.m3u8",
      "https://cdn.example/720p/seg0.ts",
    ]);
  });

  test("accepts an extensionless URL that redirects to an HLS playlist", async () => {
    const probe = await probeStreamReachability({
      url: "https://addon.example/play/42",
      requireVerifiedMedia: true,
      fetchImpl: async (url) => {
        if (url === "https://addon.example/play/42") {
          return response(302, "", { location: "https://cdn.example/stream.m3u8" });
        }
        if (url === "https://cdn.example/stream.m3u8") {
          return response(200, "#EXTM3U\n#EXTINF:4.0,\nseg0.ts\n", {
            "content-type": "application/vnd.apple.mpegurl",
          });
        }
        return response(206, tsSegment(), { "content-type": "video/mp2t" });
      },
    });
    expect(probe).toEqual({ status: "reachable" });
  });

  test.each([
    ['#EXT-X-KEY:METHOD=AES-128,URI="key"', "reachable"],
    ['#EXT-X-KEY:URI="key,METHOD=AES-128",METHOD=NONE', "unreachable"],
    ['#EXT-X-KEY:METHOD=AES-128,URI="key"\n#EXT-X-KEY:METHOD=NONE', "unreachable"],
    ["#EXT-X-KEY:".repeat(4000), "unreachable"],
  ] as const)(
    "checks the actual HLS key method for the first segment (case %#)",
    async (tag, status) => {
      const probe = await probeStreamReachability({
        url: "https://cdn.example/index.m3u8",
        requireVerifiedMedia: true,
        fetchImpl: async (url) =>
          url.endsWith(".m3u8")
            ? response(200, "#EXTM3U\n" + tag + "\n#EXTINF:4.0,\nseg0.ts\n")
            : response(206, new Uint8Array(2048).fill(0x81), {
                "content-type": "application/octet-stream",
              }),
      });
      expect(probe.status).toBe(status);
    },
  );

  test("refuses an unencrypted HLS playlist whose segment has no media sync bytes", async () => {
    const probe = await probeStreamReachability({
      url: "https://cdn.example/index.m3u8",
      requireVerifiedMedia: true,
      fetchImpl: async (url) => {
        if (url.endsWith(".m3u8")) return response(200, "#EXTM3U\n#EXTINF:4.0,\nseg0.ts\n");
        return response(200, "not media bytes ".repeat(100), { "content-type": "text/plain" });
      },
    });
    expect(probe.status).toBe("unreachable");
  });

  test.each([
    ["127.0.0.1 segment", "http://127.0.0.1/seg.ts"],
    ["192.168 segment", "http://192.168.0.5/seg.ts"],
  ])("never requests an HLS playlist's %s", async (_label, segUri) => {
    const requested: string[] = [];
    const probe = await probeStreamReachability({
      url: "https://cdn.example/index.m3u8",
      requireVerifiedMedia: true,
      fetchImpl: async (url) => {
        requested.push(url);
        return response(200, `#EXTM3U\n#EXTINF:4.0,\n${segUri}\n`);
      },
    });
    expect(probe.status).toBe("unreachable");
    expect(requested).toEqual(["https://cdn.example/index.m3u8"]);
  });

  test("never requests an HLS segment whose host resolves to a private IP", async () => {
    const requested: string[] = [];
    const probe = await probeStreamReachability({
      url: "https://cdn.example/index.m3u8",
      requireVerifiedMedia: true,
      resolveAddresses: async (host) =>
        host === "internal.example" ? ["127.0.0.1"] : ["93.184.216.34"],
      fetchImpl: async (url) => {
        requested.push(url);
        return response(200, "#EXTM3U\n#EXTINF:4.0,\nhttps://internal.example/seg.ts\n");
      },
    });
    expect(probe.status).toBe("unreachable");
    expect(requested).toHaveLength(1);
  });

  test("refuses DASH manifests with a clear reason without fetching .mpd URLs", async () => {
    const requested: string[] = [];
    const probe = await probeStreamReachability({
      url: "https://cdn.example/master.mpd",
      requireVerifiedMedia: true,
      fetchImpl: async (url) => {
        requested.push(url);
        return response(200, "<MPD/>", { "content-type": "application/dash+xml" });
      },
    });
    expect(requested).toEqual([]);
    expect(probe).toMatchObject({
      status: "unreachable",
      definitive: true,
      reason: "DASH streams are not supported for addons",
    });
  });
});

describe("isGuardedPlatformFetch", () => {
  test("a distinct stub is not the platform fetch, even when assigned to globalThis.fetch", () => {
    const originalFetch = globalThis.fetch;
    const stub = asMockFetch(async () => new Response("ok"));
    try {
      expect(isGuardedPlatformFetch(stub)).toBe(false);
      globalThis.fetch = stub;
      expect(isGuardedPlatformFetch(fetch)).toBe(false);
      expect(isGuardedPlatformFetch(originalFetch)).toBe(true);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  test("fetchGuardedStreamTarget uses a stubbed global fetch without DNS-checking the host", async () => {
    // Regression for KIT-76: `fetchImpl === fetch` was true after tests stubbed
    // globalThis.fetch, so documentation hosts (example.com → 192.0.2.1) and
    // DNS sinkholes reported blocked-target and never called the stub.
    const originalFetch = globalThis.fetch;
    const stub = asMockFetch(async () => new Response("ok", { status: 200 }));
    globalThis.fetch = stub;
    try {
      const outcome = await fetchGuardedStreamTarget({
        fetchImpl: fetch,
        url: "https://example.com/master.m3u8",
        init: {},
      });
      expect(outcome.kind).toBe("response");
      if (outcome.kind === "response") {
        expect(outcome.response.status).toBe(200);
      }
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});
