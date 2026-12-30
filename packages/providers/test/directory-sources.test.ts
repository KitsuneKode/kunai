import { expect, test } from "bun:test";

import type { ProviderRuntimeContext, ProviderResolveInput } from "@kunai/types";

import { SOURCE_ROSTER } from "../src/source-roster";

const movie: ProviderResolveInput = {
  title: { id: "tmdb:550", title: "Fight Club", kind: "movie" },
  intent: "play",
  mediaKind: "movie",
  allowedRuntimes: ["direct-http"],
};
const anime: ProviderResolveInput = {
  ...movie,
  title: { id: "anilist:20", title: "Naruto", kind: "anime" },
  mediaKind: "anime",
  episode: { episode: 3 },
};
const playlist = "#EXTM3U\n#EXTINF:4,\nseg.ts\n";
function fixture(source: string, catalog: unknown, status = 206) {
  const paths: string[] = [];
  const context: ProviderRuntimeContext = {
    now: () => new Date(0).toISOString(),
    fetch: {
      runtime: "direct-http",
      fetch: async (input) => {
        const url = new URL(String(input));
        paths.push(url.pathname + url.search);
        if (url.hostname === "animelok.cc" || url.pathname.startsWith("/api/v1/streams/"))
          return Response.json(catalog);
        if (url.pathname.endsWith("/dead")) return new Response(null, { status: 403 });
        if (url.pathname.startsWith("/video/")) return new Response("");
        if (url.pathname === "/player/index.php")
          return Response.json({ hls: true, videoSource: "https://cdn.example/master.m3u8" });
        if (url.pathname.endsWith("seg.ts")) return new Response(new Uint8Array(2048), { status });
        return new Response(playlist, { headers: { "content-type": "application/octet-stream" } });
      },
    },
  };
  return {
    paths,
    resolve: async (input: ProviderResolveInput) => {
      const entry = SOURCE_ROSTER.find((row) => row.id === source);
      if (!entry) throw new Error("missing " + source);
      return (await entry.load()).resolve(input, context);
    },
  };
}
const film = {
  media: { type: "movie", tmdbId: 550 },
  sources: [
    {
      providerId: "vpn84",
      kind: "hls",
      url: "/api/v1/proxy/hls/example?token=test",
      quality: "1080p",
      languages: ["en"],
    },
  ],
  subtitles: [{ url: "/api/v1/proxy/subtitle?token=test", lang: "en", format: "vtt" }],
};
const show = {
  success: true,
  servers: [
    { source: "animesalt", url: "https://ravok.buzz/video/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa" },
  ],
};
test("Cyneva retains the API origin, quality and subtitles and probes the media", async () => {
  const { paths, resolve } = fixture("cyneva", film);
  const result = await resolve(movie);
  expect(paths[0]).toBe("/api/v1/streams/movie/550");
  expect(result.streamReachabilityVerified).toBe(true);
  expect(result.streams[0]).toMatchObject({
    url: "https://api.cyneva.space/api/v1/proxy/hls/example?token=test",
    qualityLabel: "1080p",
  });
  expect(result.subtitles[0]?.language).toBe("en");
  expect(paths).toContain("/api/v1/proxy/hls/seg.ts");
});
test("Cyneva keeps title captions when the first server refuses", async () => {
  const { resolve } = fixture("cyneva", {
    ...film,
    sources: [
      { ...film.sources[0], url: "/api/v1/proxy/hls/dead?token=test" },
      { ...film.sources[0], providerId: "vidrock" },
    ],
  });
  const result = await resolve(movie);
  expect(result.streams[0]?.url).toContain("example?token=test");
  expect(result.subtitles[0]?.sourceId).toBe(result.streams[0]?.sourceId);
  expect(result.variants?.find((item) => item.selected)?.subtitleIds).toHaveLength(1);
});
test("Cyneva rejects another episode and paths that escape the proxy", async () => {
  const { paths, resolve } = fixture("cyneva", {
    ...film,
    media: { type: "tv", tmdbId: 550, season: 2, episode: 1 },
  });
  const result = await resolve({
    ...movie,
    mediaKind: "series",
    title: { ...movie.title, kind: "series" },
    episode: { season: 2, episode: 3 },
  });
  expect(result.status).toBe("exhausted");
  expect(paths).toEqual(["/api/v1/streams/tv/550?season=2&episode=3"]);
  const invalid = fixture("cyneva", {
    ...film,
    sources: [{ ...film.sources[0], url: "//other.example/api/v1/proxy/hls/x" }],
  });
  expect((await invalid.resolve(movie)).status).toBe("exhausted");
  expect(invalid.paths).toHaveLength(1);
});
test("AnimeLok uses the exact AniList episode and requires a real media probe", async () => {
  const { paths, resolve } = fixture("animelok", show);
  const result = await resolve(anime);
  expect(paths[0]).toBe("/api/servers?id=20&ep=3");
  expect(result.streamReachabilityVerified).toBe(true);
  expect(paths).toContain("/seg.ts");
  expect(result.providerId).toBe("animelok");
});
test("AnimeLok refuses unrelated embeds and missing AniList identity", async () => {
  const { paths, resolve } = fixture("animelok", {
    ...show,
    servers: [
      {
        source: "animesalt",
        url: "https://ravok.buzz.other.example/video/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
      },
    ],
  });
  expect((await resolve({ ...anime, title: { ...anime.title, id: "20" } })).status).toBe(
    "exhausted",
  );
  expect(paths).toHaveLength(0);
  expect((await resolve(anime)).status).toBe("exhausted");
  expect(paths).toHaveLength(1);
});
test("Cyneva rejects an APNG-wrapped TS decoy and resolves the clean TS sibling", async () => {
  const apngWrappedTs = new Uint8Array(2048);
  apngWrappedTs.set([
    0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
  ]);
  apngWrappedTs[122] = 0x47;
  apngWrappedTs[122 + 188] = 0x47;
  apngWrappedTs[122 + 376] = 0x47;

  const cleanTs = new Uint8Array(2048);
  cleanTs[0] = 0x47;
  cleanTs[188] = 0x47;
  cleanTs[376] = 0x47;

  const entry = SOURCE_ROSTER.find((row) => row.id === "cyneva");
  if (!entry) throw new Error("missing cyneva");
  const result = await (
    await entry.load()
  ).resolve(movie, {
    now: () => new Date(0).toISOString(),
    fetch: {
      runtime: "direct-http",
      fetch: async (input) => {
        const url = new URL(String(input));
        if (url.pathname.startsWith("/api/v1/streams/")) {
          return Response.json({
            ...film,
            sources: [
              {
                providerId: "vidrock",
                kind: "hls",
                url: "/api/v1/proxy/hls/apng?token=test",
                quality: "1080p",
              },
              {
                providerId: "vidrock",
                kind: "hls",
                url: "/api/v1/proxy/hls/clean?token=test",
                quality: "720p",
              },
            ],
          });
        }
        if (url.pathname.endsWith("/apng"))
          return new Response("#EXTM3U\n#EXTINF:5,\napng-seg.png\n");
        if (url.pathname.endsWith("/clean"))
          return new Response("#EXTM3U\n#EXTINF:5,\nclean-seg.jpg\n");
        if (url.pathname.endsWith("apng-seg.png")) {
          return new Response(apngWrappedTs, {
            status: 206,
            headers: { "content-type": "image/png" },
          });
        }
        if (url.pathname.endsWith("clean-seg.jpg")) {
          return new Response(cleanTs, {
            status: 206,
            headers: { "content-type": "image/jpeg" },
          });
        }
        return new Response("miss", { status: 404 });
      },
    },
  });
  expect(result.status).toBe("resolved");
  expect(result.streams[0]?.url).toContain("/clean?token=test");
});

test("new sources never resolve denied video segments", async () => {
  for (const [source, catalog, input] of [
    ["cyneva", film, movie],
    ["animelok", show, anime],
  ] as const) {
    const { resolve, paths } = fixture(source, catalog, 403);
    const result = await resolve(input);
    expect(result.status).toBe("exhausted");
    expect(result.failures[0]?.code).toBe("blocked");
    const limited = await fixture(source, catalog, 429).resolve(input);
    expect(limited.failures[0]?.code).toBe("rate-limited");
    expect(paths.some((path) => path.endsWith("seg.ts"))).toBe(true);
  }
});
