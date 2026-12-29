import { afterEach, expect, test } from "bun:test";

import { serializeFilterStateQuery } from "@/app-shell/browse-filter-chips";
import {
  filterWords,
  parseBrowseFilterQuery,
  processBrowseSearchResults,
} from "@/app-shell/browse-filters";
import { filterGroupsFor, setFilterChoice, filterWordsFor } from "@/domain/search/filter-catalog";
import {
  filterStateToSearchIntent,
  normalizeFilterState,
  normalizeSearchIntent,
} from "@/domain/search/SearchIntent";
import { buildTmdbDiscoverPlan, discoverTmdbCatalog } from "@/search";
import { clearTmdbSessionCache } from "@/services/catalog/tmdb-proxy";
import type { Provider } from "@/services/providers/Provider";
import {
  AniListSearchService,
  buildAniListSearchRequest,
} from "@/services/search/definitions/anilist";
import { TMDBSearchService } from "@/services/search/definitions/tmdb";
import { searchTitles, type SearchRoutingContext } from "@/services/search/SearchRoutingService";
import type { LooseJsonValue } from "@kunai/types";

import { createTempStoreRegistry } from "../../../helpers/temp-store";
import {
  createBrowseSearchContainer,
  createSingleProviderRegistry,
  createSingleSearchRegistry,
  createTestSearchDeps,
} from "../../../support/search-container-fixture";

const stores = createTempStoreRegistry();
const originalFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = originalFetch;
  clearTmdbSessionCache();
  stores.cleanup();
});
function respond(answer: (url: URL, init?: RequestInit) => LooseJsonValue) {
  globalThis.fetch = Object.assign(
    async (input: string | URL | Request, init?: RequestInit) =>
      Response.json(answer(new URL(input instanceof Request ? input.url : input), init)),
    { preconnect: originalFetch.preconnect },
  );
}
const deps = createTestSearchDeps();
function context(mode: SearchRoutingContext["mode"]): SearchRoutingContext {
  const service = mode === "anime" ? new AniListSearchService(deps) : new TMDBSearchService(deps);
  const provider: Provider = {
    metadata: {
      id: mode,
      name: mode,
      description: "",
      providerLane: mode,
      isAnimeProvider: mode === "anime",
      isYoutubeProvider: mode === "youtube",
      domain: `${mode}.example`,
    },
    canHandle: () => true,
    search: async () => [
      {
        id: "1",
        title: "video",
        type: "movie",
        year: "",
        overview: "",
        posterPath: null,
        resultKind: "video",
      },
    ],
  };
  return {
    mode,
    providerId: mode,
    animeLanguageProfile: { audio: "original", subtitle: "en" },
    providerRegistry: createSingleProviderRegistry(provider),
    searchRegistry: createSingleSearchRegistry(service),
  };
}
function plan(text: string) {
  return buildTmdbDiscoverPlan(
    filterStateToSearchIntent(parseBrowseFilterQuery(text).filters.state, "series"),
  );
}
function anime(text: string) {
  return buildAniListSearchRequest(
    filterStateToSearchIntent(parseBrowseFilterQuery(text).filters.state, "anime"),
  );
}
test("TMDB requires all genres and excludes the others on each endpoint", () => {
  const urls = plan("genre:action,drama,-comedy,-western").urls;
  expect(urls.map(({ url }) => new URL(url).searchParams.get("with_genres"))).toEqual([
    "28,18",
    "10759,18",
  ]);
  for (const { url } of urls) expect(new URL(url).searchParams.get("without_genres")).toBe("35,37");
});
test("a film-only or series-only genre never leaks unfiltered titles from the other endpoint", () => {
  for (const genre of ["horror", "romance", "thriller", "history", "music"]) {
    expect(plan("genre:drama," + genre).urls.map((row) => row.type)).toEqual(["movie"]);
  }
  expect(plan("genre:kids").urls.map((row) => row.type)).toEqual(["series"]);
  expect(plan("genre:war type:series").urls[0]?.url).toContain("with_genres=10768");
});
test("TMDB length implies a real film runtime and original language is independent of translation", () => {
  const { urls } = plan("origin:ko length:90");
  expect(urls.map((row) => row.type)).toEqual(["movie"]);
  const params = new URL(urls[0]!.url).searchParams;
  expect(params.get("with_runtime.gte")).toBe("1");
  expect(params.get("with_runtime.lte")).toBe("90");
  expect(params.get("with_original_language")).toBe("ko");
});
test("newest first respects today and tighter date bounds", () => {
  for (const { url, type } of plan("sort:recent").urls) {
    expect(
      new URL(url).searchParams.get(
        type === "movie" ? "primary_release_date.lte" : "first_air_date.lte",
      ),
    ).toBe(new Date().toISOString().slice(0, 10));
  }
  expect(plan("type:movie sort:recent year:1990s").urls[0]?.url).toContain(
    "primary_release_date.lte=1999-12-31",
  );
});
test("a successful empty discovery is not an outage", async () => {
  respond(() => ({ results: [] }));
  expect(
    await discoverTmdbCatalog(
      normalizeSearchIntent({ mode: "movie", query: "", filters: { year: 1889 } }),
    ),
  ).toEqual([]);
});
test("AniList years include both endpoints by start date, including open ranges", () => {
  expect(anime("year:1990s").variables).toMatchObject({ after: 19891231, before: 20000101 });
  expect(anime("year:2022").variables).toMatchObject({ after: 20211231, before: 20230101 });
  expect(anime("year:..1989").variables).toMatchObject({ before: 19900101 });
  expect(anime("year:2010..").variables).toMatchObject({ after: 20091231 });
  expect(anime("year:2010").query).toContain("startDate_greater:$after");
  expect(anime("year:2010").query).toContain("startDate_lesser:$before");
});
test("8 and up includes a score of exactly 80", () =>
  expect(anime("rating:8").variables.score).toBe(79));
