import { afterEach, describe, expect, test } from "bun:test";

import {
  animeggProviderModule,
  locateAnimeggShow,
  matchAnimeggCatalogTitle,
  parseAnimeggRetryAfterMs,
  resolveAnimeggSlug,
  setAnimeggRetrySleepForTest,
  selectAnimeggTab,
} from "../src/animegg/direct";
import {
  animeggStreamUrl,
  parseAnimeggEmbedSources,
  parseAnimeggEpisodeNumbers,
  parseAnimeggEpisodePath,
  parseAnimeggEpisodeTabs,
  parseAnimeggSearchResults,
} from "../src/animegg/site";
import { setActiveProviderHotfixManifest } from "../src/shared/hotfix-runtime";

/** Trimmed from https://www.animegg.org/search/?q=one+piece on 2026-09-11. */
const SEARCH_HTML = `
<a href="/series/one-piece-episode-of-merry" class="mse"> <div class="media searchre">
<img src="https://vidcache.net:8161/static/692bd0e.jpeg" class="media-object">
<div class="media-body"><div class="first"><h2>One Piece: Episode of Merry</h2>
<p class="infoami"><div>Episodes: 1</div><div>Alt Titles : One Piece Special, ワンピース </div>
<div>Status : Completed</div></p></div></div></div></a>
<a href="/series/one-piece" class="mse"> <div class="media searchre">
<img src="https://vidcache.net:8161/static/80c019e.jpeg" class="media-object">
<div class="media-body"><div class="first"><h2>One Piece</h2>
<p class="infoami"><div>Episodes: 1161</div><div>Alt Titles : ONE PIECE </div>
<div>Status : Ongoing</div></p></div></div></div></a>
`;

/** Trimmed from an episode page's `#videos` tab list. */
const EPISODE_HTML = `
<ul id="videos" class="nav nav-tabs">
<li><a href="#subbed-Animegg" data-toggle="tab" data-id='25881' data-mirror="Animegg" data-version="subbed"><span class="btn-xs btn-subbed">SUBBED</span></a></li>
<li><a href="#dubbed-Animegg" data-toggle="tab" data-id='25882' data-mirror="Animegg" data-version="dubbed"><span class="btn-xs btn-dubbed">DUBBED</span></a></li>
</ul>
<div class="tab-content"><div id="subbed-Animegg" class="tab-pane"><iframe src="/embed/25881"></iframe></div></div>
`;

/** Trimmed from https://www.animegg.org/embed/146867. */
const EMBED_HTML = `
<script>
var videoSources = [{file: "/play/548878/video.mp4?for=101789115911125", label: "480p", bk: "aHR0cCUzQQ==", isBk: false },
{file: "/play/548916/video.mp4?for=101789115911125", label: "720p", bk: "aHR0cCUzQQ==", isBk: false },
{file: "/play/548902/video.mp4?for=101789115911127", label: "1080p", bk: "aHR0cCUzQQ==", isBk: false }];
</script>
`;

describe("parseAnimeggSearchResults", () => {
  test("reads every field the search page exposes", () => {
    const results = parseAnimeggSearchResults(SEARCH_HTML);

    expect(results).toHaveLength(2);
    expect(results[1]).toMatchObject({
      slug: "one-piece",
      title: "One Piece",
      episodeCount: 1161,
      status: "Ongoing",
    });
    expect(results[1]?.posterUrl).toContain("vidcache.net");
  });

  test("reads alt titles separated by semicolons as well as commas", () => {
    const html = `<a href="/series/sousou-no-frieren" class="mse"><div><h2>Sousou no Frieren</h2>
      <div>Alt Titles : 葬送のフリーレン; Frieren: Beyond Journey's End </div></div></a>`;
    expect(parseAnimeggSearchResults(html)[0]?.altNames).toEqual([
      "葬送のフリーレン",
      "Frieren: Beyond Journey's End",
    ]);
  });

  test("keeps alt titles but never repeats the title itself", () => {
    const [merry] = parseAnimeggSearchResults(SEARCH_HTML);
    expect(merry?.altNames).toEqual(["One Piece Special", "ワンピース"]);
    expect(parseAnimeggSearchResults(SEARCH_HTML)[1]?.altNames).toEqual(["ONE PIECE"]);
  });

  test("a page with no results yields none rather than throwing", () => {
    expect(parseAnimeggSearchResults("<html><body>no hits</body></html>")).toEqual([]);
    expect(parseAnimeggSearchResults("")).toEqual([]);
  });

  test("a hit with no title does not borrow the next hit's", () => {
    const html = `<a href="/series/untitled" class="mse"><div class="media"></div></a>${SEARCH_HTML}`;
    const results = parseAnimeggSearchResults(html);
    expect(results.map((result) => result.slug)).toEqual([
      "one-piece-episode-of-merry",
      "one-piece",
    ]);
    expect(results[0]?.title).toBe("One Piece: Episode of Merry");
  });

  test("skips an entry with no title instead of inventing one", () => {
    expect(parseAnimeggSearchResults('<a href="/series/x" class="mse"><div></div></a>')).toEqual(
      [],
    );
  });

  test("uppercase tags and quoted `>` inside attributes still parse", () => {
    const html =
      `<A TITLE="Part > 1" HREF="/series/cased" CLASS="mse"><div><h2>Cased</h2></div></A>` +
      `<a title="Part > 1" href="/series/quoted" class="mse"><div><h2>Quoted</h2></div></a>`;
    expect(parseAnimeggSearchResults(html).map((result) => result.slug)).toEqual([
      "cased",
      "quoted",
    ]);
  });
});

