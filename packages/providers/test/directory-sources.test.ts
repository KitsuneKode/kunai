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
    sources: [
      { ...film.sources[0], url: "//other.example/api/v1/proxy/hls/x" },
      { ...film.sources[0], url: "https://127.0.0.1/playlists/movie/550/1080p.m3u8" },
      { ...film.sources[0], url: "http://cdn.example/playlists/movie/550/1080p.m3u8" },
    ],
  });
  expect((await invalid.resolve(movie)).status).toBe("exhausted");
  expect(invalid.paths).toHaveLength(1);
});
test("Cyneva rejects extremely short complete placeholder playlists in favor of the next verified candidate", async () => {
  const shortCompleteMedia =
    "#EXTM3U\n#EXT-X-VERSION:3\n#EXT-X-TARGETDURATION:4\n#EXTINF:4.0,\nshort-seg.ts\n#EXT-X-ENDLIST\n";
  const fullCompleteMedia =
    "#EXTM3U\n#EXT-X-VERSION:3\n#EXT-X-TARGETDURATION:10\n" +
    "#EXTINF:10.0,\nfull-seg-1.ts\n#EXTINF:10.0,\nfull-seg-2.ts\n" +
    "#EXTINF:10.0,\nfull-seg-3.ts\n#EXTINF:10.0,\nfull-seg-4.ts\n#EXT-X-ENDLIST\n";
  const masterFor = (variant: string) =>
    `#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=3000000,RESOLUTION=1920x1080\n${variant}\n`;

  const paths: string[] = [];
  const context: ProviderRuntimeContext = {
    now: () => new Date(0).toISOString(),
    fetch: {
      runtime: "direct-http",
      fetch: async (input) => {
        const url = new URL(String(input));
        paths.push(url.pathname);
        if (url.pathname === "/api/v1/streams/movie/289") {
          return Response.json({
            media: { type: "movie", tmdbId: 289, originalLanguage: "en" },
            sources: [
              {
                providerId: "vidrock",
                kind: "hls",
                url: "/api/v1/proxy/hls/placeholder-master?token=a",
                quality: "1080p",
                languages: ["en"],
              },
              {
                providerId: "vidrock",
                kind: "hls",
                url: "/api/v1/proxy/hls/real-master?token=b",
                quality: "720p",
                languages: ["en"],
              },
            ],
            subtitles: [],
          });
        }
        if (url.pathname.endsWith("/placeholder-master"))
          return new Response(masterFor("/api/v1/proxy/hls/placeholder-variant?token=a"));
        if (url.pathname.endsWith("/placeholder-variant")) return new Response(shortCompleteMedia);
        if (url.pathname.endsWith("/real-master"))
          return new Response(masterFor("/api/v1/proxy/hls/real-variant?token=b"));
        if (url.pathname.endsWith("/real-variant")) return new Response(fullCompleteMedia);
        if (url.pathname.endsWith("/short-seg.ts") || url.pathname.endsWith("/full-seg-1.ts")) {
          const ts = new Uint8Array(2048);
          ts[0] = 0x47;
          ts[188] = 0x47;
          ts[376] = 0x47;
          return new Response(ts, { status: 206 });
        }
        return new Response("miss", { status: 404 });
      },
    },
  };
  const entry = SOURCE_ROSTER.find((row) => row.id === "cyneva");
  if (!entry) throw new Error("missing cyneva");
  const result = await (
    await entry.load()
  ).resolve(
    {
      ...movie,
      title: { id: "tmdb:289", title: "Casablanca", kind: "movie" },
    },
    context,
  );
  expect(result.status).toBe("resolved");
  expect(result.streamReachabilityVerified).toBe(true);
  expect(result.streams).toHaveLength(1);
  expect(result.streams[0]?.url).toContain("/real-master?token=b");
  expect(paths).toContain("/api/v1/proxy/hls/full-seg-1.ts");
  expect(paths).not.toContain("/api/v1/proxy/hls/short-seg.ts");
});
test("Cyneva accepts verified direct public HTTPS HLS URLs without leaking site headers", async () => {
  const seenHeaders = new Map<string, Headers>();
  const context: ProviderRuntimeContext = {
    now: () => new Date(0).toISOString(),
    fetch: {
      runtime: "direct-http",
      fetch: async (input, init) => {
        const url = new URL(String(input));
        seenHeaders.set(url.hostname + url.pathname, new Headers(init?.headers));
        if (url.pathname === "/api/v1/streams/movie/582") {
          return Response.json({
            media: {
              type: "movie",
              tmdbId: 582,
              originalLanguage: "de",
              preferredLanguage: "de",
            },
            sources: [
              {
                providerId: "cinejoy",
                kind: "hls",
                url: "https://cdn.example/playlists/movie/582/1080p.m3u8",
                quality: "1080p",
                languages: ["de"],
              },
            ],
            subtitles: [],
          });
        }
        if (url.hostname === "cdn.example" && url.pathname.endsWith("1080p.m3u8")) {
          return new Response(
            "#EXTM3U\n#EXT-X-TARGETDURATION:10\n#EXTINF:40.0,\nseg0.ts\n#EXT-X-ENDLIST\n",
          );
        }
        if (url.hostname === "cdn.example" && url.pathname.endsWith("seg0.ts")) {
          const ts = new Uint8Array(2048);
          ts[0] = 0x47;
          ts[188] = 0x47;
          ts[376] = 0x47;
          return new Response(ts, { status: 206 });
        }
        return new Response("miss", { status: 404 });
      },
    },
  };
  const entry = SOURCE_ROSTER.find((row) => row.id === "cyneva");
  if (!entry) throw new Error("missing cyneva");
  const result = await (
    await entry.load()
  ).resolve(
    {
      ...movie,
      title: { id: "tmdb:582", title: "The Lives of Others", kind: "movie" },
    },
    context,
  );
  expect(result.status).toBe("resolved");
  expect(result.streamReachabilityVerified).toBe(true);
  expect(result.streams[0]?.url).toBe("https://cdn.example/playlists/movie/582/1080p.m3u8");
  expect(result.streams[0]?.headers?.Origin).toBeUndefined();
  expect(result.streams[0]?.headers?.Referer).toBeUndefined();
  const cdnHeaders = seenHeaders.get("cdn.example/playlists/movie/582/1080p.m3u8");
  expect(cdnHeaders?.get("origin")).toBeNull();
  expect(cdnHeaders?.get("referer")).toBeNull();
});
test("Cyneva prefers language-matching streams ahead of foreign-dub upstreams and keeps distinct sibling servers", async () => {
  const result = await fixture("cyneva", {
    media: { type: "tv", tmdbId: 1396, season: 1, episode: 1, originalLanguage: "en" },
    sources: [
      {
        providerId: "kkphim",
        kind: "hls",
        url: "https://vi.example/index.m3u8",
        quality: "1080p",
        languages: ["vi"],
      },
      {
        providerId: "vidrock",
        kind: "hls",
        url: "/api/v1/proxy/hls/dead?token=a",
        quality: "1080p",
        languages: ["en"],
      },
      {
        providerId: "vidrock",
        kind: "hls",
        url: "/api/v1/proxy/hls/example?token=b",
        quality: "1080p",
        languages: ["en"],
      },
    ],
    subtitles: [],
  }).resolve({
    ...movie,
    mediaKind: "series",
    title: { id: "tmdb:1396", title: "Breaking Bad", kind: "series" },
    episode: { season: 1, episode: 1 },
  });
  expect(result.status).toBe("resolved");
  expect(result.streamReachabilityVerified).toBe(true);
  expect(result.streams.find((stream) => stream.id === result.selectedStreamId)?.url).toContain(
    "/api/v1/proxy/hls/example?token=b",
  );
});
test("Cyneva uses cinejoy_ultra as a verified fallback behind other upstreams while keeping peachify skipped", async () => {
  const onlyFallback = await fixture("cyneva", {
    media: { type: "tv", tmdbId: 95396, season: 2, episode: 1, originalLanguage: "en" },
    sources: [
      {
        providerId: "peachify",
        kind: "hls",
        url: "/api/v1/proxy/hls/peachify-example?token=p",
        quality: "1080p",
        languages: ["en"],
      },
      {
        providerId: "cinejoy_ultra",
        kind: "hls",
        url: "/api/v1/proxy/hls/ultra-example?token=u",
        quality: "1080p",
        languages: ["en"],
      },
    ],
    subtitles: [],
  }).resolve({
    ...movie,
    mediaKind: "series",
    title: { id: "tmdb:95396", title: "Severance", kind: "series" },
    episode: { season: 2, episode: 1 },
  });
  expect(onlyFallback.status).toBe("resolved");
  expect(onlyFallback.streamReachabilityVerified).toBe(true);
  expect(onlyFallback.streams[0]?.url).toContain("/api/v1/proxy/hls/ultra-example?token=u");

  const withPrimary = await fixture("cyneva", {
    media: { type: "tv", tmdbId: 1396, season: 1, episode: 1, originalLanguage: "en" },
    sources: [
      {
        providerId: "cinejoy_ultra",
        kind: "hls",
        url: "/api/v1/proxy/hls/ultra-example?token=u",
        quality: "1080p",
        languages: ["en"],
      },
      {
        providerId: "cinejoy",
        kind: "hls",
        url: "/api/v1/proxy/hls/primary-example?token=c",
        quality: "1080p",
        languages: ["en"],
      },
    ],
    subtitles: [],
  }).resolve({
    ...movie,
    mediaKind: "series",
    title: { id: "tmdb:1396", title: "Breaking Bad", kind: "series" },
    episode: { season: 1, episode: 1 },
  });
  expect(withPrimary.status).toBe("resolved");
  expect(
    withPrimary.streams.find((stream) => stream.id === withPrimary.selectedStreamId)?.url,
  ).toContain("/api/v1/proxy/hls/primary-example?token=c");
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
test("Cyneva honors language by default and keeps user overrides across different qualities", async () => {
  const catalog = {
    media: { ...film.media, originalLanguage: "ja" },
    sources: [
      {
        ...film.sources[0],
        providerId: "intl",
        languages: ["hi"],
        url: "https://cdn.example/hindi.m3u8",
      },
      { ...film.sources[0], providerId: "local", languages: ["ja"], quality: "720p" },
    ],
  };
  const { resolve } = fixture("cyneva", catalog);
  const initial = await resolve(movie);
  const foreign = initial.streams.find((s) => s.url?.endsWith("hindi.m3u8"));
  expect(foreign?.sourceId).toBeDefined();
  expect(initial.selectedStreamId).not.toBe(foreign?.id);
  for (const pin of [
    { qualityPreference: "1080p" },
    { preferredSourceId: foreign?.sourceId },
    { preferredStreamId: foreign?.id },
  ]) {
    expect((await resolve({ ...movie, ...pin })).selectedStreamId).toBe(foreign?.id);
  }
});
