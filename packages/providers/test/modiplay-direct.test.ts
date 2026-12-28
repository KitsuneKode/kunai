import { describe, expect, test } from "bun:test";

import type { ProviderResolveInput, ProviderRuntimeContext } from "@kunai/types";

import {
  extractModiplayMaster,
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
});
