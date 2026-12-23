import { describe, expect, test } from "bun:test";

import {
  buildHomeShelves,
  clampHomePosition,
  spokenEpisode,
  type HomeShelf,
} from "@/app-shell/stage/home-shelves";
import type { BrowseIdleContext } from "@/app-shell/types";

// Anchored mid-week so "since" lands on a weekday name.
const nowMs = new Date(2026, 5, 10, 12, 0, 0).getTime();
const sinceMs = new Date(2026, 5, 8, 9, 0, 0).getTime();
const online = { offline: false, ready: true, nowMs } as const;

const watching = {
  title: "In Progress",
  ep: "S01E02",
  titleId: "tmdb:1",
  mediaKind: "series",
} as const;

const queued = (...titles: readonly { title: string; ep?: string }[]) => ({
  total: titles.length,
  titles: titles.map((title, index) => ({
    ...title,
    entryId: `row-${index + 1}`,
    titleId: `tmdb:30${index}`,
    mediaKind: title.ep ? "series" : "movie",
  })),
});

const shelfIds = (shelves: readonly HomeShelf[]) => shelves.map((shelf) => shelf.id);
const cards = (context: BrowseIdleContext) =>
  buildHomeShelves(context, online).flatMap((shelf) => shelf.cards);
const actionOf = (context: BrowseIdleContext, id: string) => {
  const run = cards(context).find((card) => card.id === id)?.run;
  return run?.kind === "action" ? run.action : undefined;
};

