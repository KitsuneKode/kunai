import { describe, expect, test } from "bun:test";

import type { MarkedEpisodeRow } from "@/domain/media/episode-marks";
import type { EpisodePickerOption } from "@/domain/types";
import { parseArmShowEntries } from "@/services/catalog/arm-client";
import { createEpisodeMarksCache } from "@/services/catalog/episode-marks-cache";
import {
  describeMissingMarks,
  EpisodeMarksService,
  listedFromSource,
  type EpisodeMarksServiceDeps,
} from "@/services/catalog/EpisodeMarksService";
import type { RecommendationCacheRepository } from "@kunai/storage";

const DAY = 24 * 60 * 60 * 1000;
const SOURCE = { kind: "source", providerId: "one" } as const;
const naruto = { id: "20", externalIds: { malId: "20", anilistId: "20" } };

function rows(count: number, filler: readonly number[], from = 0): MarkedEpisodeRow[] {
  return Array.from({ length: count }, (_, index) => ({
    number: index + 1,
    airDate: new Date((from + index * 7) * DAY).toISOString().slice(0, 10),
    filler: filler.includes(index + 1),
    recap: false,
  }));
}

function options(count: number, change: Partial<EpisodePickerOption> = {}): EpisodePickerOption[] {
  return Array.from({ length: count }, (_, index) => ({
    index: index + 1,
    label: `Episode ${index + 1}`,
    ...change,
  }));
}

function memoryTable(): Pick<RecommendationCacheRepository, "get" | "set"> {
  const table = new Map<string, NonNullable<ReturnType<RecommendationCacheRepository["get"]>>>();
  return {
    get: (key) => table.get(key),
    set: (cacheKey, payloadJson, expiresAt) => {
      const at = new Date(0).toISOString();
      const row = { cacheKey, payloadJson, expiresAt };
      table.set(cacheKey, { ...row, createdAt: at, lastAccessedAt: at, hitCount: 0 });
    },
  };
}

function harness(deps: Partial<EpisodeMarksServiceDeps> = {}, table = memoryTable()) {
  let clock = 20_000 * DAY;
  const asked: number[] = [];
  const service = () =>
    new EpisodeMarksService({
      cache: createEpisodeMarksCache(table),
      findMalId: async () => null,
      findShowEntries: async () => [],
      loadSeasons: async () => null,
      loadEpisodes: async () => null,
      now: () => clock,
      ...deps,
      loadList: async (malId) => {
        asked.push(malId);
        return deps.loadList?.(malId) ?? { episodes: rows(12, [3, 4]), complete: true };
      },
    });
  return {
    service: service(),
    /** What the next run of the app sees: the same disk, nothing in memory. */
    restart: service,
    asked,
    pass: (ms: number) => {
      clock += ms;
    },
  };
}

const marked = (answer: Awaited<ReturnType<EpisodeMarksService["loadForList"]>>) =>
  answer.kind === "known"
    ? answer.marks.episodes.filter((row) => row.mark).map((row) => row.episode)
    : answer.kind;

