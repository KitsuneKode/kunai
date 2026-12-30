import { describe, expect, test } from "bun:test";

import type { ProviderResolveInput, ProviderRuntimeContext } from "@kunai/types";

import {
  anizoneProviderModule,
  buildAnizoneSearchQueries,
  matchAnizoneShow,
  selectAnizoneAudio,
} from "../src/anizone/direct";
import {
  decodeJsSingleQuotedString,
  parseAnizoneEpisodePayload,
  parseAnizoneSearchResults,
  parseAnizoneSeriesEpisodes,
} from "../src/anizone/site";
import { parseHlsMasterAudioRenditions } from "../src/shared/hls-ladder";

const NOW = "2026-12-22T00:00:00.000Z";

function escapeForJsSingleQuoted<T>(value: T): string {
  return JSON.stringify(value).replace(/\\/g, "\\\\").replace(/'/g, "\\'");
}

const SEARCH_HTML = `
<html><body>
<div x-data="{
  items: JSON.parse('${escapeForJsSingleQuoted([
    {
      slug: "47tr68c3",
      url: "https://anizone.to/anime/47tr68c3",
      cover: "https://anizone.to/images/anime/dandadan.jpg",
      main_title: "Dan Da Dan",
      title_list: { "1": "Dan Da Dan", "8": "ダンダダン", "10": "Dandadan" },
      type: "TV Series",
      start_year: 2024,
      episode_count: 12,
    },
    {
      slug: "bad!slug",
      main_title: "Should Be Dropped",
    },
  ])}')
}"></div>
</body></html>`;

const SERIES_HTML = `
<html><body>
<script>const titles = JSON.parse('${escapeForJsSingleQuoted({ "1": "Dan Da Dan" })}');</script>
<div x-data="{ episodes: JSON.parse('${escapeForJsSingleQuoted([
  {
    slug: "1",
    url: "https://anizone.to/anime/47tr68c3/1",
    title_list: { "1": "That's How Love Starts, Ya Know!" },
  },
  {
    slug: "2",
    url: "https://anizone.to/anime/47tr68c3/2",
    title_list: { "1": "That's a Space Alien, Ain't It?!" },
  },
])}') }"></div>
</body></html>`;

const EPISODE_HTML = `
<html><body>
<div x-data="{ player: JSON.parse('${escapeForJsSingleQuoted({
  src: "https://seiryuu.vid-cdn.xyz/f0be4e87-c4f0-48c4-8972-492bb86c7c2c/master.m3u8",
  snapshot: "https://seiryuu.vid-cdn.xyz/f0be4e87-c4f0-48c4-8972-492bb86c7c2c/snapshot.webp",
  storyboard: "https://seiryuu.vid-cdn.xyz/f0be4e87-c4f0-48c4-8972-492bb86c7c2c/storyboard.vtt",
  chapter: "https://seiryuu.vid-cdn.xyz/f0be4e87-c4f0-48c4-8972-492bb86c7c2c/chapters.vtt",
  subtitles: [
    {
      title: "English",
      format: "srt",
      language: "en",
      default: true,
      file: "https://seiryuu.vid-cdn.xyz/f0be4e87-c4f0-48c4-8972-492bb86c7c2c/subtitles/0_en.srt",
    },
    {
      title: "Japanese",
      format: "srt",
      language: "ja",
      file: "https://seiryuu.vid-cdn.xyz/f0be4e87-c4f0-48c4-8972-492bb86c7c2c/subtitles/1_ja.srt",
    },
    {
      title: "Unsafe",
      format: "srt",
      language: "fr",
      file: "http://insecure.example/sub.srt",
    },
  ],
})}') }"></div>
</body></html>`;

const MULTI_AUDIO_MASTER = `#EXTM3U
#EXT-X-VERSION:3
#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="group_audio",NAME="Japanese",DEFAULT=YES,LANGUAGE="ja",CHANNELS="2",URI="audio/0_ja/playlist.m3u8"
#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="group_audio",NAME="English",DEFAULT=YES,LANGUAGE="en",CHANNELS="2",URI="audio/1_en/playlist.m3u8"
#EXT-X-STREAM-INF:BANDWIDTH=4500000,RESOLUTION=1920x1080,AUDIO="group_audio"
video/1080/playlist.m3u8
#EXT-X-STREAM-INF:BANDWIDTH=1200000,RESOLUTION=1280x720,AUDIO="group_audio"
video/720/playlist.m3u8
`;

const SUB_ONLY_MASTER = `#EXTM3U
#EXT-X-VERSION:3
#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="group_audio",NAME="Japanese",DEFAULT=YES,LANGUAGE="ja",CHANNELS="2",URI="audio/0_ja/playlist.m3u8"
#EXT-X-STREAM-INF:BANDWIDTH=1200000,RESOLUTION=1280x720,AUDIO="group_audio"
video/720/playlist.m3u8
`;

const MEDIA_PLAYLIST = `#EXTM3U
#EXT-X-TARGETDURATION:6
#EXTINF:6.0,
00000.ts
`;

const INPUT: ProviderResolveInput = {
  title: {
    id: "anilist:171018",
    kind: "anime",
    title: "Dandadan",
    year: 2024,
    anilistId: "171018",
  },
  episode: { episode: 1 },
  mediaKind: "anime",
  intent: "play",
  allowedRuntimes: ["direct-http"],
};

function contextReturning(
  handler: (url: string, init?: RequestInit) => Response | Promise<Response>,
): ProviderRuntimeContext {
  return {
    providerId: "anizone",
    now: () => NOW,
    fetch: {
      runtime: "direct-http",
      fetch: async (url, init) =>
        handler(url instanceof URL ? url.href : url instanceof Request ? url.url : url, init),
    },
  };
}

function happyContext(
  master = MULTI_AUDIO_MASTER,
  requests: string[] = [],
): ProviderRuntimeContext {
  return contextReturning((url) => {
    requests.push(url);
    if (url.includes("/anime?search=")) {
      return new Response(SEARCH_HTML, { headers: { "content-type": "text/html" } });
    }
    if (url === "https://anizone.to/anime/47tr68c3") {
      return new Response(SERIES_HTML, { headers: { "content-type": "text/html" } });
    }
    if (url === "https://anizone.to/anime/47tr68c3/1") {
      return new Response(EPISODE_HTML, { headers: { "content-type": "text/html" } });
    }
    if (url.endsWith("/master.m3u8")) {
      return new Response(master, {
        headers: { "content-type": "application/vnd.apple.mpegurl" },
      });
    }
    if (url.endsWith("/playlist.m3u8")) {
      return new Response(MEDIA_PLAYLIST, {
        headers: { "content-type": "application/vnd.apple.mpegurl" },
      });
    }
    if (url.endsWith("/00000.ts")) {
      return new Response(new Uint8Array(2048), {
        status: 206,
        headers: { "content-type": "video/mp2t", "content-range": "bytes 0-2047/2048" },
      });
    }
    return new Response("not found", { status: 404 });
  });
}

describe("AniZone parsers", () => {
  test("decodes JS single-quoted escapes including unicode and apostrophes", () => {
    expect(decodeJsSingleQuotedString("It\\'s \\u30c0\\u30f3")).toBe("It's ダン");
  });

  test("parses embedded search items and drops unsafe slugs", () => {
    const rows = parseAnizoneSearchResults(SEARCH_HTML);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      slug: "47tr68c3",
      title: "Dan Da Dan",
      year: 2024,
      episodeCount: 12,
    });
    expect(rows[0]?.altNames).toContain("Dandadan");
  });

  test("parses series episode array with titles", () => {
    const eps = parseAnizoneSeriesEpisodes(SERIES_HTML);
    expect(eps).toEqual([
      { number: 1, slug: "1", title: "That's How Love Starts, Ya Know!" },
      { number: 2, slug: "2", title: "That's a Space Alien, Ain't It?!" },
    ]);
  });

  test("parses episode payload and drops non-HTTPS subtitle URLs", () => {
    const payload = parseAnizoneEpisodePayload(EPISODE_HTML);
    expect(payload?.manifestUrl).toContain("https://seiryuu.vid-cdn.xyz/");
    expect(payload?.subtitles).toHaveLength(2);
    expect(payload?.subtitles.map((s) => s.language)).toEqual(["en", "ja"]);
  });

  test("returns empty/null cleanly on schema drift", () => {
    expect(parseAnizoneSearchResults("<html>no items here</html>")).toEqual([]);
    expect(parseAnizoneSeriesEpisodes("<html>no episodes</html>")).toEqual([]);
    expect(parseAnizoneEpisodePayload("<html>no player</html>")).toBeNull();
  });
});