describe("parseAnimeggEpisodeNumbers", () => {
  const html = `
    <a href="/one-piece-episode-1177">1177</a>
    <a href="/one-piece-episode-2">2</a>
    <a href="/one-piece-episode-2">dup</a>
    <a href="/one-piece-film-red-episode-1">related film</a>
  `;

  test("returns this series' episodes, ascending and de-duplicated", () => {
    expect(parseAnimeggEpisodeNumbers(html, "one-piece")).toEqual([2, 1177]);
  });

  test("does not claim another series' episodes as its own", () => {
    // A series page links related shows; matching the slug is what keeps
    // "One Piece Film: Red episode 1" out of One Piece's episode list.
    expect(parseAnimeggEpisodeNumbers(html, "one-piece-film-red")).toEqual([1]);
  });

  test("a slug with regex characters cannot break the match", () => {
    expect(parseAnimeggEpisodeNumbers('<a href="/a.b-episode-3">x</a>', "a.b")).toEqual([3]);
    expect(parseAnimeggEpisodeNumbers('<a href="/axb-episode-3">x</a>', "a.b")).toEqual([]);
  });
});

describe("parseAnimeggEpisodePath", () => {
  test("finds the real episode path when the episode slug differs from the series slug", () => {
    const html = `
      <a href="/other-show-episode-1">unrelated</a>
      <a href="/shingeki-no-kyojin-episode-19" class="anm_det_pop">19</a>
      <a href="/shingeki-no-kyojin-episode-1" class="anm_det_pop">1</a>
    `;
    expect(parseAnimeggEpisodePath(html, 1)).toBe("/shingeki-no-kyojin-episode-1");
    expect(parseAnimeggEpisodePath(html, 19)).toBe("/shingeki-no-kyojin-episode-19");
    expect(parseAnimeggEpisodePath(html, 2)).toBeNull();
  });
});

describe("parseAnimeggEpisodeTabs", () => {
  test("reads the site's own audio labelling rather than guessing", () => {
    expect(parseAnimeggEpisodeTabs(EPISODE_HTML)).toEqual([
      { embedId: "25881", mirror: "Animegg", version: "subbed" },
      { embedId: "25882", mirror: "Animegg", version: "dubbed" },
    ]);
  });

  test("ignores a tab whose version is neither subbed nor dubbed", () => {
    expect(
      parseAnimeggEpisodeTabs(`<a data-id='1' data-mirror="X" data-version="raw"></a>`),
    ).toEqual([]);
  });

  test("a `>` inside a quoted attribute does not truncate the tab tag", () => {
    expect(
      parseAnimeggEpisodeTabs(
        `<a title="Part > 1" data-id="7" data-mirror="Quoted" data-version="subbed"></a>`,
      ),
    ).toEqual([{ embedId: "7", mirror: "Quoted", version: "subbed" }]);
  });

  test("an episode with no player yields no tabs", () => {
    expect(parseAnimeggEpisodeTabs("<html></html>")).toEqual([]);
  });
});

describe("parseAnimeggEmbedSources", () => {
  test("reads every quality the embed lists", () => {
    expect(parseAnimeggEmbedSources(EMBED_HTML)).toEqual([
      { file: "/play/548878/video.mp4?for=101789115911125", label: "480p" },
      { file: "/play/548916/video.mp4?for=101789115911125", label: "720p" },
      { file: "/play/548902/video.mp4?for=101789115911127", label: "1080p" },
    ]);
  });

  test("ignores the bk backup, which is not always a playable file", () => {
    // For One Piece it held a direct CDN URL and for Naruto an mp4upload embed
    // page. Treating them alike would hand mpv an HTML document.
    const sources = parseAnimeggEmbedSources(EMBED_HTML);
    expect(JSON.stringify(sources)).not.toContain("aHR0cCUzQQ");
  });

  test("an embed with no sources yields none", () => {
    expect(parseAnimeggEmbedSources("<script>var videoSources = [];</script>")).toEqual([]);
  });
});

describe("animeggProviderModule.search", () => {
  test("returns an empty row set as an empty result, not a transport failure", async () => {
    const rows = await animeggProviderModule.search?.(
      { query: "definitely not a real animegg title" },
      {
        now: () => "2026-09-12T00:00:00.000Z",
        fetch: {
          runtime: "direct-http",
          fetch: async () => new Response("<html><body>no hits</body></html>"),
        },
      },
    );

    expect(rows).toEqual([]);
  });
});

describe("animeggStreamUrl", () => {
  test("makes the embed's relative file absolute", () => {
    expect(animeggStreamUrl("/play/1/video.mp4?for=2")).toBe(
      "https://www.animegg.org/play/1/video.mp4?for=2",
    );
  });

  test("refuses a non-http scheme", () => {
    expect(animeggStreamUrl("javascript:alert(1)")).toBeNull();
    expect(animeggStreamUrl("data:text/html,x")).toBeNull();
  });

  test("refuses a cleartext file rather than handing it to the player", () => {
    expect(animeggStreamUrl("http://cdn.example/video.mp4")).toBeNull();
  });
});