describe("marks for a source's list", () => {
  test("are found once, and known after a restart without asking anybody", async () => {
    const { service, restart, asked } = harness();
    expect(service.peek(naruto, SOURCE)).toBeNull();
    expect(
      marked(await service.loadForList(naruto, SOURCE, listedFromSource(options(12)))),
    ).toEqual([3, 4]);
    const again = restart();
    expect(again.peek(naruto, SOURCE)?.episodes[2]).toMatchObject({ episode: 3, mark: "filler" });
    await again.loadForList(naruto, SOURCE, listedFromSource(options(12)));
    expect(asked).toEqual([20]);
  });

  test("a list with a page missing marks nothing and is asked for again", async () => {
    let complete = false;
    const { service, asked } = harness({
      loadList: async () => ({ episodes: rows(12, [3]), complete }),
    });
    const load = () => service.loadForList(naruto, SOURCE, listedFromSource(options(12)));
    expect(await load()).toEqual({ kind: "unavailable" });
    expect(service.peek(naruto, SOURCE)).toBeNull();
    complete = true;
    expect(marked(await load())).toEqual([3]);
    expect(asked).toHaveLength(2);
  });

  test("an old list still answers while MyAnimeList can't be read", async () => {
    let up = true;
    const { service, pass, asked } = harness({
      loadList: async () => {
        if (!up) throw new Error("no connection");
        return { episodes: rows(12, [3]), complete: true };
      },
    });
    const load = () => service.loadForList(naruto, SOURCE, listedFromSource(options(12)));
    await load();
    up = false;
    pass(60 * DAY);
    expect(marked(await load())).toEqual([3]);
    expect(asked).toHaveLength(2);
  });

  test("a title known only by its AniList id is looked up", async () => {
    const { service, asked } = harness({ findMalId: async (id) => (id === "154" ? "77" : null) });
    const title = { id: "154", externalIds: { anilistId: "154" } };
    expect(marked(await service.loadForList(title, SOURCE, listedFromSource(options(12))))).toEqual(
      [3, 4],
    );
    expect(asked).toEqual([77]);
    // The next season is another AniList title: nothing of this one belongs to it.
    const other = { id: "155", externalIds: { anilistId: "155" } };
    expect(await service.loadForList(other, SOURCE, listedFromSource(options(12)))).toEqual({
      kind: "unmatched",
    });
    expect(service.peek(other, SOURCE)).toBeNull();
  });

  test("another source that counts the same knows them too; one that doesn't, does not", async () => {
    const { service } = harness();
    await service.loadForList(naruto, SOURCE, listedFromSource(options(12)));
    expect(service.peek(naruto, { kind: "source", providerId: "two" })).not.toBeNull();

    const shifted = harness();
    const listed = options(13).map((entry) =>
      entry.index > 6 ? { ...entry, number: entry.index === 7 ? 6.5 : entry.index - 1 } : entry,
    );
    await shifted.service.loadForList(naruto, SOURCE, listedFromSource(listed));
    expect(shifted.service.peek(naruto, SOURCE)).not.toBeNull();
    expect(shifted.service.peek(naruto, { kind: "source", providerId: "two" })).toBeNull();
  });

  test("a source's own marks stand in when MyAnimeList has no answer", async () => {
    const { service } = harness({ loadList: async () => ({ episodes: [], complete: false }) });
    const listed = options(12).map((entry): EpisodePickerOption =>
      entry.index === 5 ? { ...entry, mark: "filler" } : entry,
    );
    expect(marked(await service.loadForList(naruto, SOURCE, listedFromSource(listed)))).toEqual([
      5,
    ]);
  });
});

describe("marks for TMDB seasons", () => {
  const show = { id: "46260", isAnime: true };
  const loadEpisodes = async (_id: string, season: number) =>
    rows(6, [], season === 1 ? 0 : 42).map(({ number, airDate }) => ({ number, airDate }));

  test("are spread over the seasons", async () => {
    const { service } = harness({
      findShowEntries: async () => [{ malId: "20", season: null }],
      loadSeasons: async () => [1, 2],
      loadEpisodes,
      loadList: async () => ({ episodes: rows(12, [3, 8]), complete: true }),
    });
    await service.loadForSeasons(show);
    const marks = service.peek(show, { kind: "seasons" });
    expect(marks?.whole).toBe(true);
    expect(marks?.episodes.filter((row) => row.mark)).toMatchObject([
      { season: 1, episode: 3 },
      { season: 2, episode: 2 },
    ]);
  });

  test("a season that did not load marks nothing", async () => {
    const { service } = harness({
      findShowEntries: async () => [{ malId: "20", season: null }],
      loadSeasons: async () => [1, 2],
      loadEpisodes: async (id, season) => (season === 2 ? null : loadEpisodes(id, season)),
    });
    expect(await service.loadForSeasons(show)).toEqual({ kind: "unavailable" });
  });

  test("a show that is not an anime is never looked up", async () => {
    let lookups = 0;
    const { service } = harness({
      findShowEntries: async () => {
        lookups += 1;
        return [];
      },
    });
    expect(await service.loadForSeasons({ id: "1396" })).toEqual({ kind: "not-anime" });
    expect(lookups).toBe(0);
  });
});

test("ARM's rows for a show leave out its films and specials", () => {
  expect(
    parseArmShowEntries([
      { media: "TV", myanimelist: 269, themoviedb: 30984, "themoviedb-season": 1 },
      { media: "MOVIE", myanimelist: 1686, themoviedb: 30984, "themoviedb-season": 0 },
      { media: "TV", myanimelist: 20, themoviedb: 46260, "themoviedb-season": null },
      { media: "TV", themoviedb: 5 },
    ]),
  ).toEqual([
    { malId: "269", season: 1 },
    { malId: "20", season: null },
  ]);
});

test("a missing answer is only worth a line when skipping is on", () => {
  const off = { filler: false, recap: false };
  const on = { filler: true, recap: false };
  expect(describeMissingMarks({ kind: "unmatched" }, off)).toBeNull();
  expect(describeMissingMarks({ kind: "not-anime" }, on)).toBeNull();
  expect(describeMissingMarks({ kind: "unmatched" }, on)).not.toBeNull();
  expect(describeMissingMarks({ kind: "unavailable" }, on)).not.toBeNull();
});