describe("selectAnizoneAudio", () => {
  test("picks English rendition for dub and Japanese for sub", () => {
    const renditions = parseHlsMasterAudioRenditions(MULTI_AUDIO_MASTER);
    expect(selectAnizoneAudio(renditions, "sub")).toMatchObject({
      presentation: "sub",
      language: "ja",
    });
    expect(selectAnizoneAudio(renditions, "dub")).toMatchObject({
      presentation: "dub",
      language: "en",
    });
  });

  test("falls back honestly to sub when master has no English track", () => {
    const renditions = parseHlsMasterAudioRenditions(SUB_ONLY_MASTER);
    expect(selectAnizoneAudio(renditions, "dub")).toMatchObject({
      presentation: "sub",
      language: "ja",
    });
  });
});

describe("anizoneProviderModule", () => {
  test("searches catalog and lists provider-native episodes", async () => {
    const rows = await anizoneProviderModule.search?.({ query: "dandadan" }, happyContext());
    expect(rows?.[0]).toMatchObject({
      id: "47tr68c3",
      title: "Dan Da Dan",
      year: "2024",
      episodeCount: 12,
      subtitleAvailability: "softsub",
    });
    const eps = await anizoneProviderModule.listEpisodes?.({ title: INPUT.title }, happyContext());
    expect(eps).toHaveLength(12);
    expect(eps?.[0]).toMatchObject({
      index: 1,
      name: "That's How Love Starts, Ya Know!",
      providerEpisodeIdentity: { providerId: "anizone", value: "1" },
    });
  });

  test("resolves sub as 1080p HLS master with soft subtitles and verified reachability", async () => {
    const requests: string[] = [];
    const result = await anizoneProviderModule.resolve(
      INPUT,
      happyContext(MULTI_AUDIO_MASTER, requests),
    );
    expect(requests.filter((url) => url.endsWith("/master.m3u8"))).toHaveLength(1);
    expect(requests.some((url) => url.endsWith("/00000.ts"))).toBe(true);
    expect(result.status).toBe("resolved");
    expect(result.streamReachabilityVerified).toBe(true);
    expect(result.streams[0]).toMatchObject({
      protocol: "hls",
      qualityLabel: "1080p",
      qualityRank: 1080,
      presentation: "sub",
      audioLanguages: ["ja"],
      subtitleDelivery: "external",
      headers: {
        Referer: "https://anizone.to/",
        Origin: "https://anizone.to",
      },
    });
    expect(result.subtitles.map((s) => s.language)).toEqual(["en", "ja"]);
    expect(
      result.trace.events?.some(
        (e) => e.type === "inventory:audio-modes" && e.attributes?.modes === "sub,dub",
      ),
    ).toBe(true);
  });

  test("resolves dub when English rendition exists and emits audio:fallback when missing", async () => {
    const dubRes = await anizoneProviderModule.resolve(
      { ...INPUT, preferredAudioLanguage: "en" },
      happyContext(MULTI_AUDIO_MASTER),
    );
    expect(dubRes.status).toBe("resolved");
    expect(dubRes.streams[0]?.presentation).toBe("dub");
    expect(dubRes.streams[0]?.audioLanguages).toEqual(["en"]);

    const fallbackRes = await anizoneProviderModule.resolve(
      { ...INPUT, preferredAudioLanguage: "en" },
      happyContext(SUB_ONLY_MASTER),
    );
    expect(fallbackRes.status).toBe("resolved");
    expect(fallbackRes.streams[0]?.presentation).toBe("sub");
    expect(fallbackRes.trace.events?.some((e) => e.type === "audio:fallback")).toBe(true);
  });

  test("normalizes backtick apostrophes and retries search with title aliases", async () => {
    const queries: string[] = [];
    const frierenHtml = `<html><body><div x-data="{ items: JSON.parse('${escapeForJsSingleQuoted([
      {
        slug: "mdkytdqp",
        main_title: "Sousou no Frieren",
        title_list: { "1": "Frieren: Beyond Journey`s End", "2": "Sousou no Frieren" },
        type: "TV Series",
        start_year: 2023,
        episode_count: 28,
      },
    ])}') }"></div></body></html>`;
    const parsed = parseAnizoneSearchResults(frierenHtml);
    expect(parsed[0]?.englishTitle).toBe("Frieren: Beyond Journey's End");

    const ctx = contextReturning((url) => {
      if (url.includes("/anime?search=")) {
        const q = new URL(url).searchParams.get("search") ?? "";
        queries.push(q);
        return new Response(q === "Frieren" ? frierenHtml : "<html></html>");
      }
      if (url === "https://anizone.to/anime/mdkytdqp/1") return new Response(EPISODE_HTML);
      if (url.endsWith("/master.m3u8")) return new Response(MULTI_AUDIO_MASTER);
      if (url.endsWith(".m3u8")) return new Response(MEDIA_PLAYLIST);
      return new Response(new Uint8Array(2048).fill(0x47), {
        status: 206,
        headers: { "content-type": "video/mp2t", "content-range": "bytes 0-2047/2048" },
      });
    });
    const res = await anizoneProviderModule.resolve(
      {
        ...INPUT,
        title: {
          id: "anilist:154587",
          kind: "anime",
          title: "Frieren: Beyond Journey's End",
          year: 2023,
          anilistId: "154587",
        },
      },
      ctx,
    );
    expect(queries).toEqual(["Frieren: Beyond Journey's End", "Frieren"]);
    expect(res.status).toBe("resolved");
  });

  test("fails cleanly on refused stream host, schema drift, and non-anime titles", async () => {
    const deadStreamCtx = contextReturning((url) => {
      if (url.includes("/anime?search=")) return new Response(SEARCH_HTML);
      if (url === "https://anizone.to/anime/47tr68c3/1") return new Response(EPISODE_HTML);
      return new Response("forbidden", { status: 403 });
    });
    const dead = await anizoneProviderModule.resolve(INPUT, deadStreamCtx);
    expect(dead.status).toBe("exhausted");
    expect(dead.failures[0]?.code).toBe("not-found");

    const driftCtx = contextReturning((url) => {
      if (url.includes("/anime?search=")) return new Response(SEARCH_HTML);
      return new Response("<html>changed markup</html>");
    });
    const drift = await anizoneProviderModule.resolve(INPUT, driftCtx);
    expect(drift.status).toBe("exhausted");
    expect(drift.failures[0]?.code).toBe("parse-failed");

    const movie = await anizoneProviderModule.resolve(
      { ...INPUT, mediaKind: "movie" },
      happyContext(),
    );
    expect(movie.status).toBe("exhausted");
    expect(movie.failures[0]?.code).toBe("unsupported-title");
  });
});