test("AniList narrows formats and status on text and discovery searches", () => {
  expect(anime("type:movie status:finished").variables).toMatchObject({
    formats: ["MOVIE"],
    status: "FINISHED",
  });
  const series = anime("eva type:series status:airing");
  expect(series.variables.status).toBe("RELEASING");
  expect(series.variables.formats).toContain("TV");
  expect(series.variables.formats).not.toContain("MOVIE");
  expect(series.query).toContain("format_in:$formats");
  expect(series.query).toContain("status:$status");
});
test("AniList uses real genre spellings and asks for exclusions", () => {
  const request = anime("genre:sci-fi,mahou-shoujo,-slice-of-life");
  expect(request.variables).toMatchObject({
    genres: ["Sci-Fi", "Mahou Shoujo"],
    withoutGenres: ["Slice of Life"],
  });
  expect(request.query).toContain("genre_not_in:$withoutGenres");
});
test("AniList intersects genres across a single bounded refill", async () => {
  const pages: number[] = [];
  respond((_, init) => {
    const { variables } = JSON.parse(String(init?.body));
    const page = variables.page;
    pages.push(page);
    return {
      data: {
        Page: {
          pageInfo: { hasNextPage: true, lastPage: 10 },
          media: [
            { id: 1, genres: ["Action"] },
            { id: page + 10, genres: ["Action", "Drama"] },
          ],
        },
      },
    };
  });
  const results = await new AniListSearchService(deps).search(
    "",
    undefined,
    normalizeSearchIntent({ mode: "anime", query: "", filters: { genres: ["action", "drama"] } }),
  );
  expect(results.map((r) => r.id)).toEqual(["11", "12", "13", "14"]);
  expect(pages.sort()).toEqual([1, 2, 3, 4]);
});
test("TMDB text checks language, every genre, exclusions and full release dates across pages", async () => {
  const pages: number[] = [];
  respond((url) => {
    const page = Number(url.searchParams.get("page"));
    pages.push(page);
    const movie = {
      media_type: "movie",
      genre_ids: [28, 18],
      original_language: "ko",
      release_date: "2022-01-01",
    };
    return {
      total_pages: 2,
      results: [
        { ...movie, id: page, release_date: page === 2 ? "2022-09-01" : "2022-02-01" },
        { ...movie, id: 3, original_language: "ja" },
        { ...movie, id: 4, genre_ids: [28] },
        { ...movie, id: 5, genre_ids: [28, 18, 27] },
        { ...movie, id: 6, release_date: "2999-02-02" },
        { ...movie, id: 7, media_type: "tv", genre_ids: [10759, 18] },
      ],
    };
  });
  const result = await searchTitles(
    normalizeSearchIntent({
      mode: "series",
      query: "engine-local",
      filters: {
        type: "movie",
        genres: ["action", "drama"],
        withoutGenres: ["horror"],
        origin: "ko",
      },
      sort: "recent",
    }),
    context("series"),
  );
  expect(result.results.map((row) => row.id)).toEqual(["2", "1"]);
  expect(pages.sort()).toEqual([1, 2]);
  expect(result.evidence.unsupported).toEqual([]);
});
test("browse trusts applied filters even when previews lack the facts", () => {
  const options = [{ value: "kept", label: "Unknown" }];
  const result = processBrowseSearchResults(
    { options, upstreamFilterBadges: ["year"], localFilterBadges: ["minRating"] },
    parseBrowseFilterQuery("year:1990s rating:8"),
  );
  expect(result.options).toEqual(options);
  expect(filterWords(result)).toEqual(["1990s", "8 and up"]);
});
test("the result line distinguishes partially applied genres from unavailable filters", async () => {
  respond(() => ({ results: [] }));
  const query = "type:movie genre:action,mecha status:airing";
  const parsed = parseBrowseFilterQuery(query);
  const { evidence } = await searchTitles(
    filterStateToSearchIntent(parsed.filters.state, "series"),
    context("series"),
  );
  const words = filterWords(
    processBrowseSearchResults(
      {
        options: [],
        upstreamFilterBadges: evidence.upstream,
        localFilterBadges: evidence.local,
        unsupportedFilterBadges: evidence.unsupported,
      },
      parsed,
    ),
  );
  expect(words.join(" ")).toContain("partly ignored");
  expect(words).toContain("Airing now ignored");
});
test("all filter groups on every lane are applied or visibly reported with and without text", async () => {
  respond(() => ({ results: [], data: { Page: { media: [] } } }));
  for (const lane of ["screen", "anime", "youtube"] as const) {
    const mode = lane === "screen" ? "series" : lane;
    for (const query of ["", "filter-matrix"]) {
      for (const type of lane === "screen"
        ? ([undefined, "movie", "series"] as const)
        : [undefined]) {
        for (const group of filterGroupsFor({ lane, type, year: 2026, downloads: true })) {
          for (const choice of group.choices) {
            for (const next of group.canExclude ? (["on", "not"] as const) : (["on"] as const)) {
              const state = setFilterChoice(
                normalizeFilterState({ query, type }),
                group.key,
                choice.id,
                next,
              );
              const { evidence } = await searchTitles(
                filterStateToSearchIntent(state, mode),
                context(mode),
              );
              const parsed = parseBrowseFilterQuery(serializeFilterStateQuery(state));
              const processed = processBrowseSearchResults(
                {
                  options: [
                    {
                      label: "fixture",
                      value: 1,
                      localFilterFacts: { downloaded: false, watched: "unwatched" },
                    },
                  ],
                  upstreamFilterBadges: evidence.upstream,
                  localFilterBadges: evidence.local,
                  unsupportedFilterBadges: evidence.unsupported,
                },
                parsed,
              );
              const words = filterWords(processed);
              for (const { key, label } of filterWordsFor(state)) {
                const applied =
                  processed.upstreamFilterBadges.includes(key) ||
                  processed.localFilterBadges.includes(key);
                const ignored = processed.unsupportedFilterBadges.includes(key);
                expect(applied || ignored).toBe(true);
                expect(words).toContain(
                  label + (ignored ? (applied ? " partly ignored" : " ignored") : ""),
                );
                expect(applied).toBe(
                  !(key === "maxMinutes" && query) && !(lane === "youtube" && !query),
                );
              }
            }
          }
        }
      }
    }
  }
});
test("a full first page avoids refilling and cancellation during a refill never returns stale results", async () => {
  const controller = new AbortController();
  const pages: number[] = [];
  respond((url) => {
    const page = Number(url.searchParams.get("page"));
    pages.push(page);
    if (page > 1) controller.abort();
    return {
      total_pages: 10,
      results: Array.from({ length: 12 }, (_, id) => ({
        id,
        media_type: "movie",
        original_language: "ko",
      })),
    };
  });
  const intent = normalizeSearchIntent({
    mode: "series",
    query: "engine-refill",
    filters: { origin: "ko" },
  });
  const ctx = { ...context("series"), signal: controller.signal };
  expect((await searchTitles(intent, ctx)).results).toHaveLength(12);
  expect(pages).toEqual([1]);
  await expect(searchTitles({ ...intent, filters: { origin: "es" } }, ctx)).rejects.toMatchObject({
    name: "AbortError",
  });
  expect(pages.length).toBeLessThanOrEqual(4);
});
test("a library filter can refill both TMDB endpoints but shares a single extra-page budget", async () => {
  const pages: number[] = [];
  respond((url) => {
    const page = Number(url.searchParams.get("page"));
    pages.push(page);
    return {
      total_pages: 9,
      results: Array.from({ length: 20 }, (_, i) => ({ id: page * 100 + i })),
    };
  });
  const intent = normalizeSearchIntent({
    mode: "series",
    query: "",
    filters: { downloaded: true, origin: "ta" },
  });
  const result = await searchTitles(intent, {
    ...context("series"),
    filterLibrary: async () => [],
  });
  expect(pages.sort()).toEqual([1, 1, 2, 2, 3]);
  expect(result.results.some((row) => row.id === "300")).toBe(true);
});

