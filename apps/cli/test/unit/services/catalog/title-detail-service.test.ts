// =============================================================================
// Unit tests for TitleDetailService
//
// Covers:
//   1. Source → TitleDetail mapping (TMDB movie, TMDB series, AniList anime)
//   2. Per-kind artwork preference routing
//   3. Parallel merge: TMDB primary wins scalars, AniList back-fills
//   4. In-memory cache deduplication
//   5. Graceful degradation when a source fails
//   6. ExternalId passthrough
// =============================================================================

import { afterEach, beforeEach, describe, expect, mock, test } from "bun:test";

import { ARTWORK_PREFERENCE, episodeThumbKey, mergeArtwork } from "@/domain/catalog/title-detail";
import { initLogger } from "@/logger";
import { resetAniListClientForTest } from "@/services/catalog/anilist-client";
import {
  bindTitleDetailCrosswalk,
  clearTitleDetailCache,
  fetchTitleDetail,
  peekTitleDetail,
} from "@/services/catalog/TitleDetailService";
import { clearTmdbSessionCache } from "@/services/catalog/tmdb-proxy";

// ---------------------------------------------------------------------------
// Helpers to build minimal fake TMDB/AniList API responses
// ---------------------------------------------------------------------------

function tmdbMoviePayload(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: 550,
    title: "Fight Club",
    overview: "A ticking-time-bomb insomniac and a slippery soap salesman.",
    poster_path: "/poster.jpg",
    backdrop_path: "/backdrop.jpg",
    release_date: "1999-10-15",
    status: "Released",
    runtime: 139,
    genres: [{ id: 18, name: "Drama" }],
    production_companies: [{ id: 1, name: "Fox" }],
    ...overrides,
  };
}

function tmdbSeriesPayload(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: 1396,
    name: "Breaking Bad",
    overview: "A chemistry teacher turned drug lord.",
    poster_path: "/bb-poster.jpg",
    backdrop_path: "/bb-backdrop.jpg",
    first_air_date: "2008-01-20",
    status: "Ended",
    number_of_seasons: 5,
    number_of_episodes: 62,
    episode_run_time: [47],
    genres: [
      { id: 18, name: "Drama" },
      { id: 80, name: "Crime" },
    ],
    production_companies: [{ id: 2, name: "Sony" }],
    networks: [{ id: 174, name: "AMC" }],
    seasons: [
      {
        season_number: 1,
        episode_count: 7,
        name: "Season 1",
        air_date: "2008-01-20",
        poster_path: "/s1.jpg",
      },
      {
        season_number: 2,
        episode_count: 13,
        name: "Season 2",
        air_date: "2009-03-08",
        poster_path: "/s2.jpg",
      },
    ],
    ...overrides,
  };
}

function tmdbCreditsPayload(): Record<string, unknown> {
  return {
    cast: [
      { name: "Bryan Cranston", character: "Walter White", profile_path: "/bryan.jpg" },
      { name: "Aaron Paul", character: "Jesse Pinkman", profile_path: null },
    ],
  };
}

function tmdbExternalIdsPayload(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    imdb_id: "tt0903747",
    anilist_id: null,
    ...overrides,
  };
}

function tmdbSeasonPayload(
  seasonNum: number,
  episodes: Array<{ episode_number: number; still_path: string | null }>,
): Record<string, unknown> {
  return {
    season_number: seasonNum,
    episodes: episodes.map(({ episode_number, still_path }) => ({
      episode_number,
      still_path,
    })),
  };
}

function anilistMediaPayload(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: 21,
    idMal: 12345,
    title: { romaji: "One Piece", english: "One Piece", native: "ワンピース" },
    description: "Monkey D. Luffy sets off on an adventure.",
    genres: ["Action", "Adventure", "Fantasy"],
    episodes: 1000,
    duration: 24,
    status: "RELEASING",
    startDate: { year: 1999, month: 10, day: 20 },
    coverImage: { extraLarge: "https://anilist.co/poster.jpg", large: null },
    bannerImage: "https://anilist.co/banner.jpg",
    studios: { nodes: [{ name: "Toei Animation" }] },
    characters: {
      nodes: [
        {
          name: { full: "Monkey D. Luffy" },
          image: { medium: "https://anilist.co/luffy.jpg" },
        },
        {
          name: { full: "Roronoa Zoro" },
          image: { medium: null },
        },
      ],
    },
    ...overrides,
  };
}

// ---------------------------------------------------------------------------
// Mock fetch setup
// ---------------------------------------------------------------------------

/** A pending `Promise<Response>` lets a test hold one request open. */
type RouteHandler = (url: string) => Response | Promise<Response> | null;

// Restores run in afterEach, not only at the end of each test: a test that
// throws before its own `restore()` used to leave this 404-everything fetch
// installed for every later file in the process. In a serial run that broke
// unrelated suites (all of the stream gateway's), which looked like time-rot.
const pendingFetchRestores: Array<() => void> = [];