describe("resolveAnimeggSlug", () => {
  const title = (id: string, native?: string) =>
    ({
      id,
      kind: "anime" as const,
      title: "x",
      ...(native ? { externalIds: { providerNativeIds: { animegg: native } } } : {}),
    }) as never;

  test("prefers the stored provider-native slug", () => {
    expect(resolveAnimeggSlug(title("anilist:21", "one-piece"))).toBe("one-piece");
  });

  test("accepts only a validated AnimeGG namespaced id when no native id was saved", () => {
    expect(resolveAnimeggSlug(title("animegg:naruto"))).toBe("naruto");
    expect(resolveAnimeggSlug(title("animegg:../series"))).toBeNull();
    expect(resolveAnimeggSlug(title("animegg:other", "one-piece"))).toBe("one-piece");
  });

  test("never takes an unscoped or foreign title id for a slug", () => {
    // AniList's id for One Piece is 21, and another site's slug can be plain
    // kebab too; either would be sent as /series/<id> and could play a
    // same-named page as though it were this show.
    expect(resolveAnimeggSlug(title("21"))).toBeNull();
    expect(resolveAnimeggSlug(title("death-note"))).toBeNull();
    expect(resolveAnimeggSlug(title("anilist:21"))).toBeNull();
  });

  test("refuses a stored id that is not a slug", () => {
    expect(resolveAnimeggSlug(title("x", "../series"))).toBeNull();
    expect(resolveAnimeggSlug(title("x", "Death Note"))).toBeNull();
  });
});

describe("locateAnimeggShow", () => {
  type Remembered = Map<string, string>;
  const context = (html: string, remembered: Remembered = new Map(), requests: string[] = []) =>
    ({
      providerId: "animegg",
      now: () => "2026-09-12T00:00:00.000Z",
      fetch: {
        runtime: "direct-http" as const,
        async fetch(input: string | URL | Request) {
          requests.push(String(input));
          return new Response(html);
        },
      },
      titleBridge: {
        get: (key: { catalogId: string }) => remembered.get(key.catalogId),
        set: (key: { catalogId: string; nativeId: string }) =>
          void remembered.set(key.catalogId, key.nativeId),
      },
    }) as never;
  const fromAnilist = (name: string) =>
    // SAFETY: deliberately partial test stub — the test only exercises the members it defines.
    ({ id: "21", kind: "anime", title: name, externalIds: { anilistId: "21" } }) as never;

  test("matches a title found elsewhere by name, and remembers it", async () => {
    const remembered: Remembered = new Map();
    expect(
      await locateAnimeggShow(fromAnilist("One Piece"), context(SEARCH_HTML, remembered)),
    ).toBe("one-piece");
    expect(remembered.get("21")).toBe("one-piece");
  });

  test("the alt titles connect a romaji name to the English one", async () => {
    expect(await locateAnimeggShow(fromAnilist("One Piece Special"), context(SEARCH_HTML))).toBe(
      "one-piece-episode-of-merry",
    );
  });

  test("a catalog alias can find an exact match after the main title returns no rows", async () => {
    let requests = 0;
    const match = await locateAnimeggShow(
      {
        id: "anilist:21",
        kind: "anime",
        title: "Alternate name",
        aliases: ["Alternate name", "One Piece"],
      },
      {
        providerId: "animegg",
        now: () => "2026-12-29T00:00:00.000Z",
        fetch: {
          runtime: "direct-http",
          fetch: async () => new Response(++requests === 1 ? "" : SEARCH_HTML),
        },
      },
    );
    expect(match).toBe("one-piece");
    expect(requests).toBe(2);
  });

  test("a remembered match asks the site nothing", async () => {
    const requests: string[] = [];
    const remembered: Remembered = new Map([["21", "one-piece"]]);
    await locateAnimeggShow(fromAnilist("One Piece"), context(SEARCH_HTML, remembered, requests));
    expect(requests).toEqual([]);
  });

  test("a partial name is no match — no guessing the first result", async () => {
    expect(await locateAnimeggShow(fromAnilist("One"), context(SEARCH_HTML))).toBeNull();
  });
});

describe("selectAnimeggTab", () => {
  const tabs = parseAnimeggEpisodeTabs(EPISODE_HTML);

  test("picks the requested audio", () => {
    expect(selectAnimeggTab(tabs, "dub")?.tab.version).toBe("dubbed");
    expect(selectAnimeggTab(tabs, "dub")?.fellBack).toBe(false);
    expect(selectAnimeggTab(tabs, "sub")?.tab.version).toBe("subbed");
    expect(selectAnimeggTab(tabs, "sub")?.fellBack).toBe(false);
  });

  test("falls back to what exists, and says that it did", () => {
    const subOnly = tabs.filter((tab) => tab.version === "subbed");
    const picked = selectAnimeggTab(subOnly, "dub");
    expect(picked?.tab.version).toBe("subbed");
    expect(picked?.fellBack).toBe(true);
  });

  test("no tabs is no stream, not a silent pick", () => {
    expect(selectAnimeggTab([], "sub")).toBeNull();
  });
});