test("both default and explicit series mode alternate media unless ordered by rating or date", async () => {
  respond((url) => ({
    results: Array.from({ length: 20 }, (_, index) => ({
      id: index + 1,
      popularity: (url.pathname.endsWith("movie") ? 100 : 40) - index,
      vote_average: url.pathname.endsWith("movie") ? 5 : 9,
    })),
  }));
  for (const query of ["genre:drama", "mode:series genre:drama", "genre:drama sort:popular"]) {
    const rows = await discoverTmdbCatalog(
      filterStateToSearchIntent(parseBrowseFilterQuery(query).filters.state, "series"),
    );
    expect(rows.slice(0, 4).map((row) => row.type)).toEqual(["movie", "series", "movie", "series"]);
    expect(rows.filter((row) => row.type === "movie")).toHaveLength(10);
  }
  const ordered = await discoverTmdbCatalog(
    normalizeSearchIntent({ mode: "series", query: "", sort: "rating" }),
  );
  expect(ordered.every((row) => row.rating === 9)).toBe(true);
  expect(plan("mode:movie genre:drama").urls.map((row) => row.type)).toEqual(["movie"]);
});

test("a YouTube kind alone says it needs a query", async () => {
  const answer = await searchTitles(
    normalizeSearchIntent({ mode: "youtube", query: "", filters: { type: "playlist" } }),
    context("youtube"),
  );
  expect(answer.evidence.unsupported).toContain("type");
});