function mockFetch(handler: RouteHandler): () => void {
  const original = globalThis.fetch;
  globalThis.fetch = mock(async (input: string | URL | Request, _init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const result = handler(url);
    if (result) return result;
    // Default: 404
    return new Response(JSON.stringify({ status: 404 }), { status: 404 });
  }) as unknown as typeof fetch;

  const restore = () => {
    globalThis.fetch = original;
  };
  pendingFetchRestores.push(restore);
  return restore;
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

beforeEach(() => {
  clearTitleDetailCache();
  // The crosswalk is module state bound by whichever container booted last.
  // These tests own their catalog answers, so they start with none bound.
  bindTitleDetailCrosswalk(undefined);
});

afterEach(() => {
  // Newest first, so nested mocks unwind to the fetch this test started with.
  while (pendingFetchRestores.length > 0) pendingFetchRestores.pop()?.();
  clearTitleDetailCache();
  // The tmdb-proxy host breakers are module state — a stubbed 5xx/transport
  // failure must not carry into the next test.
  clearTmdbSessionCache();
});

// ---------------------------------------------------------------------------
// 1. TMDB movie mapping
// ---------------------------------------------------------------------------

describe("TitleDetailService — TMDB movie", () => {
  test("maps title, year, synopsis, genres, studios, runtime, releaseDate from TMDB payload", async () => {
    const restore = mockFetch((url) => {
      if (url.includes("/movie/550"))
        return jsonResponse({
          ...tmdbMoviePayload(),
          credits: { cast: [] },
          external_ids: tmdbExternalIdsPayload(),
          videos: { results: [] },
        });
      return null;
    });

    const detail = await fetchTitleDetail("tmdb:550", "movie");

    expect(detail.id).toBe("tmdb:550");
    expect(detail.type).toBe("movie");
    expect(detail.title).toBe("Fight Club");
    expect(detail.year).toBe("1999");
    expect(detail.synopsis).toContain("ticking-time-bomb");
    expect(detail.genres).toContain("Drama");
    expect(detail.studios).toContain("Fox");
    expect(detail.runtimeMinutes).toBe(139);
    expect(detail.releaseDate).toBe("1999-10-15");
    expect(detail.externalIds?.tmdbId).toBe("550");
    expect(detail.externalIds?.imdbId).toBe("tt0903747");

    restore();
  });

  test("builds poster and backdrop artwork with w500/w780 sizes", async () => {
    const restore = mockFetch((url) => {
      if (url.includes("/movie/550"))
        return jsonResponse({
          ...tmdbMoviePayload(),
          credits: { cast: [] },
          external_ids: tmdbExternalIdsPayload(),
          videos: { results: [] },
        });
      return null;
    });

    const detail = await fetchTitleDetail("tmdb:550", "movie");

    expect(detail.artwork?.poster).toBe("https://image.tmdb.org/t/p/w500/poster.jpg");
    expect(detail.artwork?.backdrop).toBe("https://image.tmdb.org/t/p/w780/backdrop.jpg");
    expect(detail.artwork?.contributingSources).toContain("tmdb");

    restore();
  });

  test("maps cast members as actors with role and photoUrl", async () => {
    const restore = mockFetch((url) => {
      if (url.includes("/movie/550"))
        return jsonResponse({
          ...tmdbMoviePayload(),
          credits: {
            cast: [{ name: "Brad Pitt", character: "Tyler Durden", profile_path: "/brad.jpg" }],
          },
          external_ids: tmdbExternalIdsPayload(),
          videos: { results: [] },
        });
      return null;
    });

    const detail = await fetchTitleDetail("tmdb:550", "movie");

    expect(detail.cast).toBeDefined();
    expect(detail.cast?.[0]).toMatchObject({
      name: "Brad Pitt",
      role: "Tyler Durden",
      kind: "actor",
      photoUrl: "https://image.tmdb.org/t/p/w185/brad.jpg",
    });

    restore();
  });
});

// ---------------------------------------------------------------------------
// 2. TMDB series mapping
// ---------------------------------------------------------------------------

describe("TitleDetailService — TMDB series", () => {
  test("maps seasonCount, episodeCount, seasons[], and episode thumbnails", async () => {
    const restore = mockFetch((url) => {
      if (url.includes("/tv/1396") && !url.includes("/season/"))
        return jsonResponse({
          ...tmdbSeriesPayload(),
          credits: tmdbCreditsPayload(),
          external_ids: tmdbExternalIdsPayload(),
          videos: { results: [] },
        });
      if (url.includes("/tv/1396/season/1"))
        return jsonResponse(
          tmdbSeasonPayload(1, [
            { episode_number: 1, still_path: "/ep1.jpg" },
            { episode_number: 2, still_path: null },
          ]),
        );
      if (url.includes("/tv/1396/season/2"))
        return jsonResponse(tmdbSeasonPayload(2, [{ episode_number: 1, still_path: "/s2e1.jpg" }]));
      return null;
    });

    const detail = await fetchTitleDetail("tmdb:1396", "series");

    expect(detail.seasonCount).toBe(2);
    expect(detail.episodeCount).toBe(20);
    expect(detail.seasons).toBeDefined();
    expect(detail.seasons?.length).toBe(2);
    expect(detail.seasons?.[0]?.season).toBe(1);
    expect(detail.seasons?.[0]?.episodeCount).toBe(7);
    expect(detail.seasons?.[0]?.name).toBe("Season 1");

    // Season posters
    expect(detail.artwork?.seasonPosters?.[1]).toBe("https://image.tmdb.org/t/p/w342/s1.jpg");

    // Episode thumbnails
    expect(detail.artwork?.episodeThumbnails?.[episodeThumbKey(1, 1)]).toBe(
      "https://image.tmdb.org/t/p/w300/ep1.jpg",
    );
    // Episode with no still should be absent
    expect(detail.artwork?.episodeThumbnails?.[episodeThumbKey(1, 2)]).toBeUndefined();

    restore();
  });

  test("maps cast as actors with kind=actor", async () => {
    const restore = mockFetch((url) => {
      if (url.includes("/tv/1396") && !url.includes("/season/"))
        return jsonResponse({
          ...tmdbSeriesPayload(),
          credits: tmdbCreditsPayload(),
          external_ids: tmdbExternalIdsPayload(),
          videos: { results: [] },
        });
      if (url.includes("/season/")) return jsonResponse({ episodes: [] });
      return null;
    });

    const detail = await fetchTitleDetail("tmdb:1396", "series");

    expect(detail.cast?.[0]).toMatchObject({
      name: "Bryan Cranston",
      role: "Walter White",
      kind: "actor",
      photoUrl: "https://image.tmdb.org/t/p/w185/bryan.jpg",
    });
    // null profile_path → no photoUrl
    expect(detail.cast?.[1]?.photoUrl).toBeUndefined();

    restore();
  });
});

// ---------------------------------------------------------------------------
// 3. AniList mapping
// ---------------------------------------------------------------------------

describe("TitleDetailService — AniList anime", () => {
  test("maps title, year, synopsis, genres, studios, episodeCount, status", async () => {
    const restore = mockFetch((url) => {
      if (url.includes("graphql.anilist.co"))
        return jsonResponse({ data: { Media: anilistMediaPayload() } });
      return null;
    });

    const detail = await fetchTitleDetail("anilist:21", "series");

    expect(detail.title).toBe("One Piece");
    expect(detail.year).toBe("1999");
    expect(detail.synopsis).toContain("Luffy");
    expect(detail.genres).toContain("Action");
    expect(detail.genres).toContain("Fantasy");
    expect(detail.studios).toContain("Toei Animation");
    expect(detail.episodeCount).toBe(1000);
    expect(detail.status).toBe("airing");
    expect(detail.runtimeMinutes).toBe(24);
    expect(detail.releaseDate).toBe("1999-10-20");

    restore();
  });

  test("builds artwork with anilist poster and banner as backdrop", async () => {
    const restore = mockFetch((url) => {
      if (url.includes("graphql.anilist.co"))
        return jsonResponse({ data: { Media: anilistMediaPayload() } });
      return null;
    });

    const detail = await fetchTitleDetail("anilist:21", "series");

    expect(detail.artwork?.poster).toBe("https://anilist.co/poster.jpg");
    expect(detail.artwork?.backdrop).toBe("https://anilist.co/banner.jpg");
    expect(detail.artwork?.contributingSources).toContain("anilist");

    restore();
  });

  test("a rate-limited AniList placeholder is not cached past AniList recovery", async () => {
    let limited = true;
    const restore = mockFetch((url) => {
      if (!url.includes("graphql.anilist.co")) return null;
      return limited
        ? new Response("{}", { status: 429, headers: { "retry-after": "1" } })
        : jsonResponse({ data: { Media: anilistMediaPayload() } });
    });

    const degraded = await fetchTitleDetail("anilist:21", "series");
    expect(degraded.title).not.toBe("One Piece");

    // AniList recovers (the test reset clears the client's cooldown in place of waiting).
    limited = false;
    resetAniListClientForTest();
    const recovered = await fetchTitleDetail("anilist:21", "series");
    expect(recovered.title).toBe("One Piece");

    restore();
  });

  test("maps characters as voice cast with kind=voice", async () => {
    const restore = mockFetch((url) => {
      if (url.includes("graphql.anilist.co"))
        return jsonResponse({ data: { Media: anilistMediaPayload() } });
      return null;
    });

    const detail = await fetchTitleDetail("anilist:21", "series");

    expect(detail.cast?.[0]).toMatchObject({
      name: "Monkey D. Luffy",
      kind: "voice",
      photoUrl: "https://anilist.co/luffy.jpg",
    });
    expect(detail.cast?.[1]?.photoUrl).toBeUndefined();

    restore();
  });

  test("passes through anilistId and malId as externalIds", async () => {
    const restore = mockFetch((url) => {
      if (url.includes("graphql.anilist.co"))
        return jsonResponse({ data: { Media: anilistMediaPayload() } });
      return null;
    });

    const detail = await fetchTitleDetail("anilist:21", "series");

    expect(detail.externalIds?.anilistId).toBe("21");
    expect(detail.externalIds?.malId).toBe("12345");

    restore();
  });
});

// ---------------------------------------------------------------------------
// 4. Artwork preference per content kind
// ---------------------------------------------------------------------------

describe("TitleDetailService — artwork preference routing", () => {
  test("anime kind uses ARTWORK_PREFERENCE.anime (anilist > tmdb > tvdb > provider)", () => {
    // This directly tests the preference constant consumed by mergeArtwork
    const pref = ARTWORK_PREFERENCE.anime;
    expect(pref[0]).toBe("anilist");
    expect(pref[1]).toBe("tmdb");
  });

  test("series kind uses ARTWORK_PREFERENCE.series (tmdb > tvdb > anilist > provider)", () => {
    const pref = ARTWORK_PREFERENCE.series;
    expect(pref[0]).toBe("tmdb");
    expect(pref[1]).toBe("tvdb");
    expect(pref[2]).toBe("anilist");
  });

  test("movie kind uses ARTWORK_PREFERENCE.movie (tmdb first)", () => {
    const pref = ARTWORK_PREFERENCE.movie;
    expect(pref[0]).toBe("tmdb");
  });

  test("mergeArtwork with anime pref: anilist poster wins over tmdb poster", () => {
    const result = mergeArtwork(
      [
        { source: "tmdb", poster: "tmdb-poster", backdrop: "tmdb-bd" },
        { source: "anilist", poster: "anilist-poster" },
      ],
      ARTWORK_PREFERENCE.anime,
    );
    expect(result.poster).toBe("anilist-poster");
    // TMDB back-fills the backdrop that AniList lacks
    expect(result.backdrop).toBe("tmdb-bd");
  });

  test("mergeArtwork with series pref: tmdb poster wins over anilist poster", () => {
    const result = mergeArtwork(
      [
        { source: "tmdb", poster: "tmdb-poster" },
        { source: "anilist", poster: "anilist-poster", backdrop: "anilist-bd" },
      ],
      ARTWORK_PREFERENCE.series,
    );
    expect(result.poster).toBe("tmdb-poster");
    // AniList back-fills backdrop
    expect(result.backdrop).toBe("anilist-bd");
  });

  test("mergeArtwork season posters merge per-key across sources", () => {
    const result = mergeArtwork(
      [
        { source: "tmdb", seasonPosters: { 1: "tmdb-s1", 2: "tmdb-s2" } },
        { source: "anilist", seasonPosters: { 1: "al-s1", 3: "al-s3" } },
      ],
      ARTWORK_PREFERENCE.series,
    );
    expect(result.seasonPosters?.[1]).toBe("tmdb-s1"); // tmdb preferred
    expect(result.seasonPosters?.[2]).toBe("tmdb-s2");
    expect(result.seasonPosters?.[3]).toBe("al-s3"); // back-filled
  });
});

// ---------------------------------------------------------------------------
// 5. In-memory cache
// ---------------------------------------------------------------------------

describe("TitleDetailService — caching", () => {
  test("second call for same id+type returns cached result without another fetch", async () => {
    let calls = 0;
    const restore = mockFetch((url) => {
      if (
        url.includes("/movie/999") &&
        !url.includes("/credits") &&
        !url.includes("/external_ids")
      ) {
        calls++;
        return jsonResponse(tmdbMoviePayload({ id: 999, title: "Cached Movie" }));
      }
      if (url.includes("/movie/999/credits")) return jsonResponse({ cast: [] });
      if (url.includes("/movie/999/external_ids")) return jsonResponse({ imdb_id: null });
      return null;
    });

    const first = await fetchTitleDetail("tmdb:999", "movie");
    const second = await fetchTitleDetail("tmdb:999", "movie");

    expect(first).toBe(second); // same reference
    expect(calls).toBe(1); // only one main-detail fetch

    restore();
  });

  test("clearTitleDetailCache causes re-fetch", async () => {
    let calls = 0;
    const restore = mockFetch((url) => {
      if (
        url.includes("/movie/998") &&
        !url.includes("/credits") &&
        !url.includes("/external_ids")
      ) {
        calls++;
        return jsonResponse(tmdbMoviePayload({ id: 998, title: `Movie ${calls}` }));
      }
      if (url.includes("/movie/998/credits")) return jsonResponse({ cast: [] });
      if (url.includes("/movie/998/external_ids")) return jsonResponse({ imdb_id: null });
      return null;
    });

    await fetchTitleDetail("tmdb:998", "movie");
    clearTitleDetailCache();
    await fetchTitleDetail("tmdb:998", "movie");

    expect(calls).toBe(2);

    restore();
  });

  test("peekTitleDetail returns undefined when cold and the cached detail once warm", async () => {
    const restore = mockFetch((url) => {
      if (
        url.includes("/movie/997") &&
        !url.includes("/credits") &&
        !url.includes("/external_ids")
      ) {
        return jsonResponse(tmdbMoviePayload({ id: 997, title: "Peeked Movie" }));
      }
      if (url.includes("/movie/997/credits")) return jsonResponse({ cast: [] });
      if (url.includes("/movie/997/external_ids")) return jsonResponse({ imdb_id: null });
      return null;
    });

    // Cold: never fetched → no blocking, just undefined.
    expect(peekTitleDetail("tmdb:997", "movie")).toBeUndefined();

    const fetched = await fetchTitleDetail("tmdb:997", "movie");
    // Warm: same reference the fetch cached, no network call.
    expect(peekTitleDetail("tmdb:997", "movie")).toBe(fetched);

    restore();
  });
});

// ---------------------------------------------------------------------------
// 6. Graceful degradation
// ---------------------------------------------------------------------------

describe("TitleDetailService — graceful degradation", () => {
  test("returns a valid TitleDetail when TMDB returns non-OK (503)", async () => {
    const restore = mockFetch((_url) => new Response("", { status: 503 }));

    // Should not throw — returns a stub with just the id and type
    const detail = await fetchTitleDetail("tmdb:1", "movie");
    expect(detail.id).toBe("tmdb:1");
    expect(detail.type).toBe("movie");
    expect(detail.title).toBe("");

    restore();
  });

  test("failed or aborted TMDB fetches are not cached as Unknown placeholders", async () => {
    let available = false;
    const restore = mockFetch((url) => {
      if (!available) return new Response("", { status: 503 });
      if (url.includes("/movie/701") || url.includes("/movie/702")) {
        return jsonResponse({
          ...tmdbMoviePayload({ id: 701, title: "Recovered Movie" }),
          credits: { cast: [] },
          external_ids: tmdbExternalIdsPayload(),
          videos: { results: [] },
        });
      }
      return null;
    });

    const degraded = await fetchTitleDetail("tmdb:701", "movie");
    expect(degraded.title).toBe("");
    expect(peekTitleDetail("tmdb:701", "movie")).toBeUndefined();

    // Clear TMDB proxy host breaker state, then verify the next call succeeds
    // without having to clear the title detail cache.
    available = true;
    clearTmdbSessionCache();
    const recovered = await fetchTitleDetail("tmdb:701", "movie");
    expect(recovered.title).toBe("Recovered Movie");
    expect(peekTitleDetail("tmdb:701", "movie")?.title).toBe("Recovered Movie");

    // An aborted fetch must also never populate the cache.
    const abortController = new AbortController();
    abortController.abort();
    const aborted = await fetchTitleDetail("tmdb:702", "movie", abortController.signal);
    expect(aborted.title).toBe("");
    expect(peekTitleDetail("tmdb:702", "movie")).toBeUndefined();

    restore();
  });

  test("refreshing Discover mid-load does not drop a season the detail is still verifying", async () => {
    // Discover's refresh (RecommendationServiceImpl.clearCache) clears the
    // TMDB session cache while a title-detail load waits on a season lookup.
    // That lookup must still answer its caller: a cancelled lookup read as a
    // missing season, and the partial detail was cached for five minutes.
    const seasonRequested = Promise.withResolvers<void>();
    const seasonAnswer = Promise.withResolvers<Response>();
    mockFetch((url) => {
      if (url.includes("/tv/4242/season/1")) {
        seasonRequested.resolve();
        return seasonAnswer.promise;
      }
      if (url.includes("/tv/4242")) {
        return jsonResponse({
          ...tmdbSeriesPayload({
            id: 4242,
            name: "Verifying Show",
            // No air date: the season is listed only once its episodes are seen.
            seasons: [{ season_number: 1, episode_count: 2, name: "Season 1", air_date: "" }],
          }),
          credits: { cast: [] },
          external_ids: tmdbExternalIdsPayload(),
          videos: { results: [] },
        });
      }
      return null;
    });

    const loading = fetchTitleDetail("tmdb:4242", "series");
    await seasonRequested.promise;
    clearTmdbSessionCache();
    seasonAnswer.resolve(
      jsonResponse({
        season_number: 1,
        episodes: [
          { episode_number: 1, air_date: "2020-01-01", still_path: null },
          { episode_number: 2, air_date: "2020-01-08", still_path: null },
        ],
      }),
    );

    const detail = await loading;
    expect(detail.seasons?.map((season) => season.season)).toEqual([1]);
    // Reopening serves the complete detail, not a partial one.
    expect(peekTitleDetail("tmdb:4242", "series")?.seasons?.map((s) => s.season)).toEqual([1]);
  });

  test("returns a valid TitleDetail when AniList is unreachable", async () => {
    const restore = mockFetch((_url) => {
      throw new Error("Network error");
    });

    const detail = await fetchTitleDetail("anilist:99", "series");
    expect(detail.id).toBe("anilist:99");
    expect(detail.type).toBe("series");

    restore();
  });

  test("TMDB partial failure (credits 500): still returns detail without cast", async () => {
    const restore = mockFetch((url) => {
      if (url.includes("/movie/777") && !url.includes("/credits") && !url.includes("/external_ids"))
        return jsonResponse(tmdbMoviePayload({ id: 777 }));
      if (url.includes("/movie/777/credits")) return new Response("Error", { status: 500 });
      if (url.includes("/movie/777/external_ids")) return jsonResponse({ imdb_id: null });
      return null;
    });

    const detail = await fetchTitleDetail("tmdb:777", "movie");
    expect(detail.title).toBe("Fight Club");
    // Cast is empty/undefined because credits failed — but detail is otherwise valid
    expect(detail.cast === undefined || detail.cast.length === 0).toBe(true);

    restore();
  });
});

// ---------------------------------------------------------------------------
// 7. Bare numeric id treated as TMDB id
// ---------------------------------------------------------------------------

describe("TitleDetailService — id format compat", () => {
  test("bare numeric id is treated as tmdb id", async () => {
    const restore = mockFetch((url) => {
      if (url.includes("/movie/550"))
        return jsonResponse({
          ...tmdbMoviePayload(),
          credits: { cast: [] },
          external_ids: tmdbExternalIdsPayload(),
          videos: { results: [] },
        });
      return null;
    });

    const detail = await fetchTitleDetail("550", "movie");
    expect(detail.title).toBe("Fight Club");

    restore();
  });

  test("a bare numeric id on an anime title is AniList, never TMDB", async () => {
    // Miruro/AniList lanes carry bare-numeric AniList ids. Treating one as a
    // TMDB id fetched an unrelated entry under the same number, which is how
    // "My Roommate is a Cat" rendered a 1994 CCTV documentary after a provider
    // hop moved it onto the AniList-id lane.
    clearTitleDetailCache();
    const requested: string[] = [];
    const restore = mockFetch((url) => {
      requested.push(url);
      if (url.includes("graphql") || url.includes("anilist")) {
        return jsonResponse({ data: { Media: anilistMediaPayload() } });
      }
      return null;
    });

    await fetchTitleDetail("101922", "series", undefined, { isAnime: true });

    expect(requested.some((url) => url.includes("/tv/101922"))).toBe(false);
    expect(requested.some((url) => url.includes("/movie/101922"))).toBe(false);

    restore();
    clearTitleDetailCache();
  });

  test("a bare numeric id on a non-anime title still resolves via TMDB", async () => {
    clearTitleDetailCache();
    const restore = mockFetch((url) => {
      if (url.includes("/movie/550"))
        return jsonResponse({
          ...tmdbMoviePayload(),
          credits: { cast: [] },
          external_ids: tmdbExternalIdsPayload(),
          videos: { results: [] },
        });
      return null;
    });

    const detail = await fetchTitleDetail("550", "movie", undefined, { isAnime: false });
    expect(detail.title).toBe("Fight Club");

    restore();
    clearTitleDetailCache();
  });
});

// ---------------------------------------------------------------------------
// Cross-catalog coherence
// ---------------------------------------------------------------------------

/**
 * An anime panel must not take its identity from one catalog and its facts from
 * another.
 *
 * Observed on *Road to Ninja: Naruto the Movie*: the panel read
 * "1985 · 1h 37m · Comedy" beside the correct title and synopsis, and
 * contradicted the player's own progress bar, which showed 1:49:56.
 *
 * Nothing upstream guarantees the two records describe the same work. `tmdbId`
 * can arrive from a caller hint or the AniList→TMDB crosswalk, and a wrong
 * mapping still returns a perfectly valid TMDB record — for a different film.
 * Title and synopsis preferred AniList while year, runtime and genre preferred
 * TMDB, so a bad crosswalk corrupted exactly the visible facts and left the
 * name intact, which reads as a data bug rather than a lookup bug.
 */
describe("anime detail stays coherent across catalogs", () => {
  const ANIME_HINTS = { isAnime: true, externalIds: { anilistId: "16870", tmdbId: "99999" } };

  function serveMismatch(): () => void {
    return mockFetch((url) => {
      if (url.includes("graphql") || url.includes("anilist")) {
        return jsonResponse({
          data: {
            Media: anilistMediaPayload({
              id: 16870,
              title: {
                romaji: "Road to Ninja: Naruto the Movie",
                english: "Road to Ninja: Naruto the Movie",
                native: "",
              },
              description: "Naruto and Sakura are sent to an alternate world.",
              format: "MOVIE",
              episodes: 1,
              duration: 109,
              genres: ["Action", "Adventure"],
              startDate: { year: 2012, month: 7, day: 28 },
            }),
          },
        });
      }
      // A different film entirely, which is what a bad crosswalk returns.
      return jsonResponse(
        tmdbMoviePayload({
          id: 99999,
          title: "Some Unrelated 1985 Comedy",
          overview: "Not this film.",
          release_date: "1985-06-01",
          runtime: 97,
          genres: [{ id: 35, name: "Comedy" }],
        }),
      );
    });
  }

  test("a mismatched TMDB record cannot supply year, runtime or genre", async () => {
    const restore = serveMismatch();
    try {
      const detail = await fetchTitleDetail("anilist:16870", "movie", undefined, ANIME_HINTS);

      // Identity was already correct — that is what made this hard to spot.
      expect(detail.title).toBe("Road to Ninja: Naruto the Movie");

      // The facts must now come from the same record as the identity.
      expect(detail.year).toBe("2012");
      expect(detail.runtimeMinutes).toBe(109);
      expect(detail.genres?.[0]).not.toBe("Comedy");
    } finally {
      restore();
    }
  });

  test("a season on AniList keeps its own count and status, not the whole show's", async () => {
    const restore = mockFetch((url) => {
      if (url.includes("graphql") || url.includes("anilist")) {
        return jsonResponse({
          data: { Media: anilistMediaPayload({ id: 154587, episodes: 28, status: "FINISHED" }) },
        });
      }
      return jsonResponse(tmdbSeriesPayload({ id: 209867, status: "Returning Series" }));
    });
    try {
      const detail = await fetchTitleDetail("anilist:154587", "series", undefined, {
        isAnime: true,
        externalIds: { anilistId: "154587", tmdbId: "209867" },
      });
      expect(detail.episodeCount).toBe(28);
      expect(detail.seasonCount).toBeUndefined();
      expect(detail.status).toBe("released");
    } finally {
      restore();
    }
  });

  test.each([
    ["Returning Series", null, "between-seasons"],
    ["Returning Series", { air_date: "2027-01-15" }, "airing"],
    ["In Production", null, "upcoming"],
    ["Ended", null, "released"],
  ] as const)("a %s show with next episode %p is %s", async (status, next, expected) => {
    const restore = mockFetch((url) =>
      /\/tv\/1396(?:\?|$)/u.test(url)
        ? jsonResponse(tmdbSeriesPayload({ status, next_episode_to_air: next }))
        : null,
    );
    try {
      expect((await fetchTitleDetail("1396", "series")).status).toBe(expected);
    } finally {
      restore();
    }
  });

  test("the panel no longer contradicts the player's runtime", async () => {
    const restore = serveMismatch();
    try {
      const detail = await fetchTitleDetail("anilist:16870", "movie", undefined, ANIME_HINTS);
      // 1:49:56 on the progress bar; the panel claimed 1h 37m.
      expect(detail.runtimeMinutes).toBeGreaterThan(100);
    } finally {
      restore();
    }
  });

  test("an agreeing TMDB record still contributes — this is not TMDB removal", async () => {
    const restore = mockFetch((url) => {
      if (url.includes("graphql") || url.includes("anilist")) {
        return jsonResponse({
          data: {
            Media: anilistMediaPayload({
              id: 16870,
              title: { romaji: "Agreeing Film", english: "Agreeing Film", native: "" },
              format: "MOVIE",
              episodes: 1,
              duration: undefined,
              genres: [],
              startDate: { year: 2012, month: 7, day: 28 },
            }),
          },
        });
      }
      return jsonResponse(
        tmdbMoviePayload({
          id: 4242,
          title: "Agreeing Film",
          release_date: "2012-08-01",
          runtime: 109,
          genres: [{ id: 28, name: "Action" }],
        }),
      );
    });
    try {
      const detail = await fetchTitleDetail("anilist:16870", "movie", undefined, {
        isAnime: true,
        externalIds: { anilistId: "16870", tmdbId: "4242" },
      });
      // Same year, so the record is trusted and fills what AniList lacks.
      expect(detail.runtimeMinutes).toBe(109);
      expect(detail.genres).toContain("Action");
    } finally {
      restore();
    }
  });
});

/**
 * The details rail rendered "episodes 448.2".
 *
 * An episode count is a whole number of episodes, and the rail printed whatever
 * the catalog handed it. `Number(...)` and a bare `typeof === "number"` both let
 * a fractional value through, so a malformed upstream field became a confident
 * wrong fact on screen. Anything that is not a positive integer is now dropped,
 * which renders as an absent row — "unknown" rather than a lie.
 */
describe("episode counts are whole numbers", () => {
  afterEach(() => {
    clearTitleDetailCache();
  });

  test("drops a fractional AniList episode count instead of rendering it", async () => {
    const restore = mockFetch((url) => {
      if (url.includes("graphql.anilist.co"))
        return jsonResponse({ data: { Media: anilistMediaPayload({ episodes: 448.2 }) } });
      return null;
    });

    try {
      const detail = await fetchTitleDetail("anilist:21", "series");
      expect(detail.episodeCount).toBeUndefined();
    } finally {
      restore();
    }
  });

  test("keeps a real AniList episode count", async () => {
    const restore = mockFetch((url) => {
      if (url.includes("graphql.anilist.co"))
        return jsonResponse({ data: { Media: anilistMediaPayload({ episodes: 24 }) } });
      return null;
    });

    try {
      const detail = await fetchTitleDetail("anilist:21", "series");
      expect(detail.episodeCount).toBe(24);
    } finally {
      restore();
    }
  });

  test("rejects zero, negative, and non-numeric counts alike", async () => {
    for (const episodes of [0, -5, "many", null, Number.NaN]) {
      clearTitleDetailCache();
      const restore = mockFetch((url) => {
        if (url.includes("graphql.anilist.co"))
          return jsonResponse({ data: { Media: anilistMediaPayload({ episodes }) } });
        return null;
      });
      try {
        const detail = await fetchTitleDetail("anilist:21", "series");
        expect(detail.episodeCount).toBeUndefined();
      } finally {
        restore();
      }
    }
  });

  test("a rejected count records where the bad value came from (#273)", async () => {
    const records: Array<{ msg: string; data?: Record<string, unknown> }> = [];
    const capture = {
      child: () => ({
        debug: (msg: string, data?: Record<string, unknown>) => records.push({ msg, data }),
        info: () => {},
        warn: () => {},
        error: () => {},
        fatal: () => {},
      }),
    };
    // SAFETY: deliberately partial test stub — the test only exercises the members it defines.
    initLogger(true, capture as never);
    const restore = mockFetch((url) => {
      if (url.includes("graphql.anilist.co"))
        return jsonResponse({ data: { Media: anilistMediaPayload({ episodes: 448.2 }) } });
      return null;
    });

    try {
      const detail = await fetchTitleDetail("anilist:21", "series");
      expect(detail.episodeCount).toBeUndefined();
      const record = records.find(
        (r) => r.msg === "episodeCount rejected: non-integer upstream value",
      );
      expect(record?.data).toMatchObject({
        site: "anilist-media",
        titleId: "21",
        value: "448.2",
      });
    } finally {
      restore();
      initLogger(false);
    }
  });
});

function seriesDetail(
  id: number,
  name: string,
  seasons: readonly {
    readonly season_number: number;
    readonly episode_count: number;
    readonly name: string;
    readonly air_date: string;
    readonly poster_path: string | null;
  }[],
) {
  return {
    ...tmdbSeriesPayload({ id, name, seasons: [...seasons] }),
    credits: { cast: [] },
    external_ids: tmdbExternalIdsPayload(),
    videos: { results: [] },
  };
}

describe("title detail cache completeness and generation", () => {
  test("a 503 on an undated season is not cached, so recovery within five minutes shows the season", async () => {
    let seasonUp = false;
    mockFetch((url) => {
      if (url.includes("/tv/8800/season/1")) {
        return seasonUp
          ? jsonResponse({
              season_number: 1,
              episodes: [
                { episode_number: 1, air_date: "2020-01-01", name: "Pilot", still_path: null },
              ],
            })
          : new Response("unavailable", { status: 503 });
      }
      if (url.includes("/tv/8800")) {
        return jsonResponse(
          seriesDetail(8800, "Undated Show", [
            {
              season_number: 1,
              episode_count: 1,
              name: "Season 1",
              air_date: "",
              poster_path: null,
            },
          ]),
        );
      }
      return null;
    });

    const hidden = await fetchTitleDetail("tmdb:8800", "series");
    expect(hidden.seasons?.map((season) => season.season) ?? []).not.toContain(1);
    expect(peekTitleDetail("tmdb:8800", "series")).toBeUndefined();

    seasonUp = true;
    clearTmdbSessionCache();
    const recovered = await fetchTitleDetail("tmdb:8800", "series");
    expect(recovered.seasons?.map((season) => season.season)).toEqual([1]);
    expect(peekTitleDetail("tmdb:8800", "series")?.seasons?.map((season) => season.season)).toEqual(
      [1],
    );
  });

  test("an undated season body without an episodes array is not a complete detail", async () => {
    mockFetch((url) => {
      if (url.includes("/tv/8802/season/1")) return jsonResponse({});
      if (url.includes("/tv/8802")) {
        return jsonResponse(
          seriesDetail(8802, "Shapeless Season", [
            {
              season_number: 1,
              episode_count: 1,
              name: "Season 1",
              air_date: "",
              poster_path: null,
            },
          ]),
        );
      }
      return null;
    });

    const hidden = await fetchTitleDetail("tmdb:8802", "series");
    expect(hidden.seasons?.map((season) => season.season) ?? []).not.toContain(1);
    expect(peekTitleDetail("tmdb:8802", "series")).toBeUndefined();
  });

  test("an undated season with an empty episodes array is a complete empty answer", async () => {
    mockFetch((url) => {
      if (url.includes("/tv/8803/season/1")) return jsonResponse({ episodes: [] });
      if (url.includes("/tv/8803")) {
        return jsonResponse(
          seriesDetail(8803, "Empty Season", [
            {
              season_number: 1,
              episode_count: 1,
              name: "Season 1",
              air_date: "",
              poster_path: null,
            },
          ]),
        );
      }
      return null;
    });

    const detail = await fetchTitleDetail("tmdb:8803", "series");
    expect(detail.seasons ?? []).toEqual([]);
    expect(peekTitleDetail("tmdb:8803", "series")?.title).toBe("Empty Season");
  });

  test("a thumbnail failure still caches the detail", async () => {
    mockFetch((url) => {
      if (url.includes("/tv/8801/season/")) return new Response("no stills", { status: 503 });
      if (url.includes("/tv/8801")) {
        return jsonResponse(
          seriesDetail(8801, "Dated Show", [
            {
              season_number: 1,
              episode_count: 2,
              name: "Season 1",
              air_date: "2020-01-01",
              poster_path: "/s1.jpg",
            },
          ]),
        );
      }
      return null;
    });

    const detail = await fetchTitleDetail("tmdb:8801", "series");
    expect(detail.seasons?.map((season) => season.season)).toEqual([1]);
    expect(peekTitleDetail("tmdb:8801", "series")?.title).toBe("Dated Show");
  });

  test("a late detail does not overwrite a newer one", async () => {
    const started = Promise.withResolvers<void>();
    const release = Promise.withResolvers<Response>();
    let phase: "old" | "fresh" = "old";
    mockFetch((url) => {
      if (!url.includes("/movie/77")) return null;
      if (phase === "old") {
        started.resolve();
        return release.promise;
      }
      return jsonResponse({
        ...tmdbMoviePayload({ id: 77, title: "Fresh" }),
        credits: { cast: [] },
        external_ids: tmdbExternalIdsPayload(),
        videos: { results: [] },
      });
    });

    const late = fetchTitleDetail("tmdb:77", "movie");
    await started.promise;
    phase = "fresh";
    clearTitleDetailCache();
    const fresh = await fetchTitleDetail("tmdb:77", "movie");
    expect(fresh.title).toBe("Fresh");
    release.resolve(
      jsonResponse({
        ...tmdbMoviePayload({ id: 77, title: "Old" }),
        credits: { cast: [] },
        external_ids: tmdbExternalIdsPayload(),
        videos: { results: [] },
      }),
    );
    await late;
    expect(peekTitleDetail("tmdb:77", "movie")?.title).toBe("Fresh");
  });

  test("title A's AniList failure does not block caching title B", async () => {
    const started = Promise.withResolvers<void>();
    const release = Promise.withResolvers<Response>();
    mockFetch((url) => {
      if (url.includes("/movie/2")) {
        started.resolve();
        return release.promise;
      }
      if (url.includes("graphql.anilist.co")) throw new Error("AniList network down");
      return null;
    });

    const loadingB = fetchTitleDetail("tmdb:2", "movie");
    await started.promise;
    await fetchTitleDetail("anilist:1", "series");
    release.resolve(
      jsonResponse({
        ...tmdbMoviePayload({ id: 2, title: "Independent" }),
        credits: { cast: [] },
        external_ids: tmdbExternalIdsPayload(),
        videos: { results: [] },
      }),
    );
    const detailB = await loadingB;
    expect(detailB.title).toBe("Independent");
    expect(peekTitleDetail("tmdb:2", "movie")?.title).toBe("Independent");
    expect(peekTitleDetail("anilist:1", "series")).toBeUndefined();
  });

  test("a saved match that cannot be read does not cost the anime its page", async () => {
    bindTitleDetailCrosswalk(() => {
      throw new Error("database is locked");
    });
    mockFetch((url) =>
      url.includes("graphql.anilist.co")
        ? jsonResponse({ data: { Media: anilistMediaPayload() } })
        : null,
    );
    const detail = await fetchTitleDetail("anilist:21", "series", undefined, { isAnime: true });
    expect(detail.title).toBe("One Piece");
  });

  test("an anime title fetched through the crosswalk does not cache when TMDB fails", async () => {
    bindTitleDetailCrosswalk(() => ({ tmdbId: "555" }));
    let tmdbDown = true;
    mockFetch((url) => {
      if (url.includes("graphql.anilist.co")) {
        return jsonResponse({ data: { Media: anilistMediaPayload() } });
      }
      if (url.includes("/tv/555")) {
        return tmdbDown
          ? new Response("down", { status: 503 })
          : jsonResponse(
              seriesDetail(555, "One Piece", [
                {
                  season_number: 1,
                  episode_count: 7,
                  name: "Season 1",
                  air_date: "2008-01-20",
                  poster_path: "/s1.jpg",
                },
              ]),
            );
      }
      return null;
    });

    const degraded = await fetchTitleDetail("anilist:21", "series", undefined, { isAnime: true });
    expect(degraded.title).toBe("One Piece");
    expect(peekTitleDetail("anilist:21", "series")).toBeUndefined();

    tmdbDown = false;
    clearTmdbSessionCache();
    const recovered = await fetchTitleDetail("anilist:21", "series", undefined, { isAnime: true });
    expect(recovered.title).toBe("One Piece");
    expect(peekTitleDetail("anilist:21", "series")?.title).toBe("One Piece");
  });

  test("an anime title fetched through the crosswalk does not cache when AniList fails", async () => {
    bindTitleDetailCrosswalk(() => ({ tmdbId: "556" }));
    let anilistDown = true;
    mockFetch((url) => {
      if (url.includes("graphql.anilist.co")) {
        if (anilistDown) throw new Error("AniList network down");
        return jsonResponse({ data: { Media: anilistMediaPayload({ id: 22 }) } });
      }
      if (url.includes("/tv/556")) return jsonResponse(seriesDetail(556, "From TMDB", []));
      return null;
    });

    await fetchTitleDetail("anilist:22", "series", undefined, { isAnime: true });
    expect(peekTitleDetail("anilist:22", "series")).toBeUndefined();

    anilistDown = false;
    resetAniListClientForTest();
    clearTmdbSessionCache();
    const recovered = await fetchTitleDetail("anilist:22", "series", undefined, { isAnime: true });
    expect(recovered.sources).toContain("tmdb");
    expect(peekTitleDetail("anilist:22", "series")).toBeDefined();
  });
});
