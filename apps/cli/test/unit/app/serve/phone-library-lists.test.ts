import { afterEach, expect, test } from "bun:test";

import { library, quiet, stores } from "../../../support/phone-library-fixture";

afterEach(() => stores.cleanup());

test("episodes that did not load say so instead of looking like an empty season", async () => {
  const { phone } = library({ episodes: async () => null });
  const card = phone.register(
    {
      id: "1396",
      type: "series",
      title: "Breaking Bad",
      year: "2008",
      overview: "",
      posterPath: null,
    },
    "screen",
  );
  await expect(phone.episodes(card.key, 1, quiet)).rejects.toThrow(/Episodes did not load/);
});

test("a long list asks for few posters and reuses the ones from history", async () => {
  let asked = 0;
  const { phone, history, lists } = library({
    page: async () => {
      asked += 1;
      throw new Error("no page");
    },
  });
  const poster = "https://image.tmdb.org/t/p/w342/seen.jpg";
  const watched = (kind: "movie" | "anime", id: string) =>
    history.upsertProgress({
      title: { id: kind === "movie" ? `tmdb:${id}` : id, kind, title: "Seen" },
      posterUrl: poster,
      positionSeconds: 100,
      durationSeconds: 3_000,
      completed: false,
      updatedAt: "2026-12-01T10:00:00.000Z",
    });
  watched("movie", "129");
  watched("anime", "77");
  const add = (id: number) =>
    lists.addToWatchlist({
      titleId: String(id),
      mediaKind: "movie",
      contentType: "movie",
      title: `Film ${id}`,
      externalIds: { tmdbId: String(id) },
    });
  for (let id = 1; id <= 130; id += 1) add(id);
  const cards = await phone.savedCards(quiet);
  const posterOf = (id: number) => cards.find(({ title }) => title === `Film ${id}`)?.poster;
  expect(cards).toHaveLength(130);
  expect(asked).toBeLessThanOrEqual(12);
  expect(posterOf(129)).toBe(poster);
  // An anime with the same number is another title.
  expect(posterOf(77)).toBeUndefined();
});

test("big library (500 saved, 200 history) avoids N+1 history queries and bounds slow poster lookups", async () => {
  const { phone, history, lists } = library({
    page: async (_id, _type, signal) =>
      await new Promise((_resolve, reject) => {
        // Simulates a slow catalog fetch that ignores abort briefly or takes seconds.
        const t = setTimeout(() => reject(new Error("slow")), 3_000);
        signal?.addEventListener("abort", () => {
          clearTimeout(t);
          setTimeout(() => reject(new DOMException("Aborted", "AbortError")), 800);
        });
      }),
  });
  const poster = "https://image.tmdb.org/t/p/w342/fast.jpg";
  for (let i = 0; i < 200; i += 1) {
    history.upsertProgress({
      title: { id: `tmdb:${20000 + i}`, kind: "movie", title: `Watched ${i}` },
      posterUrl: poster,
      positionSeconds: 100,
      durationSeconds: 3_000,
      completed: false,
      updatedAt: new Date(Date.UTC(2026, 11, 1, 0, i)).toISOString(),
    });
  }
  for (let i = 0; i < 500; i += 1) {
    lists.addToWatchlist({
      titleId: String(10000 + i),
      mediaKind: "movie",
      contentType: "movie",
      title: `Saved ${i}`,
      externalIds: { tmdbId: String(10000 + i) },
    });
  }
  let perItemLookups = 0;
  const origGetLatest = history.getLatestForTitle.bind(history);
  history.getLatestForTitle = (titleId: string) => {
    perItemLookups += 1;
    return origGetLatest(titleId);
  };
  const local = phone.localSaved();
  expect(local).toHaveLength(500);
  expect(perItemLookups).toBe(0);

  const started = performance.now();
  const resolved = await phone.savedCards(quiet);
  const elapsed = performance.now() - started;
  expect(resolved).toHaveLength(500);
  expect(elapsed).toBeLessThan(900);
});
