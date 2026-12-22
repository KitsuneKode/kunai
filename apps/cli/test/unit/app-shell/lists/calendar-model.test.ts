import { describe, expect, test } from "bun:test";

import {
  calendarEntries,
  calendarRow,
  calendarWhen,
  inCalendarTab,
  yoursToday,
  type CalendarTie,
} from "@/app-shell/lists/calendar-model";
import { buildCalendarItem, type CalendarScheduleInput } from "@/domain/calendar/calendar-item";
import type { SearchResult } from "@/domain/types";

/** A Wednesday noon on this machine's clock, whatever its zone. */
const NOW = new Date(2026, 4, 27, 12, 0).getTime();
const at = (days: number, hour: number, minute = 0) =>
  new Date(2026, 4, 27 + days, hour, minute).toISOString();
const dateOnly = (days: number) => {
  const date = new Date(2026, 4, 27 + days);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
};

function airing(
  name: string,
  releaseAt: string | null,
  more: Partial<CalendarScheduleInput> = {},
): SearchResult {
  const item: CalendarScheduleInput = {
    source: "tmdb",
    titleId: name,
    titleName: name,
    type: "series",
    season: 2,
    episode: 4,
    releaseAt,
    releasePrecision:
      releaseAt === null ? "unknown" : releaseAt.includes("T") ? "timestamp" : "date",
    status: "unknown",
    ...more,
  };
  return {
    id: name,
    type: item.type === "movie" ? "movie" : "series",
    title: name,
    year: "2026",
    overview: "",
    posterPath: null,
    calendar: buildCalendarItem(item, { nowMs: NOW }),
  };
}

function entriesOf(
  results: readonly SearchResult[],
  ties: Readonly<Record<string, CalendarTie>> = {},
  watched: readonly string[] = [],
) {
  return calendarEntries(
    results,
    { tieOf: (item) => ties[item.title], watchedOf: (item) => watched.includes(item.title) },
    NOW,
  );
}

const shape = (entries: ReturnType<typeof entriesOf>) =>
  entries.map((entry) => `${entry.group}: ${entry.item.title}`);

describe("order", () => {
  test("yours today, then yours you have not seen, then today, the days ahead, and the past", () => {
    const entries = entriesOf(
      [
        airing("Two days ago", at(-2, 20)),
        airing("Tomorrow", at(1, 9)),
        airing("Undated", null),
        airing("Someone else's", at(0, 8)),
        airing("Mine tonight", at(0, 21)),
        airing("Mine yesterday", at(-1, 21)),
        airing("Mine Monday", at(-2, 21)),
        airing("Mine this morning", at(0, 7)),
        airing("Yesterday", at(-1, 20)),
      ],
      {
        "Mine tonight": "following",
        "Mine this morning": "watching",
        "Mine yesterday": "following",
        "Mine Monday": "saved",
      },
    );
    expect(shape(entries).map((line) => line.replace(/^\w+, \w+ \d+/, "A day"))).toEqual([
      "Yours today: Mine this morning",
      "Yours today: Mine tonight",
      "Yours, already out: Mine yesterday",
      "Yours, already out: Mine Monday",
      "Today: Someone else's",
      "Tomorrow: Tomorrow",
      "No date yet: Undated",
      "Yesterday: Yesterday",
      "A day: Two days ago",
    ]);
  });

  test("an episode you have seen steps back to its day", () => {
    const entries = entriesOf(
      [airing("Seen", at(0, 7)), airing("Other", at(0, 9))],
      { Seen: "following" },
      ["Seen"],
    );
    expect(shape(entries)).toEqual(["Today: Seen", "Today: Other"]);
    const seen = entries.find((entry) => entry.item.title === "Seen");
    expect(seen && calendarRow(seen, NOW)).toMatchObject({ quiet: true, facts: "Watched" });
  });

  test("what has an hour comes before what only has a day", () => {
    const entries = entriesOf([airing("Some time", dateOnly(0)), airing("Tonight", at(0, 21))]);
    expect(shape(entries)).toEqual(["Today: Tonight", "Today: Some time"]);
  });
});

describe("when", () => {
  const say = (result: SearchResult) => {
    const [entry] = entriesOf([result]);
    if (!entry) throw new Error("no entry");
    return { out: entry.out, when: calendarWhen(entry, NOW), facts: calendarRow(entry, NOW).facts };
  };

  test("says it the way a person would", () => {
    expect(say(airing("a", at(0, 12, 20)))).toMatchObject({ out: false, facts: "In 20 minutes" });
    expect(say(airing("a", at(0, 15))).when).toMatch(/^Comes out today at .+, in 3 hours$/);
    expect(say(airing("a", at(1, 9))).when).toMatch(/^Comes out tomorrow at /);
    expect(say(airing("a", at(3, 9))).when).toMatch(/^Comes out Saturday at /);
    expect(say(airing("a", at(0, 9)))).toMatchObject({ out: true, facts: "Out now" });
    expect(say(airing("a", at(-1, 9))).when).toBe("Out since yesterday");
    expect(say(airing("a", null)).when).toBe("No date yet");
  });

  test("a day without an hour is that day here, and is not called out before it has passed", () => {
    expect(say(airing("a", dateOnly(0)))).toEqual({
      out: false,
      when: "Comes out today",
      facts: "Airs today",
    });
    expect(say(airing("a", dateOnly(1))).when).toBe("Comes out tomorrow");
    expect(say(airing("a", dateOnly(-1))).out).toBe(true);
  });

  test("a film's day is the day cinemas get it", () => {
    const film = (days: number) =>
      say(airing("a", dateOnly(days), { type: "movie", season: undefined, episode: undefined }));
    expect(film(0)).toEqual({ out: true, when: "In cinemas from today", facts: "In cinemas" });
    expect(film(1).when).toBe("In cinemas from tomorrow");
  });
});

test("the tabs hold what they say", () => {
  const entries = entriesOf(
    [
      airing("Show", at(0, 9)),
      airing("Cartoon", at(0, 9), { type: "anime", source: "anilist" }),
      airing("Film", dateOnly(0), { type: "movie" }),
    ],
    { Cartoon: "following" },
  );
  const titles = (tab: Parameters<typeof inCalendarTab>[1]) =>
    entries.filter((entry) => inCalendarTab(entry, tab)).map((entry) => entry.item.title);
  expect(titles("all")).toHaveLength(3);
  expect(titles("yours")).toEqual(["Cartoon"]);
  expect(titles("anime")).toEqual(["Cartoon"]);
  expect(titles("series")).toEqual(["Show"]);
  expect(titles("films")).toEqual(["Film"]);
});

test("the count at the top answers for you, and is quiet when nothing here is yours", () => {
  const show = [airing("Show", at(0, 9))];
  expect(yoursToday(entriesOf(show))).toBeUndefined();
  expect(yoursToday(entriesOf(show, { Show: "following" }))).toBe("1 of yours today");
  expect(yoursToday(entriesOf([airing("Show", at(2, 9))], { Show: "saved" }))).toBe(
    "None of yours today",
  );
});
