import { describe, expect, test } from "bun:test";

import { HLS_SEGMENT_PROBE_MIN_BYTES } from "../src/shared/hls-manifest";
import { probeStreamReachability } from "../src/shared/stream-reachability";

const PNG_MAGIC = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const JPEG_MAGIC = [0xff, 0xd8, 0xff, 0xe0];

const WEBP_MAGIC = [0x52, 0x49, 0x46, 0x46, 0x24, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50];
const APNG_1X1_HEADER = [
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
  0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01, 0x08, 0x06, 0x00, 0x00, 0x00, 0x1f, 0x15, 0xc4,
  0x89, 0x00, 0x00, 0x00, 0x08, 0x61, 0x63, 0x54, 0x4c,
];

function bytes(size: number, fill = 0xab): Uint8Array {
  return new Uint8Array(size).fill(fill);
}

function withPrefix(prefix: readonly number[], size = HLS_SEGMENT_PROBE_MIN_BYTES * 4): Uint8Array {
  const out = bytes(size);
  out.set(prefix, 0);
  return out;
}

/** Three TS packets starting at `offset`. */
function withTsAt(body: Uint8Array, offset: number): Uint8Array {
  for (let packet = 0; packet < 3; packet += 1) body[offset + packet * 188] = 0x47;
  return body;
}

async function probeSegment(segment: Uint8Array, contentType: string) {
  return probeStreamReachability({
    url: "https://cdn.example/stream.m3u8",
    fetchImpl: async (url: string) =>
      url.endsWith("stream.m3u8")
        ? new Response("#EXTM3U\n#EXTINF:3,\n/seg-1.png\n", { status: 200 })
        : new Response(segment, { status: 206, headers: { "content-type": contentType } }),
    timeoutMs: 500,
  });
}

describe("decoy HLS segments", () => {
  test.each([
    ["a notice padded to two hours", "8.0 8.0 7184.0", "unreachable"],
    ["a film with ordinary segments", "8.0 10.5 3.2", "reachable"],
    ["a film served as one long segment", "7184.0", "reachable"],
  ])("%s", async (_label, lengths, status) => {
    const segment = withTsAt(bytes(HLS_SEGMENT_PROBE_MIN_BYTES * 2), 0);
    const playlist = `#EXTM3U\n#EXT-X-TARGETDURATION:8\n${lengths
      .split(" ")
      .map((length, index) => `#EXTINF:${length},\n/seg-${index}.ts\n`)
      .join("")}#EXT-X-ENDLIST\n`;
    const probe = await probeStreamReachability({
      url: "https://cdn.example/stream.m3u8",
      fetchImpl: async (url: string) =>
        url.endsWith("stream.m3u8")
          ? new Response(playlist)
          : new Response(segment, { status: 206, headers: { "content-type": "video/mp2t" } }),
      timeoutMs: 500,
    });
    expect(probe.status === "reachable").toBe(status === "reachable");
  });

  test("a PNG served as a segment is a definitive refusal", async () => {
    const probe = await probeSegment(withPrefix(PNG_MAGIC), "image/png");
    expect(probe).toMatchObject({ status: "unreachable", definitive: true });
    if (probe.status === "unreachable") expect(probe.reason).toContain("image-container decoy");
  });

  test("the decoy is caught by its bytes even when it claims to be video", async () => {
    const probe = await probeSegment(withPrefix(JPEG_MAGIC), "video/mp2t");
    expect(probe).toMatchObject({ status: "unreachable", definitive: true });
  });

  test("TS bytes mislabelled image/jpeg still pass", async () => {
    const probe = await probeSegment(
      withTsAt(bytes(HLS_SEGMENT_PROBE_MIN_BYTES * 2), 0),
      "image/jpeg",
    );
    expect(probe.status).toBe("reachable");
  });

  test("TS wrapped behind a PNG, APNG or WebP header is refused because mpv probes byte 0 as an image", async () => {
    const fakePng = withTsAt(withPrefix(PNG_MAGIC, 8 * 1024), 70);
    expect(await probeSegment(fakePng, "image/png")).toMatchObject({
      status: "unreachable",
      definitive: true,
    });

    const apngWrapped = withTsAt(withPrefix(APNG_1X1_HEADER, 8 * 1024), 122);
    expect(await probeSegment(apngWrapped, "image/png")).toMatchObject({
      status: "unreachable",
      definitive: true,
    });

    const webpWrapped = withTsAt(withPrefix(WEBP_MAGIC, 8 * 1024), 64);
    expect(await probeSegment(webpWrapped, "image/webp")).toMatchObject({
      status: "unreachable",
      definitive: true,
    });
  });

  test("an image header with no TS run anywhere is still refused", async () => {
    const segment = withPrefix(PNG_MAGIC, 8 * 1024);
    // Two sync bytes 188 apart are not a TS run.
    segment[300] = 0x47;
    segment[488] = 0x47;
    const probe = await probeSegment(segment, "image/png");
    expect(probe.status).toBe("unreachable");
  });
});

describe("extensionless HLS manifests", () => {
  test("a reachable URL served as mpegurl is validated down to its first segment", async () => {
    const urls: string[] = [];
    const probe = await probeStreamReachability({
      url: "https://cdn.example/play?id=1",
      fetchImpl: async (url: string, init?: RequestInit) => {
        urls.push(`${init?.method ?? "GET"} ${url}`);
        if (url.includes("seg-1")) {
          return new Response(withPrefix(PNG_MAGIC), {
            status: 206,
            headers: { "content-type": "image/png" },
          });
        }
        return new Response("#EXTM3U\n#EXTINF:3,\n/seg-1.ts\n", {
          status: 200,
          headers: { "content-type": "application/vnd.apple.mpegurl" },
        });
      },
      timeoutMs: 500,
    });
    // Before, a 200 on the HEAD was taken as "reachable" and the decoy shipped.
    expect(probe.status).toBe("unreachable");
    expect(urls.some((entry) => entry.includes("seg-1.ts"))).toBe(true);
  });
});
