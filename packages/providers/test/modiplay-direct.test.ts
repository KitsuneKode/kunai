import { describe, expect, test } from "bun:test";

import type { ProviderResolveInput, ProviderRuntimeContext } from "@kunai/types";

import {
  extractModiplayMaster,
  extractModiplaySlots,
  extractVsembedCode,
  modiplayProviderModule,
} from "../src/modiplay/direct";

const TV_INPUT: ProviderResolveInput = {
  title: { id: "tmdb:1396", kind: "series", title: "Breaking Bad", tmdbId: "1396" },
  episode: { season: 1, episode: 2 },
  mediaKind: "series",
  intent: "play",
  allowedRuntimes: ["direct-http"],
};

const EMBED_HTML = `<a href="/proxy.php?p=vsembed&amp;c=9hl7&amp;title=Breaking+Bad&amp;noredirect=1">Play</a>`;
const PROXY_HTML = `<script>
  var SEG_REF="https:\\/\\/vsembed.com\\/9hl7";
  var src="https:\\/\\/cdn.example\\/play\\/9hl7\\/master.txt";
</script>`;
const MASTER = `#EXTM3U
#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="audio0",NAME="Hindi",LANGUAGE="hi",DEFAULT=YES,URI="index-a1.txt"
#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="audio0",NAME="English",LANGUAGE="en",DEFAULT=NO,URI="index-a2.txt"
#EXT-X-STREAM-INF:BANDWIDTH=1900000,RESOLUTION=1920x1080,AUDIO="audio0"
index-1080p.txt
`;
const CHILD = "#EXTM3U\n#EXT-X-TARGETDURATION:6\n#EXTINF:6.0,\nseg-1.woff2\n";
const SEGMENT = new Uint8Array(2048);

function contextWith(requests: string[] = [], segStatus = 206): ProviderRuntimeContext {
  return {
    providerId: "modiplay",
    now: () => "2026-12-22T00:00:00.000Z",
    fetch: {
      runtime: "direct-http",
      fetch: async (url: string | URL | Request) => {
        const href = url instanceof Request ? url.url : url.toString();
        requests.push(href);
        if (href === "https://rozgarlelo.modiplay.xyz/embed/tmdb/tv?id=1396&s=1&e=2") {
          return new Response(EMBED_HTML, { status: 200 });
        }
        if (href === "https://rozgarlelo.modiplay.xyz/proxy.php?p=vsembed&c=9hl7&noredirect=1") {
          return new Response(PROXY_HTML, { status: 200 });
        }
        if (href === "https://cdn.example/play/9hl7/master.txt") {
          return new Response(MASTER, {
            status: 200,
            headers: { "content-type": "application/vnd.apple.mpegurl" },
          });
        }
        if (href === "https://cdn.example/play/9hl7/index-1080p.txt") {
          return new Response(CHILD, {
            status: 200,
            headers: { "content-type": "application/vnd.apple.mpegurl" },
          });
        }
        if (href === "https://cdn.example/play/9hl7/seg-1.woff2") {
          return new Response(segStatus === 206 ? SEGMENT : "no", {
            status: segStatus,
            headers:
              segStatus === 206
                ? { "content-type": "video/mp4", "content-range": "bytes 0-2047/2048" }
                : undefined,
          });
        }
        return new Response("miss", { status: 404 });
      },
    },
  };
}

