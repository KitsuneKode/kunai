import { afterEach, describe, expect, test } from "bun:test";

import { PhoneLibrary, type PhoneCatalog } from "@/app/serve/phone-library";
import { PhoneShelf } from "@/app/serve/phone-shelf";
import type { Container } from "@/container";
import { ListService } from "@/domain/lists/ListService";
import { QueueService } from "@/domain/queue/QueueService";
import { createEpisodeMarksCache } from "@/services/catalog/episode-marks-cache";
import { EpisodeMarksService } from "@/services/catalog/EpisodeMarksService";
import { ContinueWatchingService } from "@/services/continuation/ContinueWatchingService";
import type { SearchRoutingResult } from "@/services/search/SearchRoutingService";
import { HistoryRepository, ListRepository, QueueRepository } from "@kunai/storage";

import { createTempStoreRegistry } from "../../../helpers/temp-store";
import { createContainerFixture } from "../../../support/container-fixture";

const stores = createTempStoreRegistry();
afterEach(() => stores.cleanup());

const TODAY = Date.parse("2026-12-26T00:00:00Z");
const quiet = new AbortController().signal;

function library(
  catalog: Partial<PhoneCatalog> = {},
  similar: readonly object[] = [],
  filler: { episodeMarks?: EpisodeMarksService; skipFillerEpisodes?: boolean } = {},
) {
  const db = stores.db(stores.dir("phone-library"));
  const history = new HistoryRepository(db);
  const queue = new QueueService(new QueueRepository(db), "test");
  const { container } = createContainerFixture({
    historyRepository: history,
    continueWatchingService: new ContinueWatchingService(history),
    queueService: queue,
    episodeMarks: filler.episodeMarks ?? ({ peek: () => null } as never),
    listService: new ListService(new ListRepository(db)),
    recommendationService: {
      getForTitle: async () => ({ label: "", reason: "similar", items: similar }),
    } as never,
    config: {
      defaultMode: "series",
      provider: "demo",
      animeProvider: "demo-anime",
      skipFillerEpisodes: filler.skipFillerEpisodes ?? false,
      skipRecapEpisodes: false,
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
  const answers: PhoneCatalog = {
    search: async () => ({ results: [], providerSearchFailures: [] }) as never,
    trending: async () => null as never,
    page: async () => null as never,
    seasons: async () => [1, 2],
    episodes: async () => null as never,
    ...catalog,
  };
  const phone = new PhoneLibrary(container, answers, () => TODAY);
  const listed: unknown[] = [];
  const shelf = new PhoneShelf(container, phone, ({ titleId }, present) => {
    listed.push([titleId, present]);
  });
  return { phone, queue, watch, history, shelf, listed };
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
  const { rows, failed } = await library({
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
  expect(failed).toBe(true);
});

const film = (id: string, title: string, airDate: string) => ({
  id,
  title,
  type: "movie",
  year: "2026",
  overview: "",
  posterPath: null,
  release: { airDate },
});

test("films still in cinemas come after what can be watched, and say so", async () => {
  const { phone } = library({
    trending: async (mode) =>
      ({
        results:
          mode === "anime"
            ? []
            : [
                film("1", "Just Out", "2026-12-18"),
                film("2", "Not Yet", "2027-01-15"),
                film("3", "Been Out", "2026-06-01"),
              ],
      }) as never,
  });
  const cards = (await phone.home(quiet)).rows[0]?.cards ?? [];
  expect(cards.map(({ title, tooNew }) => [title, tooNew])).toEqual([
    ["Been Out", undefined],
    ["Just Out", true],
    ["Not Yet", true],
  ]);
  const notes = await Promise.all(cards.map(({ key }) => phone.title(key, quiet)));
  expect(notes.map((title) => title?.note)).toEqual([
    undefined,
    "Came out on Dec 18, 2026. Sources often do not have a film this new.",
    "Comes out on Jan 15, 2027, so sources do not have it yet.",
  ]);
});

test("only a list saved before today says how old it is", async () => {
  const saved = async (hours: number) => {
    const staleSince = TODAY - hours * 60 * 60_000;
    const results = [film("3", "Been Out", "2026-06-01")];
    const { phone } = library({ trending: async () => ({ results, staleSince }) as never });
    return (await phone.home(quiet)).rows[0]?.label;
  };
  expect(await saved(1)).toBe("Popular films and series this week");
  expect(await saved(72)).toBe("Popular films and series this week, saved 3d ago");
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

/** The first title a search finds, the way the page gets to one. */
async function first(phone: PhoneLibrary) {
  const [card] = (await phone.search("any", "screen", quiet)).cards;
  const known = card && phone.known(card.key);
  if (!card || !known) throw new Error("nothing was found");
  return { key: card.key, known };
}
const finds = (...results: readonly object[]) => ({ search: async () => ({ results }) as never });

test("a saved title is on My list with its poster until it is taken off", async () => {
  const { phone, shelf, listed } = library({
    ...finds(film("5", "Keeper", "2020-01-01")),
    page: async () => ({ artwork: { poster: "https://image.tmdb.org/t/p/w500/k.jpg" } }) as never,
  });
  const { key, known } = await first(phone);
  shelf.save(known, true);
  expect((await phone.title(key, quiet))?.saved).toBe(true);
  const { saved } = await shelf.all(quiet);
  expect(saved).toMatchObject([
    { title: "Keeper", kind: "film", poster: "https://image.tmdb.org/t/p/w342/k.jpg" },
  ]);
  expect((await phone.home(quiet)).rows.map(({ label }) => label)).toEqual(["My list"]);
  shelf.save(known, false);
  expect((await shelf.all(quiet)).saved).toEqual([]);
  expect(listed).toEqual([
    ["5", true],
    ["5", false],
  ]);
});

test("an episode can be ticked off and back without playing it", async () => {
  const { phone, shelf, watch } = library({
    episodes: async () => [{ number: 3 }, { number: 4 }] as never,
  });
  watch("tmdb:1", "Half Watched", 1_800);
  const key = (await phone.home(quiet)).rows[0]?.cards[0]?.key ?? "";
  const known = phone.known(key);
  if (!known) throw new Error("not listed");
  const finished = async () =>
    (await phone.episodes(key, 2, quiet))?.map((episode) => episode.finished ?? false);
  await shelf.tick(known, { season: 2, episode: 4 }, true, quiet);
  expect(await finished()).toEqual([false, true]);
  await shelf.tick(known, { season: 2, episode: 4 }, false, quiet);
  expect(await finished()).toEqual([false, false]);
});

test("a title saved in the terminal and again on the phone is on the list once", async () => {
  const { phone, shelf } = library(
    finds({ ...film("5", "Keeper", "2020-01-01"), externalIds: { tmdbId: "5" } }),
  );
  const { key, known } = await first(phone);
  const fromHistory = { ...known, title: { ...known.title, id: "tmdb:5" } };
  shelf.save(fromHistory, true);
  expect((await phone.title(key, quiet))?.saved).toBe(true);
  shelf.save(known, true);
  expect((await shelf.all(quiet)).saved).toHaveLength(1);
  shelf.save(known, false);
  expect((await shelf.all(quiet)).saved).toEqual([]);
});

test("an episode played from a search is ticked where the history has it", async () => {
  const { phone, shelf, watch, history } = library({
    ...finds({
      ...film("1", "Half Watched", "2020-01-01"),
      type: "series",
      externalIds: { tmdbId: "1" },
    }),
    episodes: async () => [{ number: 3 }, { number: 4 }] as never,
  });
  watch("tmdb:1", "Half Watched", 1_800);
  const { known } = await first(phone);
  await shelf.tick(known, { season: 2, episode: 3 }, true, quiet);
  await shelf.tick(known, { season: 2, episode: 4 }, true, quiet);
  const rows = history.listByTitleIdentity({ id: "tmdb:1", kind: "series", title: "Half Watched" });
  expect(
    rows.map(({ titleId, episode, completed }) => [titleId, episode, completed]).toSorted(),
  ).toEqual([
    ["tmdb:1", 3, true],
    ["tmdb:1", 4, true],
  ]);
  await shelf.tick(known, { season: 2, episode: 3 }, false, quiet);
  expect(
    history
      .listByTitleIdentity({ id: "tmdb:1", kind: "series", title: "Half Watched" })
      .filter(({ completed }) => completed)
      .map(({ episode }) => episode),
  ).toEqual([4]);
});

test("a forgotten title leaves the history and Continue watching", async () => {
  const { phone, shelf, watch } = library();
  watch("tmdb:1", "Half Watched", 1_800);
  watch("tmdb:2", "Seen", 3_000, true);
  const { watched } = await shelf.all(quiet);
  expect(watched.map(({ title, detail }) => [title, detail]).toSorted()).toEqual([
    ["Half Watched", "S2 E3, 20 min left"],
    ["Seen", "S2 E3, Watched"],
  ]);
  const known = phone.known(watched.find(({ title }) => title === "Half Watched")?.key ?? "");
  if (!known) throw new Error("not listed");
  shelf.forget(known);
  expect((await shelf.all(quiet)).watched.map(({ title }) => title)).toEqual(["Seen"]);
});

test("filtered search passes structured intent, honors explicit sort and reports caveats", async () => {
  const asked: unknown[] = [];
  const { phone } = library({
    search: async (intent, context) => {
      asked.push({ intent, page: context.page });
      return {
        results: [film("1", "Not Yet", "2027-01-15"), film("2", "Been Out", "2020-06-01")],
        evidence: { upstream: ["genres", "type"], local: [], unsupported: ["maxMinutes"] },
        nextPage: 2,
      } as never;
    },
  });
  const popular = await phone.search("", "screen", quiet, {
    f: "type:movie genre:horror,-comedy length:90",
    page: 1,
  });
  expect(popular.cards.map(({ title }) => title)).toEqual(["Been Out", "Not Yet"]);
  expect(popular.nextPage).toBe(2);
  expect(popular.note).toBe("Length only filters films.");
  expect(popular.chips?.find((chip) => chip.key === "maxMinutes")?.caveat).toBe("ignored");
  expect(asked[0]).toMatchObject({
    page: 1,
    intent: {
      query: "",
      filters: { type: "movie", genres: ["horror"], withoutGenres: ["comedy"], maxMinutes: 90 },
    },
  });

  // Explicit sort:rating must not reorder results with tonightFirst.
  const rated = await phone.search("", "screen", quiet, { f: "type:movie sort:rating", page: 2 });
  expect(rated.cards.map(({ title }) => title)).toEqual(["Not Yet", "Been Out"]);
  expect(asked[1]).toMatchObject({ page: 2 });
});

test("watched filter narrows results locally from history across pages and forwards warnings", async () => {
  const seenPages: number[] = [];
  const { phone, watch } = library({
    search: async (_intent, context) => {
      seenPages.push(context.page ?? 1);
      expect(context.filterLibrary).toBeDefined();
      const rows =
        context.page === 2
          ? [
              { ...film("3", "Page Two Watched", "2020-01-01"), type: "series" as const },
              { ...film("4", "Page Two Fresh", "2020-01-01"), type: "series" as const },
            ]
          : [
              { ...film("1", "Half Watched", "2020-01-01"), type: "series" as const },
              { ...film("2", "Fresh Show", "2020-01-01"), type: "series" as const },
            ];
      const base: SearchRoutingResult = {
        results: rows,
        resolvedLane: "series",
        sourceId: "tmdb",
        sourceName: "TMDB",
        strategy: "registry",
        evidence: { upstream: ["type"], local: [], unsupported: ["watched"] },
      };
      return context.page === 1
        ? { ...base, nextPage: 2, warnings: ["Some film lengths could not be checked."] }
        : base;
    },
  });
  watch("tmdb:1", "Half Watched", 1_800);
  watch("tmdb:3", "Page Two Watched", 1_800);
  const watching1 = await phone.search("", "screen", quiet, {
    f: "type:series watched:watching",
    page: 1,
  });
  expect(watching1.cards.map(({ title }) => title)).toEqual(["Half Watched"]);
  expect(watching1.nextPage).toBe(2);
  expect(watching1.note).toBe("Some film lengths could not be checked.");

  const watching2 = await phone.search("", "screen", quiet, {
    f: "type:series watched:watching",
    page: 2,
  });
  expect(watching2.cards.map(({ title }) => title)).toEqual(["Page Two Watched"]);
  expect(seenPages).toEqual([1, 2]);

  const unwatched = await phone.search("", "screen", quiet, { f: "type:series watched:unwatched" });
  expect(unwatched.cards.map(({ title }) => title)).toEqual(["Fresh Show"]);
});

test("a series still to come says so, and one that just started does not", async () => {
  const series = (airDate: string) => ({ ...film("1", "Show", airDate), type: "series" });
  const note = async (airDate: string) => {
    const { phone } = library(finds(series(airDate)));
    return (await phone.title((await first(phone)).key, quiet))?.note;
  };
  expect(await note("2027-02-01")).toStartWith("Comes out on Feb 1, 2027");
  expect(await note("2026-12-20")).toBeUndefined();
});

test("the home page ends with titles like the last one watched", async () => {
  const { phone, watch } = library({}, [film("8", "Close to It", "2020-01-01")]);
  watch("tmdb:1", "Half Watched", 1_800);
  const last = (await phone.home(quiet)).rows.at(-1);
  expect(last?.label).toBe("Because you watched Half Watched");
  expect(last?.cards.map(({ title }) => title)).toEqual(["Close to It"]);
});

describe("filler on the phone", () => {
  const week = (index: number) =>
    new Date(Date.parse("2020-01-01") + index * 7 * 86_400_000).toISOString().slice(0, 10);
  const FILLER = [4, 5, 6];
  /** One TMDB season of 8, of which 4 to 6 are filler and nothing else is out. */
  const show = (rules: { filler?: boolean; answers?: boolean }) => {
    const episodeMarks = new EpisodeMarksService({
      cache: createEpisodeMarksCache({ get: () => undefined, set: () => {} }),
      loadList: async () => ({
        complete: rules.answers !== false,
        episodes: Array.from({ length: 8 }, (_, index) => ({
          number: index + 1,
          airDate: week(index),
          filler: FILLER.includes(index + 1),
          recap: false,
        })),
      }),
      findMalId: async () => null,
      findShowEntries: async () => [{ malId: "20", season: 1 }],
      loadSeasons: async () => [1],
      loadEpisodes: async () => rows,
    });
    const rows = Array.from({ length: 8 }, (_, index) => ({
      number: index + 1,
      name: `Part ${index + 1}`,
      airDate: week(index),
      overview: "",
    }));
    const made = library(
      {
        seasons: async () => [1],
        episodes: async () => rows,
        search: async () =>
          ({
            results: [
              {
                id: "46260",
                type: "series",
                title: "Ninja",
                isAnime: true,
                resolvedLane: "series",
              },
            ],
          }) as never,
      },
      [],
      { episodeMarks, skipFillerEpisodes: rules.filler === true },
    );
    const open = async () => {
      const key = (await made.phone.search("ninja", "screen", quiet)).cards[0]?.key ?? "";
      return { key, marks: await made.phone.marks(key, quiet) };
    };
    return { ...made, open };
  };

  test("is counted and marked for the list", async () => {
    const { marks } = await show({}).open();
    expect(marks?.count).toBe("3 of 8 are filler");
    expect(marks?.marks.map(({ episode }) => episode)).toEqual(FILLER);
  });

  test("Next goes past it when asked to, says so, and can still open it", async () => {
    const { phone, open } = show({ filler: true });
    const { key } = await open();
    expect(await phone.around(key, { season: 1, episode: 3 }, quiet)).toEqual({
      before: { season: 1, episode: 2 },
      after: { season: 1, episode: 7 },
      mark: undefined,
      note: "Skips 3 filler episodes",
      skipped: { season: 1, episode: 4 },
    });
  });

  test("Next only says so when skipping is off", async () => {
    const { phone, open } = show({});
    const { key } = await open();
    expect(await phone.around(key, { season: 1, episode: 3 }, quiet)).toMatchObject({
      after: { season: 1, episode: 4 },
      mark: "filler",
    });
  });

  test("says when the skip settings can't be followed", async () => {
    const { marks } = await show({ filler: true, answers: false }).open();
    expect(marks).toMatchObject({ marks: [], missing: "Filler could not be looked up" });
  });

  test("Play goes on after a finished episode, and nothing gets marked as watched", async () => {
    const { phone, open, history } = show({ filler: true });
    const { key } = await open();
    history.upsertProgress({
      title: { id: "46260", kind: "series", title: "Ninja" },
      episode: { season: 1, episode: 3 },
      positionSeconds: 1_400,
      durationSeconds: 1_400,
      completed: true,
      providerId: "demo",
      updatedAt: "2026-12-01T10:00:00.000Z",
      lastWatchedAt: "2026-12-01T10:00:00.000Z",
    });
    expect((await phone.title(key, quiet))?.next).toMatchObject({ season: 1, episode: 7 });
    expect(history.listByTitle("46260")).toHaveLength(1);
  });
});
