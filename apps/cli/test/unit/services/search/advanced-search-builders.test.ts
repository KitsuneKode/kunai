import { describe, expect, test } from "bun:test";

import { normalizeSearchIntent } from "@/domain/search/SearchIntent";
import { buildTmdbDiscoverPlan, buildTmdbDiscoverUrls, discoverTmdbCatalog } from "@/search";
import { buildAniListSearchRequest } from "@/services/search/definitions/anilist";

describe("advanced search builders", () => {
  test("builds queryless TMDB discover URLs from structured filters", () => {
    const urls = buildTmdbDiscoverUrls(
      normalizeSearchIntent({
        query: "",
        mode: "series",
        filters: { type: "series", genres: ["drama"], minRating: 8, year: 2024 },
        sort: "popular",
      }),
    );

    expect(urls).toHaveLength(1);
    expect(urls[0]?.type).toBe("series");
    expect(urls[0]?.url).toContain("/discover/tv?");
    expect(urls[0]?.url).toContain("with_genres=18");
    expect(urls[0]?.url).toContain("vote_average.gte=8");
    expect(urls[0]?.url).toContain("first_air_date_year=2024");
    expect(urls[0]?.url).toContain("sort_by=popularity.desc");
  });

  test("reports only the TMDB filters that can actually be pushed upstream", () => {
    const plan = buildTmdbDiscoverPlan(
      normalizeSearchIntent({
        query: "",
        mode: "series",
        filters: { genres: ["drama", "slice-of-life"], minRating: 8, year: 2024 },
        sort: "popular",
      }),
    );

    expect(plan.urls).toHaveLength(2);
    expect(plan.evidence).toEqual({
      upstream: ["genres", "minRating", "year", "sort"],
      unsupported: ["genres"],
    });
  });

  test("keeps text TMDB search on the existing search endpoint", () => {
    const urls = buildTmdbDiscoverUrls(
      normalizeSearchIntent({
        query: "Dune",
        mode: "series",
        filters: { genres: ["sci-fi"] },
      }),
    );

    expect(urls).toEqual([]);
  });

  test("builds AniList GraphQL variables from anime filters", () => {
    const request = buildAniListSearchRequest(
      normalizeSearchIntent({
        query: "",
        mode: "anime",
        filters: { genres: ["slice-of-life"], minRating: 7.5, year: 2022 },
        sort: "rating",
      }),
    );

    expect(request.variables).toEqual({
      page: 1,
      sort: ["SCORE_DESC"],
      genres: ["Slice of Life"],
      score: 74,
      after: 20211231,
      before: 20230101,
    });
  });

  test("pushes multiple AniList genres with genre_in", () => {
    const request = buildAniListSearchRequest(
      normalizeSearchIntent({
        query: "",
        mode: "anime",
        filters: { genres: ["action", "slice-of-life"] },
      }),
    );

    expect(request.variables.genres).toEqual(["Action", "Slice of Life"]);
    expect(request.query).toContain("genre_in:$genres");
  });

  test("returns partial TMDB discover results when one discover endpoint fails", async () => {
    const originalFetch = globalThis.fetch;
    let calls = 0;
    globalThis.fetch = (async (input: string | URL | Request) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.includes("/discover/movie")) throw new Error("movie endpoint down");
      calls += 1;
      return new Response(
        JSON.stringify({
          results: [
            {
              id: 10,
              media_type: "tv",
              name: "Still Available",
              first_air_date: "2024-01-01",
            },
          ],
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    }) as unknown as typeof fetch;

    try {
      const results = await discoverTmdbCatalog(
        normalizeSearchIntent({
          query: "",
          mode: "all",
          filters: { genres: ["drama"] },
        }),
      );

      expect(results.map((result) => result.id)).toEqual(["10"]);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});

test("series pagination keeps the mixed catalog after a typed outage", async () => {
  const original = globalThis.fetch;
  let recovered = false;
  const intent = normalizeSearchIntent({
    query: "stable mirror test",
    mode: "series",
    filters: { type: "series" },
  });
  // SAFETY: the search only calls fetch; it never touches the helpers on it.
  globalThis.fetch = (async (input: string | URL | Request) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    const mixed = url.pathname.endsWith("/search/multi");
    if (!mixed && !recovered) throw new Error("typed search unavailable");
    if (mixed) recovered = true;
    const page = Number(url.searchParams.get("page"));
    return Response.json({
      total_pages: 5,
      results: [
        { id: mixed ? page : 100 + page, name: "Series", media_type: "tv" },
        { id: 200 + page, title: "Movie", media_type: "movie" },
      ],
    });
  }) as typeof fetch;
  try {
    let mixed = false;
    let next: number | undefined;
    const rows = await discoverTmdbCatalog(intent, undefined, {
      narrow: async (matches) => matches,
      onNextPage: (page) => {
        next = page;
      },
      onMixed: () => {
        mixed = true;
      },
    });
    expect(rows.map((row) => row.id)).toEqual(["1", "2", "3", "4"]);
    expect(mixed).toBe(true);
    expect(next).toBe(5);
    const more = await discoverTmdbCatalog(intent, undefined, { startPage: next, mixed });
    expect(more.map((row) => row.id)).toEqual(["5"]);
  } finally {
    globalThis.fetch = original;
  }
});