describe("ModiPlay direct resolver", () => {
  test("extracts vsembed code and unescapes master URL + referer", () => {
    expect(extractVsembedCode(EMBED_HTML)).toBe("9hl7");
    expect(extractModiplayMaster(PROXY_HTML)).toEqual({
      masterUrl: "https://cdn.example/play/9hl7/master.txt",
      referer: "https://vsembed.com/9hl7",
    });
  });

  test("resolves dual-audio 1080p HLS for TV episodes", async () => {
    const requests: string[] = [];
    const result = await modiplayProviderModule.resolve(TV_INPUT, contextWith(requests));

    expect(result.status).toBe("resolved");
    expect(result.streamReachabilityVerified).toBe(true);
    expect(result.streams).toHaveLength(1);
    expect(requests.filter((url) => url.endsWith("master.txt"))).toHaveLength(1);
    expect(requests.some((url) => url.endsWith("seg-1.woff2"))).toBe(true);
    expect(result.streams[0]?.qualityLabel).toBe("1080p");
    expect(result.streams[0]?.audioLanguages).toEqual(["hi", "en"]);
    expect(result.streams[0]?.headers?.Referer).toBe("https://vsembed.com/9hl7");
  });

  test("fails closed when the fMP4 segment refuses", async () => {
    const result = await modiplayProviderModule.resolve(TV_INPUT, contextWith([], 403));
    expect(result.status).not.toBe("resolved");
    expect(result.streams).toEqual([]);
  });

  test("extracts multiple supported direct slots and falls back when vsembed fails or is absent", async () => {
    const multiEmbed = `
      <div class="srv-item active" data-platform="vsembed" data-code="dead1"></div>
      <div class="srv-item" data-platform="filesunny" data-code="mufm"></div>
      <div class="srv-item" data-platform="todayfiles" data-code="jq1e1s30sbn"></div>
      <div class="srv-item" data-platform="hdplay4u" data-code="tt1160419:movie:0:0"></div>
    `;
    const slots = extractModiplaySlots(multiEmbed);
    expect(slots.map((slot) => `${slot.platform}:${slot.code}`)).toEqual([
      "vsembed:dead1",
      "filesunny:mufm",
      "todayfiles:jq1e1s30sbn",
    ]);

    const requests: string[] = [];
    const context: ProviderRuntimeContext = {
      providerId: "modiplay",
      now: () => "2026-12-29T00:00:00.000Z",
      fetch: {
        runtime: "direct-http",
        fetch: async (url: string | URL | Request) => {
          const href = url instanceof Request ? url.url : url.toString();
          requests.push(href);
          if (href === "https://rozgarlelo.modiplay.xyz/embed/tmdb/movie?id=438631") {
            return new Response(multiEmbed, { status: 200 });
          }
          if (href === "https://rozgarlelo.modiplay.xyz/proxy.php?p=vsembed&c=dead1&noredirect=1") {
            return new Response("upstream unavailable", { status: 502 });
          }
          if (
            href === "https://rozgarlelo.modiplay.xyz/proxy.php?p=filesunny&c=mufm&noredirect=1"
          ) {
            return new Response(
              `<script>var SEG_REF="https:\\/\\/filesunny-play.com\\/mufm";var src="https:\\/\\/cdn-fs.example\\/play\\/mufm\\/master.txt";</script>`,
              { status: 200 },
            );
          }
          if (
            href ===
            "https://rozgarlelo.modiplay.xyz/proxy.php?p=todayfiles&c=jq1e1s30sbn&noredirect=1"
          ) {
            return new Response("no stream", { status: 200 });
          }
          if (href === "https://cdn-fs.example/play/mufm/master.txt") {
            return new Response(MASTER, {
              status: 200,
              headers: { "content-type": "application/vnd.apple.mpegurl" },
            });
          }
          if (href === "https://cdn-fs.example/play/mufm/index-1080p.txt") {
            return new Response(
              "#EXTM3U\n#EXT-X-TARGETDURATION:10\n#EXTINF:45.0,\nseg-1.woff2\n#EXT-X-ENDLIST\n",
              {
                status: 200,
                headers: { "content-type": "application/vnd.apple.mpegurl" },
              },
            );
          }
          if (href === "https://cdn-fs.example/play/mufm/seg-1.woff2") {
            return new Response(SEGMENT, {
              status: 206,
              headers: { "content-type": "video/mp4", "content-range": "bytes 0-2047/2048" },
            });
          }
          return new Response("miss", { status: 404 });
        },
      },
    };

    const result = await modiplayProviderModule.resolve(
      {
        title: { id: "tmdb:438631", kind: "movie", title: "Dune", tmdbId: "438631" },
        mediaKind: "movie",
        intent: "play",
        allowedRuntimes: ["direct-http"],
      },
      context,
    );

    expect(result.status).toBe("resolved");
    expect(result.streamReachabilityVerified).toBe(true);
    expect(result.streams).toHaveLength(1);
    expect(result.streams[0]?.url).toBe("https://cdn-fs.example/play/mufm/master.txt");
    expect(result.streams[0]?.headers?.Referer).toBe("https://filesunny-play.com/mufm");
    expect(requests.some((href) => href.endsWith("seg-1.woff2"))).toBe(true);
  });

  test("rejects extremely short complete placeholder playlists and selects next verified slot", async () => {
    const embedHtml = `
      <div class="srv-item active" data-platform="vsembed" data-code="short1"></div>
      <div class="srv-item" data-platform="todayfiles" data-code="real2"></div>
    `;
    const context: ProviderRuntimeContext = {
      providerId: "modiplay",
      now: () => "2026-12-29T00:00:00.000Z",
      fetch: {
        runtime: "direct-http",
        fetch: async (url: string | URL | Request) => {
          const href = url instanceof Request ? url.url : url.toString();
          if (href === "https://rozgarlelo.modiplay.xyz/embed/tmdb/tv?id=1396&s=1&e=2") {
            return new Response(embedHtml, { status: 200 });
          }
          if (
            href === "https://rozgarlelo.modiplay.xyz/proxy.php?p=vsembed&c=short1&noredirect=1"
          ) {
            return new Response(
              `<script>var SEG_REF="https:\\/\\/vsembed.com\\/short1";var src="https:\\/\\/cdn-short.example\\/master.txt";</script>`,
              { status: 200 },
            );
          }
          if (
            href === "https://rozgarlelo.modiplay.xyz/proxy.php?p=todayfiles&c=real2&noredirect=1"
          ) {
            return new Response(
              `<script>var SEG_REF="https:\\/\\/todayfiles-play.com\\/real2";var src="https:\\/\\/cdn-real.example\\/master.txt";</script>`,
              { status: 200 },
            );
          }
          if (href === "https://cdn-short.example/master.txt") {
            return new Response(MASTER, { status: 200 });
          }
          if (href === "https://cdn-short.example/index-1080p.txt") {
            return new Response(
              "#EXTM3U\n#EXT-X-TARGETDURATION:4\n#EXTINF:4.0,\nshort.woff2\n#EXT-X-ENDLIST\n",
              { status: 200 },
            );
          }
          if (href === "https://cdn-real.example/master.txt") {
            return new Response(MASTER, { status: 200 });
          }
          if (href === "https://cdn-real.example/index-1080p.txt") {
            return new Response(
              "#EXTM3U\n#EXT-X-TARGETDURATION:10\n#EXTINF:40.0,\nreal.woff2\n#EXT-X-ENDLIST\n",
              { status: 200 },
            );
          }
          if (
            href === "https://cdn-short.example/short.woff2" ||
            href === "https://cdn-real.example/real.woff2"
          ) {
            return new Response(SEGMENT, {
              status: 206,
              headers: { "content-type": "video/mp4", "content-range": "bytes 0-2047/2048" },
            });
          }
          return new Response("miss", { status: 404 });
        },
      },
    };

    const result = await modiplayProviderModule.resolve(TV_INPUT, context);
    expect(result.status).toBe("resolved");
    expect(result.streamReachabilityVerified).toBe(true);
    expect(result.streams).toHaveLength(1);
    expect(result.streams[0]?.url).toBe("https://cdn-real.example/master.txt");
    expect(result.streams[0]?.headers?.Referer).toBe("https://todayfiles-play.com/real2");
  });

  test("rejects private-network master URLs and foreign SEG_REF origins", () => {
    expect(
      extractModiplayMaster(
        `<script>var src="https:\\/\\/127.0.0.1\\/play\\/x\\/master.txt";</script>`,
      ),
    ).toBeUndefined();
    expect(
      extractModiplayMaster(
        `<script>var SEG_REF="https:\\/\\/evil.example\\/steal";var src="https:\\/\\/cdn.example\\/play\\/x\\/master.txt";</script>`,
        "https://filesunny-play.com",
      ),
    ).toEqual({
      masterUrl: "https://cdn.example/play/x/master.txt",
      referer: "https://filesunny-play.com/",
    });
  });
});
test("same master with distinct referers can recover after a segment refusal", async () => {
  const acceptedReferer = "https://filesunny-play.com/9hl7";
  const attempts: string[] = [];
  const result = await modiplayProviderModule.resolve(TV_INPUT, {
    now: () => new Date(0).toISOString(),
    fetch: {
      runtime: "direct-http",
      fetch: async (input, init) => {
        const url = new URL(String(input));
        if (url.pathname.includes("/embed/"))
          return new Response(
            EMBED_HTML + '<div data-platform="filesunny" data-code="other"></div>',
          );
        if (url.pathname === "/proxy.php")
          return new Response(
            url.searchParams.get("p") === "filesunny"
              ? PROXY_HTML.replace("vsembed.com", "filesunny-play.com")
              : PROXY_HTML,
          );
        if (url.pathname.endsWith("master.txt")) return new Response(MASTER);
        if (url.pathname.endsWith("index-1080p.txt")) return new Response(CHILD);
        const ref = new Headers(init?.headers).get("referer") ?? "";
        attempts.push(ref);
        return ref === acceptedReferer
          ? new Response(SEGMENT, { status: 206 })
          : new Response("refused", { status: 403 });
      },
    },
  });
  expect(attempts).toContain("https://vsembed.com/9hl7");
  expect(attempts).toContain(acceptedReferer);
  expect(
    result.streams.find((stream) => stream.id === result.selectedStreamId)?.headers?.Referer,
  ).toBe(acceptedReferer);
  expect(result.streamReachabilityVerified).toBe(true);
});