describe("AnimeGG resolve gate", () => {
  test.each([{ readyRanks: [480, 720] }, { readyRanks: [720, 480] }])(
    "ranks healthy fallback rungs independently of page order %j",
    async ({ readyRanks }) => {
      const probes: string[] = [];
      const files = [
        ...readyRanks.map((rank) => ({
          file: `https://ready-${rank}-cdn.example/${rank}.mp4`,
          label: `${rank}p`,
        })),
        { file: "https://refused-cdn.example/1080.mp4", label: "1080p" },
      ];
      const result = await animeggProviderModule.resolve(
        {
          title: {
            id: "anilist:21",
            kind: "anime",
            title: "Owned fixture",
            externalIds: { providerNativeIds: { animegg: "one-piece" } },
          },
          episode: { episode: 1 },
          mediaKind: "anime",
          intent: "play",
          allowedRuntimes: ["direct-http"],
          startupPriority: "quality-first",
          qualityPreference: "1080p",
        },
        {
          now: () => "2026-10-04T00:00:00.000Z",
          fetch: {
            runtime: "direct-http",
            fetch: async (input) => {
              const url = String(input);
              if (url.includes("/embed/")) {
                const entries = files
                  .map(({ file, label }) => `{file: "${file}", label: "${label}"}`)
                  .join(",");
                return new Response(`<script>var videoSources = [${entries}];</script>`);
              }
              if (url.includes("-cdn.example/")) {
                probes.push(url);
                return url.includes("refused-cdn")
                  ? new Response("fixture refusal", { status: 403 })
                  : new Response(null, {
                      headers: { "content-type": "video/mp4", "content-length": "1024" },
                    });
              }
              return new Response(EPISODE_HTML);
            },
          },
        },
      );
      expect(result.status).toBe("resolved");
      expect(
        result.streams.find((stream) => stream.id === result.selectedStreamId)?.qualityRank,
      ).toBe(720);
      expect(result.streams.map((stream) => stream.qualityRank).sort()).toEqual([480, 720]);
      expect(result.variants).toHaveLength(2);
      expect(result.selectionDecision?.selectedQualityRank).toBe(720);
      expect([...new Set(probes)]).toEqual([
        "https://refused-cdn.example/1080.mp4",
        "https://ready-720-cdn.example/720.mp4",
      ]);
    },
  );

  test("refused-host fallback ships only the accepted rung and reports its actual quality", async () => {
    const probes: string[] = [];
    const embed =
      '<script>var videoSources = [{file: "https://refused-cdn.example/1080.mp4", label: "1080p"}, {file: "https://ready-cdn.example/720.mp4", label: "720p"}];</script>';
    const result = await animeggProviderModule.resolve(
      {
        title: {
          id: "anilist:21",
          kind: "anime",
          title: "Owned fixture",
          externalIds: { providerNativeIds: { animegg: "one-piece" } },
        },
        episode: { episode: 1 },
        mediaKind: "anime",
        intent: "play",
        allowedRuntimes: ["direct-http"],
      },
      {
        now: () => "2026-10-04T00:00:00.000Z",
        fetch: {
          runtime: "direct-http",
          fetch: async (input) => {
            const url = String(input);
            if (url.includes("/embed/")) return new Response(embed);
            if (url.includes("-cdn.example/")) {
              probes.push(url);
              return url.includes("refused-cdn")
                ? new Response("fixture refusal", { status: 403 })
                : new Response(null, {
                    headers: { "content-type": "video/mp4", "content-length": "1024" },
                  });
            }
            return new Response(EPISODE_HTML);
          },
        },
      },
    );
    expect(result.status).toBe("resolved");
    expect(result.streams).toHaveLength(1);
    expect(result.streams[0]?.url).toBe("https://ready-cdn.example/720.mp4");
    expect(result.selectedStreamId).toBe(result.streams[0]?.id);
    expect(result.variants).toHaveLength(1);
    expect(result.selectionDecision?.selectedQualityRank).toBe(720);
    // The shared health checker may confirm a refusal; assert host walk order,
    // not its internal retry count.
    expect([...new Set(probes)]).toEqual([
      "https://refused-cdn.example/1080.mp4",
      "https://ready-cdn.example/720.mp4",
    ]);
  });

  test("pinning the selected mirror retains the requested quality and probe headers", async () => {
    const probeHeaders: Headers[] = [];
    const result = await animeggProviderModule.resolve(
      {
        title: {
          id: "anilist:21",
          kind: "anime",
          title: "Owned fixture",
          externalIds: { providerNativeIds: { animegg: "one-piece" } },
        },
        episode: { episode: 1 },
        mediaKind: "anime",
        intent: "play",
        allowedRuntimes: ["direct-http"],
        preferredSourceId: "source:animegg:animegg:sub",
        qualityPreference: "1080p",
      },
      {
        now: () => "2026-10-04T00:00:00.000Z",
        fetch: {
          runtime: "direct-http",
          fetch: async (input, init) => {
            const url = String(input);
            if (url.includes("/embed/")) return new Response(EMBED_HTML);
            if (url.includes("/play/")) {
              probeHeaders.push(new Headers(init?.headers));
              return new Response(null, {
                headers: { "content-type": "video/mp4", "content-length": "1024" },
              });
            }
            return new Response(EPISODE_HTML);
          },
        },
      },
    );
    expect(result.status).toBe("resolved");
    const selected = result.streams.find((stream) => stream.id === result.selectedStreamId);
    expect(selected?.qualityLabel).toBe("1080p");
    expect(probeHeaders.length).toBeGreaterThan(0);
    expect(probeHeaders[0]?.get("referer")).toBe(selected?.headers?.referer);
    expect(probeHeaders[0]?.get("user-agent")).toBe(selected?.headers?.["user-agent"]);
  });

  test.each(["refused", "cancelled"])(
    "a %s selected media file never reports provider success",
    async (outcome) => {
      const controller = new AbortController();
      const result = await animeggProviderModule.resolve(
        {
          title: {
            id: "anilist:21",
            kind: "anime",
            title: "Owned fixture",
            externalIds: { providerNativeIds: { animegg: "one-piece" } },
          },
          episode: { episode: 1 },
          mediaKind: "anime",
          intent: "play",
          allowedRuntimes: ["direct-http"],
        },
        {
          now: () => "2026-10-04T00:00:00.000Z",
          signal: controller.signal,
          fetch: {
            runtime: "direct-http",
            fetch: async (input) => {
              const url = String(input);
              if (url.includes("/embed/")) return new Response(EMBED_HTML);
              if (url.includes("/play/")) {
                if (outcome === "cancelled") controller.abort();
                return new Response("fixture refusal", { status: 403 });
              }
              return new Response(EPISODE_HTML);
            },
          },
        },
      );
      expect(result.status).toBe("exhausted");
      if (outcome === "cancelled")
        expect(result.failures.some((failure) => failure.code === "cancelled")).toBe(true);
      expect(result.trace.events?.some((event) => event.type === "provider:success")).toBe(false);
    },
  );

  test("a host-scoped refusal does not spend the probe budget on the dead host's sibling rungs", async () => {
    // Quality ordering groups one host's 1080/720/480 together. Pre-slicing
    // the walk at three candidates means a dead host's ladder is all the gate
    // ever sees: the first probe condemns the host, its siblings are skipped
    // without probing, and the healthy host outside the slice is never tried.
    // `maxProbes` must bound real probes instead.
    const probes: string[] = [];
    const embed =
      "<script>var videoSources = [" +
      '{file: "https://deadhost.example/1080.mp4", label: "1080p"},' +
      '{file: "https://deadhost.example/720.mp4", label: "720p"},' +
      '{file: "https://deadhost.example/480.mp4", label: "480p"},' +
      '{file: "https://livehost.example/360.mp4", label: "360p"}];</script>';
    const result = await animeggProviderModule.resolve(
      {
        title: {
          id: "anilist:21",
          kind: "anime",
          title: "Owned fixture",
          externalIds: { providerNativeIds: { animegg: "one-piece" } },
        },
        episode: { episode: 1 },
        mediaKind: "anime",
        intent: "play",
        allowedRuntimes: ["direct-http"],
        qualityPreference: "1080p",
      },
      {
        now: () => "2026-10-04T00:00:00.000Z",
        fetch: {
          runtime: "direct-http",
          fetch: async (input) => {
            const url = String(input);
            if (url.includes("/embed/")) return new Response(embed);
            if (url.includes("deadhost.example")) {
              probes.push(url);
              throw new Error("getaddrinfo ENOTFOUND deadhost.example");
            }
            if (url.includes("livehost.example")) {
              probes.push(url);
              return new Response(null, {
                headers: { "content-type": "video/mp4", "content-length": "1024" },
              });
            }
            return new Response(EPISODE_HTML);
          },
        },
      },
    );

    expect(result.status).toBe("resolved");
    expect(result.streams.find((stream) => stream.id === result.selectedStreamId)?.url).toBe(
      "https://livehost.example/360.mp4",
    );
    // The dead host's sibling rungs are never probed: host evidence already
    // condemns them, and the budget belongs to candidates that can answer.
    expect(
      probes.filter(
        (url) => url.includes("deadhost.example/720") || url.includes("deadhost.example/480"),
      ),
    ).toEqual([]);
  });

  test("falls back to the series page episode link on a 404 episode URL", async () => {
    const requested: string[] = [];
    const result = await animeggProviderModule.resolve(
      {
        title: {
          id: "anilist:16498",
          kind: "anime",
          title: "Attack on Titan",
          externalIds: { providerNativeIds: { animegg: "attack-on-titan" } },
        },
        episode: { episode: 1 },
        mediaKind: "anime",
        intent: "play",
        allowedRuntimes: ["direct-http"],
      },
      {
        now: () => "2026-12-25T00:00:00.000Z",
        fetch: {
          runtime: "direct-http",
          fetch: async (input) => {
            const url = String(input);
            requested.push(url);
            if (url.endsWith("/attack-on-titan-episode-1")) {
              return new Response("not found", { status: 404 });
            }
            if (url.endsWith("/series/attack-on-titan")) {
              return new Response(
                '<a href="/shingeki-no-kyojin-episode-1" class="anm_det_pop">1</a>',
              );
            }
            if (url.endsWith("/shingeki-no-kyojin-episode-1")) {
              return new Response(EPISODE_HTML);
            }
            if (url.includes("/embed/")) return new Response(EMBED_HTML);
            return new Response(null, {
              headers: { "content-type": "video/mp4", "content-length": "1024" },
            });
          },
        },
      },
    );

    expect(result.status).toBe("resolved");
    const selected = result.streams.find((stream) => stream.id === result.selectedStreamId);
    expect(selected?.headers?.referer).toBe("https://www.animegg.org/shingeki-no-kyojin-episode-1");
    expect(requested).toContain("https://www.animegg.org/series/attack-on-titan");
  });

  test("resolves /play redirects once so mpv receives the final https stream URL", async () => {
    let cdnRequests = 0;
    const result = await animeggProviderModule.resolve(
      {
        title: {
          id: "anilist:21",
          kind: "anime",
          title: "One Piece",
          externalIds: { providerNativeIds: { animegg: "one-piece" } },
        },
        episode: { episode: 1 },
        mediaKind: "anime",
        intent: "play",
        allowedRuntimes: ["direct-http"],
        qualityPreference: "1080p",
      },
      {
        now: () => "2026-12-25T00:00:00.000Z",
        fetch: {
          runtime: "direct-http",
          fetch: async (input) => {
            const url = String(input);
            if (url.includes("/embed/")) return new Response(EMBED_HTML);
            if (url.startsWith("https://www.animegg.org/play/")) {
              return new Response(null, {
                status: 302,
                headers: { location: "https://cdn-hop.example/1" },
              });
            }
            if (url === "https://cdn-hop.example/1") {
              return new Response(null, {
                status: 302,
                headers: { location: "https://s1.vidcache.net/video.mp4" },
              });
            }
            if (url === "https://s1.vidcache.net/video.mp4") {
              cdnRequests++;
              return new Response(null, {
                headers: { "content-type": "video/mp4", "content-length": "1024" },
              });
            }
            return new Response(EPISODE_HTML);
          },
        },
      },
    );

    expect(result.status).toBe("resolved");
    const selected = result.streams.find((stream) => stream.id === result.selectedStreamId);
    expect(cdnRequests).toBe(1);
    expect(selected?.url).toBe("https://s1.vidcache.net/video.mp4");
  });
});

