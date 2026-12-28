import { describe, expect, test } from "bun:test";

import { createPhoneAnswers } from "@/app/serve/phone-answers";
import { shareUrlOf } from "@/app/serve/phone-cards";
import { PhoneLibrary } from "@/app/serve/phone-library";

describe("share, surprise me, and not interested", () => {
  test("builds public share links for AniList, IMDb, and TMDB titles", () => {
    expect(
      shareUrlOf({
        lane: "anime",
        title: {
          id: "154587",
          type: "series",
          name: "Frieren",
          externalIds: { anilistId: "154587" },
        },
      }),
    ).toBe("https://anilist.co/anime/154587");
    expect(
      shareUrlOf({
        lane: "screen",
        title: { id: "438631", type: "movie", name: "Dune", externalIds: { imdbId: "tt1160419" } },
      }),
    ).toBe("https://www.imdb.com/title/tt1160419/");
    expect(
      shareUrlOf({
        lane: "screen",
        title: { id: "1399", type: "series", name: "GoT", externalIds: { tmdbId: "1399" } },
      }),
    ).toBe("https://www.themoviedb.org/tv/1399");
  });

  test("filters hidden titles from picks and surprise while keeping search intact", async () => {
    const hidden = new Set<string>();
    const library = new PhoneLibrary(
      {
        config: { defaultMode: "series", provider: "tmdb", animeProvider: "hianime" } as never,
        providerRegistry: {} as never,
        searchRegistry: {} as never,
        historyRepository: { listLatestByTitle: () => [] } as never,
        continueWatchingService: { recentRow: () => [] } as never,
        queueService: { getUnplayed: () => [] } as never,
        catalogIdentityService: {} as never,
        listService: { getWatchlist: () => [], getFavorites: () => [] } as never,
        recommendationService: {} as never,
        episodeMarks: {} as never,
      },
      {
        trending: async () => ({
          results: [
            {
              id: "100",
              type: "movie",
              title: "Hidden Film",
              year: "2025",
              overview: "Skip me",
              posterPath: null,
              metadataSource: "tmdb",
            },
            {
              id: "200",
              type: "movie",
              title: "Pick Me",
              year: "2025",
              overview: "Good film",
              posterPath: null,
              metadataSource: "tmdb",
            },
          ],
        }),
        search: async () => ({
          results: [
            {
              id: "100",
              type: "movie",
              title: "Hidden Film",
              year: "2025",
              overview: "Still searchable",
              posterPath: null,
              metadataSource: "tmdb",
            },
          ],
        }),
        page: async () => null,
        seasons: async () => [],
        episodes: async () => [],
      } as never,
      () => Date.parse("2026-12-29T12:00:00Z"),
      {
        has: (keys) => keys.some((k) => hidden.has(k)),
        set: (_title, keys, value) => {
          for (const k of keys) {
            if (value) hidden.add(k);
            else hidden.delete(k);
          }
        },
      },
      () => 0,
    );

    const card = library.register(
      {
        id: "100",
        type: "movie",
        title: "Hidden Film",
        year: "2025",
        overview: "Skip me",
        posterPath: null,
        metadataSource: "tmdb",
      },
      "screen",
    );
    const known = library.known(card.key)!;
    library.setHidden(known, true);

    const pick = await library.surprise("screen", new AbortController().signal);
    expect(pick?.title).toBe("Pick Me");

    const searched = await library.search("Hidden Film", "screen", new AbortController().signal);
    expect(searched.cards).toHaveLength(1);
    expect(searched.cards[0]?.title).toBe("Hidden Film");
  });

  test("routes GET /api/surprise and POST /api/not-interested", async () => {
    let savedHidden = false;
    const answers = createPhoneAnswers({
      library: {
        known: () => ({ lane: "screen", title: { id: "100", type: "movie", name: "Film" } }),
        surprise: async () => ({ key: "screen:movie:200", title: "Surprise", kind: "film" }),
        setHidden: (_known: unknown, value: boolean) => {
          savedHidden = value;
          return value;
        },
      } as never,
      playback: {} as never,
      shelf: {} as never,
      settings: { read: () => ({}) as never, change: async () => null },
    });

    const surpriseRes = await answers(
      new Request("http://127.0.0.1:8486/api/surprise"),
      {},
      "dev",
      new AbortController().signal,
    );
    expect(surpriseRes.status).toBe(200);
    expect(((await surpriseRes.json()) as { card: { title: string } }).card.title).toBe("Surprise");

    const hideRes = await answers(
      new Request("http://127.0.0.1:8486/api/not-interested", { method: "POST" }),
      { key: "screen:movie:100", hidden: true },
      "dev",
      new AbortController().signal,
    );
    expect(hideRes.status).toBe(200);
    expect(savedHidden).toBe(true);
  });
});