test("retries HTML fetches once on ECONNRESET but never on HTTP 404", async () => {
  let searchCalls = 0;
  const resetCtx = contextReturning((url) => {
    if (url.includes("/anime?search=")) {
      searchCalls += 1;
      if (searchCalls === 1) throw new Error("read ECONNRESET");
      return new Response(SEARCH_HTML, { headers: { "content-type": "text/html" } });
    }
    if (url === "https://anizone.to/anime/47tr68c3/1") {
      return new Response(EPISODE_HTML, { headers: { "content-type": "text/html" } });
    }
    if (url.endsWith("/master.m3u8")) return new Response(MULTI_AUDIO_MASTER);
    if (url.endsWith("/playlist.m3u8")) return new Response(MEDIA_PLAYLIST);
    return new Response(new Uint8Array(2048), {
      status: 206,
      headers: { "content-type": "video/mp2t", "content-range": "bytes 0-2047/2048" },
    });
  });
  const ok = await anizoneProviderModule.resolve(INPUT, resetCtx);
  expect(ok.status).toBe("resolved");
  expect(searchCalls).toBe(2);

  let notFoundCalls = 0;
  const notFoundCtx = contextReturning((url) => {
    if (url.includes("/anime?search=")) {
      notFoundCalls += 1;
      return new Response("missing", { status: 404 });
    }
    return new Response("miss", { status: 404 });
  });
  const missing = await anizoneProviderModule.resolve(INPUT, notFoundCtx);
  expect(missing.status).toBe("exhausted");
  expect(notFoundCalls).toBe(1);
});

