import { afterEach, expect, test } from "bun:test";

import { PhoneLibrary, type PhoneCatalog } from "@/app/serve/phone-library";
import type { Container } from "@/container";
import { QueueService } from "@/domain/queue/QueueService";
import { ContinueWatchingService } from "@/services/continuation/ContinueWatchingService";
import { HistoryRepository, QueueRepository } from "@kunai/storage";

import { createTempStoreRegistry } from "../../../helpers/temp-store";
import { createContainerFixture } from "../../../support/container-fixture";

const stores = createTempStoreRegistry();
afterEach(() => stores.cleanup());

const quiet = new AbortController().signal;

function library(catalog: Partial<PhoneCatalog> = {}) {
  const db = stores.db(stores.dir("phone-library"));
  const history = new HistoryRepository(db);
  const queue = new QueueService(new QueueRepository(db), "test");
  const { container } = createContainerFixture({
    historyRepository: history,
    continueWatchingService: new ContinueWatchingService(history),
    queueService: queue,
    config: {
      defaultMode: "series",
      provider: "demo",
      animeProvider: "demo-anime",
    } as Container["config"],
  });
  const watch = (id: string, title: string, at: number, completed = false) =>
    history.upsertProgress({
      title: { id, kind: "series", title },
      episode: { season: 2, episode: 3 },
      positionSeconds: at,
      durationSeconds: 3_000,
      completed,
      providerId: "demo",
      updatedAt: "2026-12-01T10:00:00.000Z",
      lastWatchedAt: "2026-12-01T10:00:00.000Z",
    });
  const phone = new PhoneLibrary(container, {
    search: async () => ({ results: [], providerSearchFailures: [] }) as never,
    trending: async () => null as never,
    page: async () => null as never,
    seasons: async () => [1, 2],
    episodes: async () => null as never,
    ...catalog,
  });
  return { phone, queue, watch, history };
}

test("home starts with what you were watching, then Up Next", async () => {
  const { phone, queue, watch } = library();
  watch("tmdb:1", "Half Watched", 1_800);
  queue.enqueue({ title: "Waiting", titleId: "tmdb:2", mediaKind: "movie", source: "manual" });
  const { rows } = await phone.home(quiet);
  expect(rows.map(({ label }) => label)).toEqual(["Continue watching", "Up Next"]);
  expect(rows[0]?.cards[0]).toMatchObject({
    title: "Half Watched",
    kind: "series",
    detail: "S2 E3, 20 min left",
    progress: 0.6,
    episode: { season: 2, episode: 3 },
  });
  expect(rows[1]?.cards[0]).toMatchObject({ title: "Waiting", kind: "film" });
});

test("a new home has a row of films and series and one of anime", async () => {
  const popular = (id: string, title: string) => ({
    results: [{ id, title, type: "series", year: "2026", overview: "", posterPath: null }],
  });
  const { rows } = await library({
    trending: async (mode) =>
      (mode === "anime" ? popular("9", "Drawn") : popular("8", "Filmed")) as never,
  }).phone.home(quiet);
  expect(rows.map(({ label, cards }) => [label, cards[0]?.title])).toEqual([
    ["Popular films and series this week", "Filmed"],
    ["Popular anime this week", "Drawn"],
  ]);
});

test("one catalog that does not answer leaves the other row", async () => {
  const { rows } = await library({
    trending: async (mode) => {
      if (mode !== "anime") throw new Error("offline");
      return {
        results: [
          { id: "9", title: "Drawn", type: "series", year: "2026", overview: "", posterPath: null },
        ],
      } as never;
    },
  }).phone.home(quiet);
  expect(rows.map(({ label }) => label)).toEqual(["Popular anime this week"]);
});

test("a film goes on from the second you left", async () => {
  const { phone, history } = library({ seasons: async () => null as never });
  history.upsertProgress({
    title: { id: "tmdb:7", kind: "movie", title: "Half Seen" },
    positionSeconds: 1_500,
    durationSeconds: 5_700,
    completed: false,
    providerId: "demo",
  });
  const key = (await phone.home(quiet)).rows[0]?.cards[0]?.key ?? "";
  expect((await phone.title(key, quiet))?.next.resumeSeconds).toBe(1_500);
});

test("a title page opens on the episode and the second you left", async () => {
  const askedFor: string[] = [];
  const { phone, watch } = library({
    seasons: async (id) => {
      askedFor.push(id);
      return [1, 2];
    },
  });
  watch("tmdb:1", "Half Watched", 1_800);
  const key = (await phone.home(quiet)).rows[0]?.cards[0]?.key ?? "";
  const title = await phone.title(key, quiet);
  expect(title?.next).toEqual({ season: 2, episode: 3, resumeSeconds: 1_800 });
  expect(title?.seasons).toEqual([1, 2]);
  expect(askedFor).toEqual(["1"]);
});

test("episodes show what is finished and how far the rest got", async () => {
  const { phone, watch } = library({
    episodes: async () =>
      [2, 3].map((number) => ({ number, name: "", overview: "", stillPath: null })) as never,
  });
  watch("tmdb:1", "Half Watched", 1_800);
  const key = (await phone.home(quiet)).rows[0]?.cards[0]?.key ?? "";
  const episodes = await phone.episodes(key, 2, quiet);
  expect(episodes?.map(({ name, progress }) => [name, progress])).toEqual([
    ["Episode 2", undefined],
    ["Episode 3", 0.6],
  ]);
});

test("a title the page made up is unknown", async () => {
  const { phone } = library();
  expect(phone.known("screen:movie:1")).toBeUndefined();
  expect(await phone.title("screen:movie:1", quiet)).toBeNull();
  expect(await phone.episodes("screen:series:1", 1, quiet)).toBeNull();
});

test("a search that found nothing says whether the source answered", async () => {
  const answer = (failures: number) =>
    library({
      search: async () =>
        ({ results: [], providerSearchFailures: Array.from({ length: failures }) }) as never,
    }).phone.search("dune", "screen", quiet);
  expect((await answer(0)).failed).toBe(false);
  expect((await answer(1)).failed).toBe(true);
});