test("AniList recent uses a date ceiling even for a future-dated season", () => {
  const tomorrow = new Date(Date.now() + 86400000).toISOString().slice(0, 10).replaceAll("-", "");
  expect(anime("sort:recent").variables.before).toBe(Number(tomorrow));
  expect(anime("year:1990s sort:recent").variables.before).toBe(20000101);
});

test("film length verifies the runtime shown on the title and refills past misleading discovery matches", async () => {
  const pages: number[] = [];
  respond((url) => {
    if (url.pathname.includes("/discover/")) {
      const page = Number(url.searchParams.get("page"));
      pages.push(page);
      return { total_pages: 2, results: (page === 1 ? [1, 2, 3, 4] : [5]).map((id) => ({ id })) };
    }
    const id = Number(url.pathname.split("/").at(-1));
    return { id, runtime: [null, 91, 90, 0, null, 82][id] };
  });
  const rows = await discoverTmdbCatalog(
    normalizeSearchIntent({ mode: "movie", query: "", filters: { maxMinutes: 90 } }),
  );
  expect(rows.map((row) => row.id)).toEqual(["2", "5"]);
  expect(pages).toEqual([1, 2]);
});

test("AniList can return a score on the exclusive boundary and an undated cancelled title", async () => {
  respond(() => ({
    data: {
      Page: {
        media: [
          { id: 1, averageScore: 79, startDate: { year: 2025 } },
          { id: 2, averageScore: 80, startDate: { year: 2025 } },
          { id: 3, averageScore: 90, startDate: { year: null } },
          { id: 4, averageScore: null, startDate: { year: 2024 } },
        ],
      },
    },
  }));
  const results = await new AniListSearchService(deps).search(
    "",
    undefined,
    normalizeSearchIntent({ mode: "anime", query: "", filters: { minRating: 8 }, sort: "recent" }),
  );
  expect(results.map((row) => row.id)).toEqual(["2", "4"]);
});

