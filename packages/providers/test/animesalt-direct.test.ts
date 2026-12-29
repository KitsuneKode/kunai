import { expect, test } from "bun:test";

import type { ProviderRuntimeContext, ProviderResolveInput } from "@kunai/types";

import { SOURCE_ROSTER } from "../src/source-roster";

const wanted: ProviderResolveInput = {
  title: { id: "anilist:20", kind: "anime", title: "Naruto" },
  mediaKind: "anime",
  episode: { episode: 3, season: 1 },
  intent: "play",
  allowedRuntimes: ["direct-http"],
};
const page =
  '<meta property="og:url" content="https://animesalt.pw/episode/naruto-1x3/" /><h1>Naruto</h1><iframe src="https://ravok.buzz/video/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"></iframe>';
async function attempt(html: string, denied = false) {
  const requests: string[] = [];
  const context: ProviderRuntimeContext = {
    now: () => new Date(0).toISOString(),
    fetch: {
      runtime: "direct-http",
      fetch: async (input) => {
        const url = new URL(String(input));
        requests.push(url.pathname);
        if (url.host === "animesalt.pw") return new Response(html);
        if (url.pathname === "/player/index.php")
          return Response.json({ hls: true, videoSource: "https://cdn.example/master.m3u8" });
        if (url.pathname === "/master.m3u8") return new Response("#EXTM3U\n#EXTINF:6,\nseg.ts\n");
        if (url.pathname === "/seg.ts")
          return new Response(new Uint8Array(2048), { status: denied ? 403 : 206 });
        return new Response("");
      },
    },
  };
  const provider = await SOURCE_ROSTER.find((s) => String(s.id) === "animesalt")?.load();
  if (!provider) throw new Error("missing Anime Salt");
  return { result: await provider.resolve(wanted, context), requests };
}
test("checks the requested episode and segment before returning Anime Salt", async () => {
  const { result, requests } = await attempt(page);
  expect(requests[0]).toBe("/episode/naruto-1x3/");
  expect(requests).toContain("/seg.ts");
  expect(result.streamReachabilityVerified).toBe(true);
  expect(result.providerId).toBe("animesalt");
  expect((await attempt(page, true)).result.status).toBe("exhausted");
});
test("wrong title or episode cannot reach the player", async () => {
  for (const html of [
    page.replace("Naruto", "Another"),
    page.replace("1x3", "1x4"),
    page.replace("animesalt.pw", "animesalt.cx"),
  ]) {
    const { result, requests } = await attempt(html);
    expect(result.status).toBe("exhausted");
    expect(requests).toHaveLength(1);
  }
});