describe("home shelves", () => {
  test("opens on what was being watched, then the local copy, then Up Next", () => {
    const context: BrowseIdleContext = {
      continueWatching: watching,
      upNext: queued({ title: "Queued", ep: "S02E01" }),
      offlineReadyNext: { title: "Local", ep: "S01E06", titleId: "tmdb:2", offlineJobId: "job-1" },
      todayReleaseCount: 2,
      todayReleaseTitleCount: 1,
      calendarNudge: { airingTodayCount: 3 },
    };
    const shelves = buildHomeShelves(context, online);
    expect(shelfIds(shelves)).toEqual(["continue", "up-next", "new"]);
    expect(shelves[0]?.cards.map((card) => card.id)).toEqual(["continue", "offline"]);
    expect(shelves[2]?.cards.map((card) => card.id)).toEqual(["releases", "airing"]);
    expect(actionOf(context, "offline")).toBe("play-offline-ready");
    expect(actionOf(context, "releases")).toBe("notifications");
  });

  test("Up Next shows every waiting title in order, and Enter starts the one in focus", () => {
    const shelf = buildHomeShelves(
      { upNext: queued({ title: "Severance", ep: "S02E05" }, { title: "Dune" }) },
      online,
    )[0];
    expect(shelf?.label).toBe("Up Next (2)");
    expect(shelf?.cards.map(({ title, line, note }) => [title, line, note])).toEqual([
      ["Severance", "Season 2, episode 5", "Plays next"],
      ["Dune", "Film", undefined],
      ["Up Next", "2 titles", undefined],
    ]);
    expect(shelf?.cards.map((card) => card.run)).toEqual([
      { kind: "queued", entryId: "row-1" },
      { kind: "queued", entryId: "row-2" },
      { kind: "action", action: "up-next" },
    ]);
  });

  test("one waiting title has no order to change", () => {
    const shelf = buildHomeShelves({ upNext: queued({ title: "Dune" }) }, online)[0];
    expect(shelf?.label).toBe("Up Next");
    expect(shelf?.cards).toHaveLength(1);
  });

  test("a shelf that appears above does not move the place", () => {
    const saved = { savedNext: { title: "Saved", titleId: "tmdb:7", total: 1 } };
    const at = clampHomePosition(buildHomeShelves(saved, online), { shelf: 0, card: 0 });
    const after = buildHomeShelves({ ...saved, upNext: queued({ title: "Dune" }) }, online);
    expect(shelfIds(after)).toEqual(["up-next", "saved"]);
    expect(clampHomePosition(after, at)).toEqual({ shelf: 1, card: 0, on: "saved" });
  });

  test("the YouTube lane shows videos, and is a place to type when there are none", () => {
    const video = { ...watching, title: "A video", ep: undefined, titleId: "youtube:abc" };
    const lane = { ...online, mode: "youtube" } as const;
    expect(buildHomeShelves({ continueWatching: watching }, lane)).toEqual([]);
    expect(buildHomeShelves({ continueWatching: video }, lane)[0]?.cards[0]?.title).toBe("A video");
  });

  test("resumes the title it shows; with no target it opens the full list", () => {
    expect(actionOf({ continueWatching: watching }, "continue")).toBe("resume-continue-watching");
    expect(actionOf({ continueWatching: { title: "Lost" } }, "continue")).toBe("continue");
  });

  test("a finished episode offers the next one as Play, not Resume", () => {
    const [card] = cards({ continueWatching: { ...watching, nextUp: true } });
    expect(card).toMatchObject({ verb: "Play", note: "Next episode", line: "Episode 2" });
  });

  test("anything counted from tracked titles opens the schedule on Tracked", () => {
    const context: BrowseIdleContext = {
      calendarNudge: { airingTodayCount: 2 },
      newSinceVisit: { episodeCount: 3, titleCount: 2, sinceMs },
    };
    expect(actionOf(context, "airing")).toBe("tracked-calendar");
    expect(actionOf(context, "since-visit")).toBe("tracked-calendar");
    const weekday = new Intl.DateTimeFormat(undefined, { weekday: "long" }).format(sinceMs);
    expect(cards(context)[0]?.title).toBe(`3 new episodes since ${weekday}`);
  });

  test("zero counts leave no card behind", () => {
    const context: BrowseIdleContext = {
      continueWatching: watching,
      calendarNudge: { airingTodayCount: 0 },
      newSinceVisit: { episodeCount: 0, titleCount: 0, sinceMs },
      todayReleaseCount: 0,
    };
    expect(cards(context).map((card) => card.id)).toEqual(["continue"]);
  });

  test("with nothing of theirs to show there are no shelves", () => {
    expect(buildHomeShelves(undefined, online)).toEqual([]);
  });

  test("offline shows only what is on this computer", () => {
    const shelves = buildHomeShelves(
      {
        continueWatching: watching,
        offlineReadyNext: { title: "Local", titleId: "tmdb:2", offlineJobId: "job-1" },
      },
      { ...online, offline: true },
    );
    expect(shelfIds(shelves)).toEqual(["downloaded"]);
    expect(shelves[0]?.cards.map((card) => card.id)).toEqual(["offline", "library"]);
  });

  test("provider-controlled titles cannot carry terminal control sequences", () => {
    const all = cards({
      continueWatching: { ...watching, title: "Evil\x1b[2J\x1b[H title\x07", ep: "S01\x1b[31mE02" },
      upNext: queued({ title: "Queued\x1b]52;c;Y2xpcA==\x07 Title", ep: "S02E01\x07" }),
      offlineReadyNext: {
        title: "Off\x1b[8mline",
        ep: "S01\x07E06",
        titleId: "tmdb:2",
        offlineJobId: "job-1",
      },
    });
    expect(all.map((card) => card.title)).toEqual(["Evil title", "Offline", "Queued Title"]);
    for (const card of all) expect(`${card.title}${card.line}`).not.toMatch(/\p{Cc}/u);
  });
});

test("episode codes are spoken, and an unknown one is shown as it came", () => {
  expect(spokenEpisode("S01E04")).toBe("Episode 4");
  expect(spokenEpisode("S02E11")).toBe("Season 2, episode 11");
  expect(spokenEpisode("E1071")).toBe("E1071");
  expect(spokenEpisode(undefined)).toBeUndefined();
});

test("the position stays on a card after the shelves under it shrink", () => {
  const shelves = buildHomeShelves({ continueWatching: watching }, online);
  expect(clampHomePosition(shelves, { shelf: 4, card: 9 })).toMatchObject({ shelf: 0, card: 0 });
  expect(clampHomePosition([], { shelf: 1, card: 1 })).toMatchObject({ shelf: 0, card: 0 });
});