test("best rated discovery needs established votes, easing the threshold for smaller catalogs", () => {
  const votes = (query: string) => {
    const params = new URL(plan(query).urls[0]!.url).searchParams;
    expect(params.get("include_adult")).toBe("false");
    return Number(params.get("vote_count.gte"));
  };
  const films = votes("type:movie rating:8 sort:rating");
  const series = votes("type:series sort:rating");
  expect(films).toBe(3000);
  expect(series).toBe(1500);
  expect(votes("type:movie genre:horror sort:rating")).toBeLessThan(films);
  expect(votes("type:movie sort:rating origin:hi")).toBeLessThan(films);
  expect(votes("type:series sort:rating origin:ko")).toBeLessThan(series);
  const classics = votes("type:movie sort:rating year:1970s");
  expect(classics).toBeLessThan(films);
  expect(votes("type:movie sort:rating year:1970s genre:crime,drama")).toBeLessThan(classics);
  expect(votes("type:movie rating:8")).toBeGreaterThan(100);
  expect(votes("type:movie rating:7 length:90")).toBeGreaterThan(20);
});
test("ruling out a genre that series never have is not reported as ignored", () => {
  expect(plan("genre:action,-horror").evidence.unsupported).toEqual([]);
  expect(plan("genre:action,-mecha").evidence.unsupported).toEqual(["genres"]);
});

test("failed runtime requests cannot masquerade as an empty catalog", async () => {
  respond((url) => {
    if (url.pathname.includes("/discover/")) return { total_pages: 4, results: [{ id: 123 }] };
    throw new Error("detail unavailable");
  });
  await expect(
    discoverTmdbCatalog(
      normalizeSearchIntent({ mode: "movie", query: "", filters: { maxMinutes: 90 } }),
    ),
  ).rejects.toThrow();
});

