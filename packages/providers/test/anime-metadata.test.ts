import { afterEach, describe, expect, test } from "bun:test";

import {
  allMangaEpisodeMetadataCacheKey,
  animeEpisodeMark,
  clearAnimeMetadataCacheForTest,
  enrichEpisodeOptionsWithAnimeMetadata,
  episodeMetadataTitleCoverage,
  fetchAnimeEpisodeMetadataByNumber,
  formatAnimeEpisodeLabel,
  getSeededEpisodeMetadata,
  mergeMiruroPipeEpisodeMetadata,
  parseAllMangaEpisodeNumber,
  pipeEpisodeMetadataTitleCoverage,
  seedEpisodeMetadataFromProvider,
  shouldSkipExternalEpisodeMetadataEnrichment,
  type AnimeEpisodeMetadata,
} from "../src/shared/anime-metadata";
import { createJikanEpisodeClient } from "../src/shared/jikan-episodes";

afterEach(() => {
  clearAnimeMetadataCacheForTest();
});

describe("anime metadata helpers", () => {
  test("a source's own filler flag is a mark, not a word in the title", () => {
    expect(formatAnimeEpisodeLabel(1, "Ryomen Sukuna")).toBe("Episode 1 · Ryomen Sukuna");
    expect(animeEpisodeMark({ isFiller: true })).toBe("filler");
    expect(animeEpisodeMark({ isRecap: true })).toBe("recap");
    expect(animeEpisodeMark({ isFiller: false })).toBeUndefined();
    expect(animeEpisodeMark(undefined)).toBeUndefined();
  });

  test("parseAllMangaEpisodeNumber reads detail episode string", () => {
    expect(
      parseAllMangaEpisodeNumber({
        index: 1,
        label: "Episode 12",
        detail: "12",
      }),
    ).toBe(12);
  });

  test("mergeMiruroPipeEpisodeMetadata captures stills and enrich prefers longer titles", () => {
    const metadata = new Map<number, import("../src/shared/anime-metadata").AnimeEpisodeMetadata>();
    mergeMiruroPipeEpisodeMetadata(metadata, [
      {
        number: 1,
        title: "I'm Luffy!",
        description: "Short synopsis",
        image: "https://image.tmdb.org/t/p/original/still.jpg",
      },
    ]);
    mergeMiruroPipeEpisodeMetadata(metadata, []);
    metadata.set(1, {
      number: 1,
      title: "I'm Luffy! The Man Who Will Become the Pirate King!",
      thumbnail: metadata.get(1)?.thumbnail,
      synopsis: metadata.get(1)?.synopsis,
      source: "merged",
    });

    const enriched = enrichEpisodeOptionsWithAnimeMetadata(
      [{ index: 1, label: "Episode 1" }],
      metadata,
      (episode) => episode.index,
    );
    expect(enriched[0]?.name).toBe("I'm Luffy! The Man Who Will Become the Pirate King!");
    expect(enriched[0]?.artwork?.thumbnailUrl).toBe(
      "https://image.tmdb.org/t/p/original/still.jpg",
    );
    expect(metadata.get(1)?.thumbnail).toBe("https://image.tmdb.org/t/p/original/still.jpg");
  });

  test("seedEpisodeMetadataFromProvider round-trips through getSeededEpisodeMetadata", () => {
    const key = allMangaEpisodeMetadataCacheKey("show-abc", "sub");
    seedEpisodeMetadataFromProvider(key, [
      { number: 1, title: "The Beginning", source: "allmanga" },
      { number: 2, title: "Next Step", source: "allmanga" },
    ]);

    const seeded = getSeededEpisodeMetadata(key);
    expect(seeded?.get(1)?.title).toBe("The Beginning");
    expect(seeded?.get(2)?.title).toBe("Next Step");
  });

  test("shouldSkipExternalEpisodeMetadataEnrichment gates at 80% titled episodes", () => {
    const metadata = new Map<number, AnimeEpisodeMetadata>();
    for (let number = 1; number <= 10; number += 1) {
      metadata.set(number, {
        number,
        title: number <= 8 ? `Episode ${number} title` : undefined,
        source: "miruro",
      });
    }

    expect(episodeMetadataTitleCoverage(metadata, 10)).toBe(0.8);
    expect(shouldSkipExternalEpisodeMetadataEnrichment(metadata, 10)).toBe(true);
    expect(shouldSkipExternalEpisodeMetadataEnrichment(metadata, 11)).toBe(false);
  });

  test("pipeEpisodeMetadataTitleCoverage measures pipe entry title density", () => {
    expect(
      pipeEpisodeMetadataTitleCoverage([
        { number: 1, title: "Pilot" },
        { number: 2, title: "Departure" },
        { number: 3 },
      ]),
    ).toBeCloseTo(2 / 3);
  });
});

/** A list cut short must not be remembered as the whole one: the cache keeps it for a month. */
describe("episode titles from MyAnimeList", () => {
  function clientWith(answer: (page: number) => Response) {
    let calls = 0;
    const client = createJikanEpisodeClient({
      fetch: async (url) => {
        calls += 1;
        return answer(Number(new URL(url).searchParams.get("page")));
      },
      sleep: async () => undefined,
    });
    return { client, calls: () => calls };
  }

  function page(episodes: readonly number[], hasNext: boolean): Response {
    return Response.json({
      data: episodes.map((n) => ({ mal_id: n, title: `Title ${n}`, filler: n === 2 })),
      pagination: { has_next_page: hasNext },
    });
  }

  test("a missing page is asked for again next time", async () => {
    let limited = true;
    const { client } = clientWith((number) => {
      if (number === 1) return page([1, 2], true);
      return limited ? new Response("slow down", { status: 429 }) : page([3, 4], false);
    });
    const first = await fetchAnimeEpisodeMetadataByNumber(
      { malId: "5678" },
      undefined,
      "full",
      client,
    );
    expect(first.get(1)?.title).toBe("Title 1");
    expect(first.get(3)).toBeUndefined();

    limited = false;
    const second = await fetchAnimeEpisodeMetadataByNumber(
      { malId: "5678" },
      undefined,
      "full",
      client,
    );
    expect(second.get(1)?.title).toBe("Title 1");
    expect(second.get(4)?.title).toBe("Title 4");
  });

  test("a whole list is kept", async () => {
    const { client, calls } = clientWith(() => page([1, 2], false));
    const ids = { malId: "9999" };
    await fetchAnimeEpisodeMetadataByNumber(ids, undefined, "full", client);
    const again = await fetchAnimeEpisodeMetadataByNumber(ids, undefined, "full", client);
    expect(again.get(2)?.title).toBe("Title 2");
    expect(calls()).toBe(1);
  });

  test("its filler flags never reach a source's list unmatched", async () => {
    const { client } = clientWith(() => page([1, 2], false));
    const metadata = await fetchAnimeEpisodeMetadataByNumber(
      { malId: "9999" },
      undefined,
      "full",
      client,
    );
    expect(animeEpisodeMark(metadata.get(2))).toBeUndefined();
  });
});