describe("AnimeGG transient HTTP 502 recovery and failover", () => {
  afterEach(() => {
    setAnimeggRetrySleepForTest(null);
    setActiveProviderHotfixManifest(null);
  });

  test("parseAnimeggRetryAfterMs parses delta seconds, HTTP dates, and invalid values", () => {
    const nowMs = Date.parse("2026-12-29T16:00:00.000Z");
    expect(parseAnimeggRetryAfterMs(null, nowMs)).toBeNull();
    expect(parseAnimeggRetryAfterMs("", nowMs)).toBeNull();
    expect(parseAnimeggRetryAfterMs("not-a-date", nowMs)).toBeNull();
    expect(parseAnimeggRetryAfterMs("0", nowMs)).toBe(0);
    expect(parseAnimeggRetryAfterMs("2", nowMs)).toBe(2000);
    expect(parseAnimeggRetryAfterMs("Tue, 29 Dec 2026 16:00:03 GMT", nowMs)).toBe(3000);
    expect(parseAnimeggRetryAfterMs("Tue, 29 Dec 2026 15:59:50 GMT", nowMs)).toBe(0);
  });

  test("recovers from transient HTTP 502 responses on search with bounded backoff", async () => {
    const sleeps: number[] = [];
    let attempts = 0;
    setAnimeggRetrySleepForTest(async (ms) => {
      sleeps.push(ms);
    });

    const rows = await animeggProviderModule.search?.(
      { query: "One Piece" },
      {
        now: () => "2026-12-29T16:00:00.000Z",
        fetch: {
          runtime: "direct-http",
          fetch: async () => {
            attempts += 1;
            if (attempts < 3) return new Response("bad gateway", { status: 502 });
            return new Response(SEARCH_HTML);
          },
        },
      },
    );

    expect(attempts).toBe(3);
    expect(sleeps).toEqual([350, 900]);
    expect(rows?.map((row) => row.id)).toEqual(["one-piece-episode-of-merry", "one-piece"]);
  });

  test("persistent HTTP 502 stops after 3 attempts and reports retryable provider-unavailable", async () => {
    const sleeps: number[] = [];
    let attempts = 0;
    setAnimeggRetrySleepForTest(async (ms) => {
      sleeps.push(ms);
    });

    const result = await animeggProviderModule.resolve(
      {
        title: { id: "anilist:52991", kind: "anime", title: "Frieren: Beyond Journey's End" },
        episode: { episode: 1 },
        mediaKind: "anime",
        intent: "play",
        allowedRuntimes: ["direct-http"],
      },
      {
        now: () => "2026-12-29T16:00:00.000Z",
        fetch: {
          runtime: "direct-http",
          fetch: async () => {
            attempts += 1;
            return new Response("bad gateway", { status: 502 });
          },
        },
      },
    );

    expect(attempts).toBe(3);
    expect(sleeps).toEqual([350, 900]);
    expect(result.status).toBe("exhausted");
    expect(result.failures[0]).toMatchObject({
      code: "provider-unavailable",
      retryable: true,
    });
  });

  test.each([
    { status: 404, code: "not-found", retryable: false },
    { status: 403, code: "blocked", retryable: false },
    { status: 429, code: "rate-limited", retryable: true },
  ])(
    "does not retry non-gateway HTTP $status during search",
    async ({ status, code, retryable }) => {
      let attempts = 0;
      const sleeps: number[] = [];
      setAnimeggRetrySleepForTest(async (ms) => {
        sleeps.push(ms);
      });

      const result = await animeggProviderModule.resolve(
        {
          title: { id: "anilist:52991", kind: "anime", title: "Frieren: Beyond Journey's End" },
          episode: { episode: 1 },
          mediaKind: "anime",
          intent: "play",
          allowedRuntimes: ["direct-http"],
        },
        {
          now: () => "2026-12-29T16:00:00.000Z",
          fetch: {
            runtime: "direct-http",
            fetch: async () => {
              attempts += 1;
              return new Response("status fixture", { status });
            },
          },
        },
      );

      expect(attempts).toBe(1);
      expect(sleeps).toEqual([]);
      expect(result.status).toBe("exhausted");
      expect(result.failures[0]).toMatchObject({ code, retryable });
    },
  );

  test("honors Retry-After within cap and refuses to shorten a longer Retry-After", async () => {
    const sleeps: number[] = [];
    let attempts = 0;
    setAnimeggRetrySleepForTest(async (ms) => {
      sleeps.push(ms);
    });

    const rows = await animeggProviderModule.search?.(
      { query: "One Piece" },
      {
        now: () => "2026-12-29T16:00:00.000Z",
        fetch: {
          runtime: "direct-http",
          fetch: async () => {
            attempts += 1;
            if (attempts === 1) {
              return new Response("unavailable", {
                status: 503,
                headers: { "retry-after": "2" },
              });
            }
            return new Response(SEARCH_HTML);
          },
        },
      },
    );

    expect(attempts).toBe(2);
    expect(sleeps).toEqual([2000]);
    expect(rows).toHaveLength(2);

    sleeps.length = 0;
    attempts = 0;
    const result = await animeggProviderModule.resolve(
      {
        title: { id: "anilist:52991", kind: "anime", title: "Frieren: Beyond Journey's End" },
        episode: { episode: 1 },
        mediaKind: "anime",
        intent: "play",
        allowedRuntimes: ["direct-http"],
      },
      {
        now: () => "2026-12-29T16:00:00.000Z",
        fetch: {
          runtime: "direct-http",
          fetch: async () => {
            attempts += 1;
            return new Response("unavailable", {
              status: 503,
              headers: { "retry-after": "30" },
            });
          },
        },
      },
    );

    expect(attempts).toBe(1);
    expect(sleeps).toEqual([]);
    expect(result.status).toBe("exhausted");
    expect(result.failures[0]).toMatchObject({ code: "provider-unavailable", retryable: true });
  });

  test("resolves a backup episode, embed and relative stream against the mirror that served each page", async () => {
    const sleeps: number[] = [];
    setAnimeggRetrySleepForTest(async (ms) => {
      sleeps.push(ms);
    });
    setActiveProviderHotfixManifest({
      schemaVersion: 1,
      revision: 1,
      generatedAt: "2026-12-29T00:00:00.000Z",
      expiresAt: "2099-01-01T00:00:00.000Z",
      providers: {
        animegg: {
          baseUrl: "https://primary.animegg.example",
          mirrors: ["https://backup.animegg.example"],
        },
      },
    });

    const backup = "https://backup.animegg.example";
    const probes: string[] = [];
    const result = await animeggProviderModule.resolve(
      {
        title: {
          id: "anilist:21",
          kind: "anime",
          title: "One Piece",
          externalIds: { providerNativeIds: { animegg: "one-piece" } },
        },
        episode: { episode: 1 },
        mediaKind: "anime",
        intent: "play",
        allowedRuntimes: ["direct-http"],
      },
      {
        now: () => new Date(0).toISOString(),
        fetch: {
          runtime: "direct-http",
          fetch: async (input, init) => {
            const url = new URL(String(input));
            if (url.origin !== backup) return new Response("unavailable", { status: 502 });
            if (url.pathname === "/one-piece-episode-1")
              return new Response("missing", { status: 404 });
            if (url.pathname === "/series/one-piece")
              return new Response('<a class="anm_det_pop" href="/alias-episode-1">1</a>');
            if (url.pathname === "/alias-episode-1") return new Response(EPISODE_HTML);
            if (url.pathname.startsWith("/embed/")) return new Response(EMBED_HTML);
            if (url.pathname.startsWith("/play/")) {
              probes.push(new Headers(init?.headers).get("referer") ?? "");
              return new Response(null, {
                headers: { "content-type": "video/mp4", "content-length": "1024" },
              });
            }
            return new Response("missing", { status: 404 });
          },
        },
      },
    );
    expect(result.status).toBe("resolved");
    expect(result.streams[0]?.url).toStartWith(backup + "/play/");
    expect(probes).toContain(backup + "/alias-episode-1");
  });

  test("fails over immediately to the next configured hotfix mirror on HTTP 502", async () => {
    const requested: string[] = [];
    const sleeps: number[] = [];
    setAnimeggRetrySleepForTest(async (ms) => {
      sleeps.push(ms);
    });
    setActiveProviderHotfixManifest({
      schemaVersion: 1,
      revision: 1,
      generatedAt: "2026-12-29T00:00:00.000Z",
      expiresAt: "2099-01-01T00:00:00.000Z",
      providers: {
        animegg: {
          baseUrl: "https://primary.animegg.example",
          mirrors: ["https://backup.animegg.example"],
        },
      },
    });

    const rows = await animeggProviderModule.search?.(
      { query: "One Piece" },
      {
        now: () => "2026-12-29T16:00:00.000Z",
        fetch: {
          runtime: "direct-http",
          fetch: async (input) => {
            const url = String(input);
            requested.push(url);
            if (url.startsWith("https://primary.animegg.example/")) {
              return new Response("bad gateway", { status: 502 });
            }
            return new Response(SEARCH_HTML);
          },
        },
      },
    );

    expect(requested).toEqual([
      "https://primary.animegg.example/search/?q=One%20Piece",
      "https://backup.animegg.example/search/?q=One%20Piece",
    ]);
    expect(sleeps).toEqual([]);
    expect(rows).toHaveLength(2);
  });

  test("classifies cancellation, timeout, and retired hosts without turning them into network errors", async () => {
    const controller = new AbortController();
    setAnimeggRetrySleepForTest(async () => {
      controller.abort();
    });

    const cancelled = await animeggProviderModule.resolve(
      {
        title: { id: "anilist:52991", kind: "anime", title: "Frieren: Beyond Journey's End" },
        episode: { episode: 1 },
        mediaKind: "anime",
        intent: "play",
        allowedRuntimes: ["direct-http"],
      },
      {
        now: () => "2026-12-29T16:00:00.000Z",
        signal: controller.signal,
        fetch: {
          runtime: "direct-http",
          fetch: async () => new Response("bad gateway", { status: 502 }),
        },
      },
    );
    expect(cancelled.status).toBe("exhausted");
    expect(cancelled.failures[0]).toMatchObject({ code: "cancelled", retryable: false });

    const timedOut = await animeggProviderModule.resolve(
      {
        title: { id: "anilist:52991", kind: "anime", title: "Frieren: Beyond Journey's End" },
        episode: { episode: 1 },
        mediaKind: "anime",
        intent: "play",
        allowedRuntimes: ["direct-http"],
      },
      {
        now: () => "2026-12-29T16:00:00.000Z",
        fetch: {
          runtime: "direct-http",
          fetch: async () => {
            throw new DOMException("The operation timed out.", "TimeoutError");
          },
        },
      },
    );
    expect(timedOut.status).toBe("exhausted");
    expect(timedOut.failures[0]).toMatchObject({ code: "timeout", retryable: true });

    setActiveProviderHotfixManifest({
      schemaVersion: 1,
      revision: 2,
      generatedAt: "2026-12-29T00:00:00.000Z",
      expiresAt: "2099-01-01T00:00:00.000Z",
      providers: {
        animegg: {
          deadServers: ["https://www.animegg.org"],
        },
      },
    });
    const retired = await animeggProviderModule.resolve(
      {
        title: { id: "anilist:52991", kind: "anime", title: "Frieren: Beyond Journey's End" },
        episode: { episode: 1 },
        mediaKind: "anime",
        intent: "play",
        allowedRuntimes: ["direct-http"],
      },
      {
        now: () => "2026-12-29T16:00:00.000Z",
        fetch: {
          runtime: "direct-http",
          fetch: async () => {
            throw new Error("should not call retired host");
          },
        },
      },
    );
    expect(retired.status).toBe("exhausted");
    expect(retired.failures[0]).toMatchObject({
      code: "provider-unavailable",
      retryable: false,
    });
  });
});

