import { describe, expect, test } from "bun:test";

import type { KnownTitle } from "@/app/serve/phone-library";
import { PhoneShelf } from "@/app/serve/phone-shelf";
import type { PhoneEpisode, PhoneEpisodeRef } from "@/app/serve/phone-types";

function createShelfHarness() {
  const watchlist: { titleId: string; title: string; mediaKind: string; contentType: string }[] =
    [];
  const favorites: { titleId: string; title: string; mediaKind: string; contentType: string }[] =
    [];
  const queue: { id: string; titleId: string; title: string; season?: number; episode?: number }[] =
    [];
  const watched = new Set<string>();
  const listedEvents: string[] = [];
  const favoritedEvents: string[] = [];
  let seq = 0;

  const series: KnownTitle = {
    lane: "screen",
    title: { id: "tmdb:100", type: "series", name: "Demo Show" },
  };
  const episodesBySeason = new Map<number, PhoneEpisode[]>([
    [
      1,
      [
        { season: 1, episode: 1, name: "One" },
        { season: 1, episode: 2, name: "Two" },
        { season: 1, episode: 3, name: "Three" },
      ],
    ],
  ]);

  const rowKey = (ref: PhoneEpisodeRef | undefined) => `${ref?.season ?? 1}:${ref?.episode ?? 1}`;

  const shelf = new PhoneShelf(
    {
      listService: {
        getWatchlist: () => watchlist as never,
        getFavorites: () => favorites as never,
        addToWatchlist: (item: {
          titleId: string;
          title: string;
          mediaKind: string;
          contentType: string;
        }) => {
          watchlist.push(item);
          return item as never;
        },
        removeFromWatchlist: (id: string) => {
          const idx = watchlist.findIndex((i) => i.titleId === id);
          if (idx >= 0) watchlist.splice(idx, 1);
        },
        addToFavorites: (item: {
          titleId: string;
          title: string;
          mediaKind: string;
          contentType: string;
        }) => {
          favorites.push(item);
          return item as never;
        },
        removeFromFavorites: (id: string) => {
          const idx = favorites.findIndex((i) => i.titleId === id);
          if (idx >= 0) favorites.splice(idx, 1);
        },
      } as never,
      historyRepository: {
        listByTitleIdentity: () =>
          [...watched].map((k) => {
            const [s, e] = k.split(":").map(Number);
            return {
              titleId: "tmdb:100",
              mediaKind: "series",
              season: s,
              episode: e,
              completed: true,
              positionSeconds: 0,
              durationSeconds: 0,
            };
          }) as never,
        markWatched: (_title: unknown, row: PhoneEpisodeRef | undefined) => {
          watched.add(rowKey(row));
        },
        markUnwatched: (_title: unknown, row: PhoneEpisodeRef | undefined) => {
          watched.delete(rowKey(row));
        },
        deleteTitle: () => watched.clear(),
        clear: () => watched.clear(),
      } as never,
      queueService: {
        enqueueMediaItem: (item: {
          titleId: string;
          title: string;
          season?: number;
          episode?: number;
        }) => {
          const entry = {
            id: `q${++seq}`,
            titleId: item.titleId,
            title: item.title,
            season: item.season,
            episode: item.episode,
          };
          queue.push(entry);
          return entry as never;
        },
        getUnplayed: () => queue as never,
        remove: (id: string) => {
          const idx = queue.findIndex((q) => q.id === id);
          if (idx >= 0) queue.splice(idx, 1);
        },
        arrange: (order: readonly string[]) => {
          const byId = new Map(queue.map((q) => [q.id, q]));
          const next = order.map((id: string) => byId.get(id)!);
          queue.splice(0, queue.length, ...next);
          return true;
        },
        clear: () => {
          queue.length = 0;
        },
      } as never,
    },
    {
      savedCards: async () => [],
      favoriteCards: async () => [],
      watchedCards: () => [],
      queueItems: () =>
        queue.map((q) => ({
          id: q.id,
          card: { key: `screen:series:${q.titleId}`, title: q.title, kind: "series" },
        })),
      playable: async ({ title }, ref) => ({ title, episode: { ...ref } }),
      episodes: async (_key, season) =>
        (episodesBySeason.get(season) ?? []).map((ep) =>
          watched.has(`${ep.season}:${ep.episode}`) ? { ...ep, finished: true } : ep,
        ),
    },
    (item, present) => listedEvents.push(`${item.titleId}:${present}`),
    (item, present) => favoritedEvents.push(`${item.titleId}:${present}`),
  );

  return { shelf, series, favorites, watchlist, queue, watched, listedEvents, favoritedEvents };
}

describe("phone shelf library features", () => {
  test("favorites toggles independently from watchlist and notifies favorite callback only", () => {
    const { shelf, series, favorites, watchlist, listedEvents, favoritedEvents } =
      createShelfHarness();
    shelf.favorite(series, true);
    expect(favorites.map((i) => i.titleId)).toEqual(["tmdb:100"]);
    expect(watchlist).toEqual([]);
    expect(listedEvents).toEqual([]);
    expect(favoritedEvents).toEqual(["tmdb:100:true"]);
    shelf.favorite(series, false);
    expect(favorites).toEqual([]);
    expect(favoritedEvents).toEqual(["tmdb:100:true", "tmdb:100:false"]);
  });

  test("Up Next queue supports add, reorder, remove, and clear", () => {
    const { shelf, series } = createShelfHarness();
    const first = shelf.enqueue(series, { season: 1, episode: 1 });
    expect(first.map((q) => q.id)).toEqual(["q1"]);
    const second = shelf.enqueue(series, { season: 1, episode: 2 });
    expect(second.map((q) => q.id)).toEqual(["q1", "q2"]);

    expect(shelf.reorderQueue(["q2"])).toBeNull();
    expect(shelf.reorderQueue(["q2", "missing"])).toBeNull();
    expect(shelf.reorderQueue(["q2", "q1"])?.map((q) => q.id)).toEqual(["q2", "q1"]);

    expect(shelf.removeQueue("q2").map((q) => q.id)).toEqual(["q1"]);
    expect(shelf.clearQueue()).toEqual([]);
  });

  test("mark season and mark up-to-episode watched support exact undo", async () => {
    const { shelf, series, watched } = createShelfHarness();
    const signal = new AbortController().signal;
    watched.add("1:1");

    const upTo = await shelf.markBulk(
      series,
      "screen:series:tmdb:100",
      { scope: "up-to", season: 1, episode: 2 },
      signal,
    );
    expect(upTo?.count).toBe(2);
    expect([...watched].sort()).toEqual(["1:1", "1:2"]);
    expect(await shelf.undoBulk(upTo!.undoId, signal)).toBe(true);
    // Previously watched episode 1 stays watched; episode 2 is restored to unwatched.
    expect([...watched].sort()).toEqual(["1:1"]);
    expect(await shelf.undoBulk(upTo!.undoId, signal)).toBe(false);

    const whole = await shelf.markBulk(
      series,
      "screen:series:tmdb:100",
      { scope: "season", season: 1 },
      signal,
    );
    expect(whole?.count).toBe(3);
    expect([...watched].sort()).toEqual(["1:1", "1:2", "1:3"]);
    expect(await shelf.undoBulk(whole!.undoId, signal)).toBe(true);
    expect([...watched].sort()).toEqual(["1:1"]);
  });
});