test("library matches come before runtime reads, including matches beyond the second page", async () => {
  const pages: number[] = [],
    details: number[] = [];
  respond((url) => {
    if (url.pathname.includes("/discover/")) {
      const page = Number(url.searchParams.get("page"));
      pages.push(page);
      return {
        total_pages: 12,
        results: Array.from({ length: 20 }, (_, i) => ({ id: (page - 1) * 20 + i + 1 })),
      };
    }
    const id = Number(url.pathname.split("/").at(-1));
    details.push(id);
    return { id, runtime: 80 };
  });
  const { runBrowseSearch } = await import("@/app/search/browse-search");
  const routing = context("series");
  const result = await runBrowseSearch({
    typed: "type:movie length:90 downloaded:true",
    mode: "series",
    signal: new AbortController().signal,
    launch() {},
    searchTitles,
    intent: normalizeSearchIntent({
      mode: "series",
      query: "",
      filters: { type: "movie", maxMinutes: 90, downloaded: true },
    }),
    container: createBrowseSearchContainer({
      db: stores.db(stores.dir("filter-engine")),
      mode: "series",
      providerId: "series",
      providerRegistry: routing.providerRegistry,
      searchRegistry: createSingleSearchRegistry(routing.searchRegistry.getDefault()),
      downloadedTitleIds: ["60"],
    }),
  });
  expect(result.results.map((row) => row.id)).toEqual(["60"]);
  expect(result.evidence.local).toContain("downloaded");
  expect(details).toEqual([60]);
  expect(pages).toEqual([1, 2, 3, 4]);
});

test("length stops requesting pages as soon as enough verified films are available", async () => {
  let details = 0;
  const pages: number[] = [];
  respond((url) => {
    if (url.pathname.includes("/discover/")) {
      const page = Number(url.searchParams.get("page"));
      pages.push(page);
      return {
        total_pages: 12,
        results: Array.from({ length: 10 }, (_, i) => ({ id: (page - 1) * 10 + i + 1 })),
      };
    }
    details++;
    return { runtime: 80 };
  });
  const result = await discoverTmdbCatalog(
    normalizeSearchIntent({ mode: "movie", query: "", filters: { maxMinutes: 90 } }),
  );
  expect(details).toBe(12);
  expect(result.length).toBe(12);
  expect(pages).toEqual([1, 2]);
});

test("a partial runtime outage keeps verified titles and explains gaps", async () => {
  respond((url) => {
    if (url.pathname.includes("/discover/")) return { results: [{ id: 881 }, { id: 882 }] };
    if (url.pathname.endsWith("/881")) return { runtime: 75 };
    throw new Error("unavailable");
  });
  const answer = await searchTitles(
    normalizeSearchIntent({ mode: "movie", query: "", filters: { maxMinutes: 90 } }),
    context("series"),
  );
  expect(answer.results.map((row) => row.id)).toEqual(["881"]);
  expect(answer.warnings).toEqual(["Some film lengths could not be checked."]);
});

test("a single failed film-length lookup is retried once before warning", async () => {
  let attempts882 = 0;
  respond((url) => {
    if (url.pathname.includes("/discover/")) return { results: [{ id: 881 }, { id: 882 }] };
    if (url.pathname.endsWith("/881")) return { runtime: 75 };
    attempts882 += 1;
    if (attempts882 === 1) throw new Error("transient timeout");
    return { runtime: 85 };
  });
  const answer = await searchTitles(
    normalizeSearchIntent({ mode: "movie", query: "", filters: { maxMinutes: 90 } }),
    context("series"),
  );
  expect(attempts882).toBe(2);
  expect(answer.results.map((row) => row.id)).toEqual(["881", "882"]);
  expect(answer.warnings ?? []).toEqual([]);
});

test("type:series genre:horror is applied rather than marked ignored", () => {
  const result = plan("type:series genre:horror");
  expect(result.urls).toEqual([]);
  expect(result.evidence.upstream).toContain("genres");
  expect(result.evidence.unsupported).not.toContain("genres");
});