describe("AnimeGG title matching hardening", () => {
  const soloRows = [
    {
      slug: "ore-dake-level-up-na-ken",
      title: "Ore dake Level Up na Ken",
      altNames: ["Solo Leveling", "俺だけレベルアップな件"],
    },
    {
      slug: "ore-dake-level-up-na-ken-korean-dub",
      title: "Ore dake Level Up na Ken (Korean Dub)",
      altNames: ["Solo Leveling", "나 혼자만 레벨업"],
    },
  ];

  test("prefers the base entry when only a foreign-language dub duplicate shares the exact alt title", () => {
    expect(matchAnimeggCatalogTitle(soloRows, { title: "Solo Leveling", altNames: [] })?.slug).toBe(
      "ore-dake-level-up-na-ken",
    );
  });

  test("still matches an explicit foreign-language dub request and refuses unrelated ambiguity", () => {
    expect(
      matchAnimeggCatalogTitle(soloRows, {
        title: "Ore dake Level Up na Ken (Korean Dub)",
        altNames: [],
      })?.slug,
    ).toBe("ore-dake-level-up-na-ken-korean-dub");

    expect(
      matchAnimeggCatalogTitle(soloRows, { title: "Solo Leveling", altNames: ["Korean Dub"] }),
    ).toBeNull();

    expect(
      matchAnimeggCatalogTitle(
        [
          { slug: "hunter-x-hunter", title: "Hunter x Hunter", altNames: [] },
          { slug: "hunter-x-hunter-2011", title: "Hunter x Hunter", altNames: [] },
        ],
        { title: "Hunter x Hunter", altNames: [] },
      ),
    ).toBeNull();

    expect(
      matchAnimeggCatalogTitle(
        [
          { slug: "show", title: "Show", altNames: [] },
          { slug: "other-korean-dub", title: "Show", altNames: [] },
        ],
        { title: "Show", altNames: [] },
      ),
    ).toBeNull();
  });

  test("prefers a Latin alias over a CJK alias and retries when primary query returns only unrelated rows", async () => {
    const requested: string[] = [];
    const match = await locateAnimeggShow(
      {
        id: "anilist:16498",
        kind: "anime",
        title: "Attack on Titan",
        aliases: ["進撃の巨人", "Shingeki no Kyojin"],
      },
      {
        providerId: "animegg",
        now: () => "2026-12-29T16:00:00.000Z",
        fetch: {
          runtime: "direct-http",
          fetch: async (input) => {
            const url = String(input);
            requested.push(url);
            if (url.includes("Attack%20on%20Titan")) {
              return new Response(
                '<a href="/series/attack-on-titan-junior-high" class="mse"><div><h2>Attack on Titan: Junior High</h2></div></a>',
              );
            }
            return new Response(
              '<a href="/series/shingeki-no-kyojin" class="mse"><div><h2>Shingeki no Kyojin</h2><div>Alt Titles : Attack on Titan </div></div></a>',
            );
          },
        },
      },
    );

    expect(match).toBe("shingeki-no-kyojin");
    expect(requested).toEqual([
      "https://www.animegg.org/search/?q=Attack%20on%20Titan",
      "https://www.animegg.org/search/?q=Shingeki%20no%20Kyojin",
    ]);
  });

  test("does not retry an alias to break a genuine multi-row exact ambiguity", async () => {
    const requested: string[] = [];
    const match = await locateAnimeggShow(
      {
        id: "anilist:99999",
        kind: "anime",
        title: "Shared Name",
        aliases: ["Fallback Alias"],
      },
      {
        providerId: "animegg",
        now: () => "2026-12-29T16:00:00.000Z",
        fetch: {
          runtime: "direct-http",
          fetch: async (input) => {
            requested.push(String(input));
            return new Response(
              '<a href="/series/shared-a" class="mse"><div><h2>Shared Name</h2></div></a>' +
                '<a href="/series/shared-b" class="mse"><div><h2>Shared Name</h2></div></a>',
            );
          },
        },
      },
    );

    expect(match).toBeNull();
    expect(requested).toEqual(["https://www.animegg.org/search/?q=Shared%20Name"]);
  });

  test("keeps more than six alt titles when parsing search results", () => {
    const html = `<a href="/series/long-aliases" class="mse"><div><h2>Original</h2>
      <div>Alt Titles : A1, A2, A3, A4, A5, A6, English Exact Title </div></div></a>`;
    expect(parseAnimeggSearchResults(html)[0]?.altNames).toContain("English Exact Title");
  });
});

test("a sequel dub is not a duplicate foreign audio track of the first season", () => {
  expect(
    matchAnimeggCatalogTitle(
      [
        { title: "Show", altNames: [], slug: "show" },
        { title: "Show Season 2", altNames: [], slug: "show-season-2-korean-dub" },
      ],
      { title: "Show Season 2", altNames: ["Show"] },
    ),
  ).toBeNull();
});
