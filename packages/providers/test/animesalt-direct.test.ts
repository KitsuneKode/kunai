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
async function attempt(html: string | Record<string, string>, denied = false, request = wanted) {
  const requests: string[] = [];
  const context: ProviderRuntimeContext = {
    now: () => new Date(0).toISOString(),
    fetch: {
      runtime: "direct-http",
      fetch: async (input) => {
        const url = new URL(String(input));
        requests.push(url.pathname);
        if (url.host === "animesalt.pw") {
          const body = typeof html === "string" ? html : html[url.pathname];
          return body ? new Response(body) : new Response("missing", { status: 404 });
        }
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
  return { result: await provider.resolve(request, context), requests };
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
  for (const html of [page.replace("Naruto", "Another"), page.replace("1x3", "1x4")]) {
    const { result, requests } = await attempt(html);
    expect(result.status).toBe("exhausted");
    expect(requests).toHaveLength(1);
  }
});

test("retries the episode fetch once on ECONNRESET but never on HTTP 404", async () => {
  const provider = await SOURCE_ROSTER.find((s) => String(s.id) === "animesalt")?.load();
  if (!provider) throw new Error("missing Anime Salt");

  let resetCalls = 0;
  const resetContext: ProviderRuntimeContext = {
    now: () => new Date(0).toISOString(),
    fetch: {
      runtime: "direct-http",
      fetch: async (input) => {
        const url = new URL(String(input));
        if (url.host === "animesalt.pw") {
          resetCalls += 1;
          if (resetCalls === 1) throw new Error("read ECONNRESET");
          return new Response(page);
        }
        if (url.pathname === "/player/index.php")
          return Response.json({ hls: true, videoSource: "https://cdn.example/master.m3u8" });
        if (url.pathname === "/master.m3u8") return new Response("#EXTM3U\n#EXTINF:6,\nseg.ts\n");
        return new Response(new Uint8Array(2048), { status: 206 });
      },
    },
  };
  expect((await provider.resolve(wanted, resetContext)).status).toBe("resolved");
  expect(resetCalls).toBe(2);

  let notFoundCalls = 0;
  const notFoundContext: ProviderRuntimeContext = {
    now: () => new Date(0).toISOString(),
    fetch: {
      runtime: "direct-http",
      fetch: async () => {
        notFoundCalls += 1;
        return new Response("missing", { status: 404 });
      },
    },
  };
  expect((await provider.resolve(wanted, notFoundContext)).status).toBe("exhausted");
  expect(notFoundCalls).toBe(1);
});

const catalogPage = (path: string, title: string, year: number, extra = "") =>
  page.replace("/episode/naruto-1x3/", path).replace("Naruto", title) +
  `</svg> ${year}</div>${extra}`;
const episodeRequest = (name: string, year: number, episode: number): ProviderResolveInput => ({
  ...wanted,
  title: { id: "anilist:123", title: name, kind: "anime", year },
  episode: { season: 1, episode },
});

test("an absolute episode uses the unique season range from the same series and year", async () => {
  const path = "/episode/long-show-4x108/";
  const series = "/series/long-show/";
  const range = '<a data-season="4">Season 4 • 100-126 (27)</a>';
  const request = episodeRequest("Long Show", 2012, 108);
  const pages = {
    [series]: catalogPage(series, "Long Show", 2012, range),
    [path]: catalogPage(path, "Long Show", 2012),
  };
  const { requests, result } = await attempt(pages, false, request);
  expect(result.streamReachabilityVerified).toBe(true);
  expect(requests.slice(0, 3)).toEqual(["/episode/long-show-1x108/", series, path]);
  for (const listing of [
    pages[series].replace("2012", "2001"),
    pages[series] + range.replace('4"', '5"').replace("Season 4", "Season 5"),
    pages[series].replace("100-126", "120-126"),
  ]) {
    const bad = await attempt({ ...pages, [series]: listing }, false, request);
    expect(bad.requests).not.toContain("/player/index.php");
  }
});
test("a shorter catalog title requires matching series metadata and the exact episode", async () => {
  const path = "/episode/example-show-1x19/";
  const series = "/series/example-show/";
  const request = episodeRequest("Example Show: Another Name", 2019, 19);
  const pages = {
    [series]: catalogPage(
      series,
      "Example Show",
      2019,
      '<a data-season="1">Season 1 • 1-26 (26)</a><a href="https://animesalt.pw/episode/example-show-1x19/">19</a>',
    ),
    [path]: catalogPage(path, "Example Show", 2019),
  };
  expect((await attempt(pages, false, request)).result.streamReachabilityVerified).toBe(true);
  expect(
    (await attempt({ ...pages, [series]: pages[series].replace("1x19", "1x18") }, false, request))
      .requests,
  ).not.toContain(path);
  expect(
    (await attempt({ ...pages, [path]: pages[path].replace("1x19", "1x18") }, false, request))
      .requests,
  ).not.toContain("/player/index.php");
});
test("the movie listing is limited to a matching first episode and release year", async () => {
  const path = "/movies/example-title-the-movie/";
  const pages = { [path]: catalogPage(path, "Example Title: The Movie", 2016) };
  const first = await attempt(pages, false, episodeRequest("Example Title", 2016, 1));
  expect(first.result.streamReachabilityVerified).toBe(true);
  for (const request of [
    episodeRequest("Example Title", 2015, 1),
    episodeRequest("Example Title", 2016, 2),
  ]) {
    expect((await attempt(pages, false, request)).requests).not.toContain("/player/index.php");
  }
});