test("an unfinished list of escapes is refused at once", () => {
  // Reading each escape two ways doubled the work with every one: 40 took hours.
  const page = `items: JSON.parse('${"\\!".repeat(5000)}`;
  expect(parseAnizoneSearchResults(page)).toEqual([]);
});

describe("AniZone title matching and query expansion", () => {
  test("expands hyphenated and colon-split titles while keeping query order bounded", () => {
    expect(
      buildAnizoneSearchQueries({ id: "anilist:457", kind: "anime", title: "Mushi-Shi" }),
    ).toEqual(["Mushi-Shi", "Mushishi", "Mushi Shi"]);

    expect(
      buildAnizoneSearchQueries({
        id: "anilist:101922",
        kind: "anime",
        title: "Demon Slayer: Kimetsu no Yaiba",
      }),
    ).toEqual(["Demon Slayer: Kimetsu no Yaiba", "Demon Slayer", "Kimetsu no Yaiba"]);

    expect(
      buildAnizoneSearchQueries({
        id: "anilist:154587",
        kind: "anime",
        title: "Frieren: Beyond Journey's End",
        aliases: ["A1", "A2", "A3", "A4", "A5"],
      }),
    ).toHaveLength(5);
  });

  test("matches hyphen-collapsed names like Mushi-Shi to Mushishi without crossing years", () => {
    const rows = [
      {
        slug: "mushishi1",
        title: "Mushishi",
        altNames: ["Mushishi"],
        type: "TV Series",
        year: 2005,
        episodeCount: 26,
      },
      {
        slug: "mushishi2",
        title: "Mushishi",
        altNames: ["Mushishi"],
        type: "TV Series",
        year: 2014,
        episodeCount: 10,
      },
    ];
    expect(matchAnizoneShow(rows, { title: "Mushi-Shi", year: 2005 })?.slug).toBe("mushishi1");
    expect(matchAnizoneShow(rows, { title: "Mushi-Shi" })).toBeNull();
    expect(matchAnizoneShow(rows, { title: "Mushi-Shi", year: 2020 })).toBeNull();
  });

  test("matches movie titles with ': The Movie' suffix only for matching-year movie rows", () => {
    const movieRow = {
      slug: "silentv1",
      title: "Koe no Katachi",
      englishTitle: "A Silent Voice: The Movie (2016)",
      altNames: ["A Silent Voice: The Movie (2016)"],
      type: "Movie",
      year: 2016,
      episodeCount: 1,
    };
    expect(matchAnizoneShow([movieRow], { title: "A Silent Voice", year: 2016 })?.slug).toBe(
      "silentv1",
    );
    // Must not match without matching year or when row is a TV series.
    expect(matchAnizoneShow([movieRow], { title: "A Silent Voice", year: 2020 })).toBeNull();
    expect(matchAnizoneShow([movieRow], { title: "A Silent Voice" })).toBeNull();
    expect(
      matchAnizoneShow([{ ...movieRow, type: "TV Series", episodeCount: 12 }], {
        title: "A Silent Voice",
        year: 2016,
      }),
    ).toBeNull();
  });

  test("never lets fallback tiers override an ambiguous exact match", () => {
    const twins = [
      { slug: "dup1aaaa", title: "Mushi-Shi", altNames: [], year: 2005 },
      { slug: "dup2bbbb", title: "Mushi-Shi", altNames: [], year: 2005 },
    ];
    expect(matchAnizoneShow(twins, { title: "Mushi-Shi", year: 2005 })).toBeNull();
  });

  test("resolves Mushi-Shi when search only succeeds on the collapsed query", async () => {
    const queries: string[] = [];
    const mushishiHtml = `<html><body><div x-data="{ items: JSON.parse('${escapeForJsSingleQuoted([
      {
        slug: "mush1234",
        main_title: "Mushishi",
        title_list: { "1": "Mushishi" },
        type: "TV Series",
        start_year: 2005,
        episode_count: 26,
      },
    ])}') }"></div></body></html>`;
    const ctx = contextReturning((url) => {
      if (url.includes("/anime?search=")) {
        const q = new URL(url).searchParams.get("search") ?? "";
        queries.push(q);
        return new Response(q === "Mushishi" ? mushishiHtml : "<html></html>");
      }
      if (url === "https://anizone.to/anime/mush1234/1") return new Response(EPISODE_HTML);
      if (url.endsWith("/master.m3u8")) return new Response(SUB_ONLY_MASTER);
      if (url.endsWith(".m3u8")) return new Response(MEDIA_PLAYLIST);
      return new Response(new Uint8Array(2048).fill(0x47), {
        status: 206,
        headers: { "content-type": "video/mp2t", "content-range": "bytes 0-2047/2048" },
      });
    });

    const res = await anizoneProviderModule.resolve(
      {
        ...INPUT,
        title: { id: "anilist:457", kind: "anime", title: "Mushi-Shi", year: 2005 },
      },
      ctx,
    );
    expect(queries).toEqual(["Mushi-Shi", "Mushishi"]);
    expect(res.status).toBe("resolved");
    expect(res.externalIds?.providerNativeIds?.anizone).toBe("mush1234");
  });
});
