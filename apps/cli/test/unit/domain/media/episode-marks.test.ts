import { describe, expect, test } from "bun:test";

import {
  describeFillerCount,
  describeSkippedEpisodes,
  markOfEpisode,
  marksFromSource,
  matchSeasonEpisodes,
  matchSourceEpisodes,
  skipMarkedEpisodes,
  type EpisodeMarks,
  type ListedEpisode,
  type MarkedEpisodeRow,
} from "@/domain/media/episode-marks";

const DAY = 24 * 60 * 60 * 1000;
const START = Date.UTC(2002, 9, 3);
/** Long after everything here aired. */
const LATER = Date.UTC(2020, 0, 1);

const weekly = (index: number, from = START) =>
  new Date(from + index * 7 * DAY).toISOString().slice(0, 10);

function malList(count: number, filler: readonly number[] = [], from = START): MarkedEpisodeRow[] {
  return Array.from({ length: count }, (_, index) => ({
    number: index + 1,
    airDate: weekly(index, from),
    filler: filler.includes(index + 1),
    recap: false,
  }));
}

function sourceList(count: number, dated = false): ListedEpisode[] {
  return Array.from({ length: count }, (_, index) => ({
    season: 1,
    episode: index + 1,
    ...(dated ? { airDate: weekly(index) } : null),
  }));
}

function season(number: number, count: number, from: number, shiftDays = 0): ListedEpisode[] {
  return Array.from({ length: count }, (_, index) => ({
    season: number,
    episode: index + 1,
    airDate: new Date(START + (from + index) * 7 * DAY + shiftDays * DAY)
      .toISOString()
      .slice(0, 10),
  }));
}

const fillerOf = (marks: EpisodeMarks | null) =>
  marks?.episodes
    .filter((row) => row.mark === "filler")
    .map((row) => `${row.season}:${row.episode}`);

describe("a source's own list", () => {
  test("is marked when it ends where MyAnimeList ends", () => {
    const marks = matchSourceEpisodes(sourceList(220), malList(220, [26, 97]), LATER);
    expect(fillerOf(marks)).toEqual(["1:26", "1:97"]);
    expect(describeFillerCount(marks)).toBe("2 of 220 are filler");
  });

  test("is left alone when a finished show has another number of episodes", () => {
    expect(matchSourceEpisodes(sourceList(24), malList(220, [26]), LATER)).toBeNull();
    expect(matchSourceEpisodes(sourceList(366), malList(13), LATER)).toBeNull();
    expect(matchSourceEpisodes(sourceList(219), malList(220, [26]), LATER)).toBeNull();
  });

  test("may be a few episodes apart while the show airs", () => {
    const today = START + 1180 * 7 * DAY;
    expect(matchSourceEpisodes(sourceList(1181), malList(1180, [50]), today)).not.toBeNull();
    expect(matchSourceEpisodes(sourceList(1179), malList(1180, [50]), today)).not.toBeNull();
    expect(matchSourceEpisodes(sourceList(1150), malList(1180, [50]), today)).toBeNull();
  });

  test("a special between two episodes does not move the marks", () => {
    const listed = [1, 2, 2.5, 3, 4].map((number, index) => ({
      season: 1,
      episode: index + 1,
      number,
    }));
    const marks = matchSourceEpisodes(listed, malList(4, [3]), LATER);
    expect(fillerOf(marks)).toEqual(["1:4"]);
    expect(markOfEpisode(marks, { season: 1, episode: 3 })).toBeUndefined();
  });

  test("the first part of a show counts when its air dates prove it", () => {
    const marks = matchSourceEpisodes(sourceList(100, true), malList(220, [26, 150]), LATER);
    expect(fillerOf(marks)).toEqual(["1:26"]);
    expect(describeFillerCount(marks)).toBeNull();
  });

  test("the same length on other days is another show", () => {
    const other = malList(24, [3], START + 400 * DAY);
    expect(matchSourceEpisodes(sourceList(24, true), other, LATER)).toBeNull();
  });

  test("a MyAnimeList list with a hole in it is not used", () => {
    const rows = malList(12, [3]).filter((row) => row.number !== 7);
    expect(matchSourceEpisodes(sourceList(11), rows, LATER)).toBeNull();
    expect(matchSourceEpisodes(sourceList(12), rows, LATER)).toBeNull();
  });

  test("a list that starts later or repeats a number is not used", () => {
    const later = sourceList(12).map((row) => ({ ...row, number: row.episode + 12 }));
    expect(matchSourceEpisodes(later, malList(24, [15]), LATER)).toBeNull();
    const twice = [...sourceList(12), { season: 1, episode: 13, number: 12 }];
    expect(matchSourceEpisodes(twice, malList(12, [3]), LATER)).toBeNull();
  });
});

describe("a show counted in TMDB seasons", () => {
  test("one long run is split over the seasons in order", () => {
    const listed = [...season(1, 30, 0), ...season(2, 20, 30)];
    const marks = matchSeasonEpisodes(
      listed,
      [{ season: null, rows: malList(50, [26, 33]) }],
      LATER,
    );
    expect(fillerOf(marks)).toEqual(["1:26", "2:3"]);
    expect(describeFillerCount(marks)).toBe("2 of 50 are filler");
  });

  test("a season that can't be matched is left unmarked, and there is no count", () => {
    const listed = [...season(1, 30, 0), ...season(2, 50, 100)];
    const marks = matchSeasonEpisodes(
      listed,
      [
        { season: 1, rows: malList(30, [5]) },
        { season: 2, rows: malList(13, [1], START + 100 * 7 * DAY) },
      ],
      LATER,
    );
    expect(fillerOf(marks)).toEqual(["1:5"]);
    expect(describeFillerCount(marks)).toBeNull();
  });

  test("two parts of one season follow each other by date, not by how they arrive", () => {
    const listed = season(1, 24, 0);
    const marks = matchSeasonEpisodes(
      listed,
      [
        { season: 1, rows: malList(12, [2], START + 12 * 7 * DAY) },
        { season: 1, rows: malList(12) },
      ],
      LATER,
    );
    expect(fillerOf(marks)).toEqual(["1:14"]);
  });

  test("the same number of episodes on other days is not a match", () => {
    const entries = [{ season: null, rows: malList(24, [3]) }];
    expect(matchSeasonEpisodes(season(1, 24, 0, 30), entries, LATER)).toBeNull();
  });

  test("a mark next to a date that disagrees needs both neighbours", () => {
    const listed = season(1, 60, 0).map((entry) =>
      entry.episode === 20 || entry.episode === 40 || entry.episode === 41
        ? { ...entry, airDate: "2010-01-01" }
        : entry,
    );
    const marks = matchSeasonEpisodes(
      listed,
      [{ season: null, rows: malList(60, [20, 40]) }],
      LATER,
    );
    expect(fillerOf(marks)).toEqual(["1:20"]);
  });
});

describe("going past marked episodes", () => {
  const marks = matchSourceEpisodes(sourceList(12, true), malList(12, [3, 4, 5, 12]), LATER);
  const on = { filler: true, recap: false };
  const at = (episode: number) => ({ season: 1, episode });

  test("lands on the next episode of the story and names what it passed", () => {
    const { next, skipped } = skipMarkedEpisodes(at(3), marks, on, LATER);
    expect(next).toEqual(at(6));
    expect(describeSkippedEpisodes(skipped)).toBe("Skipped 3 filler episodes");
  });

  test("does nothing with the setting off, without marks, or on an episode nobody listed", () => {
    const off = { filler: false, recap: true };
    expect(skipMarkedEpisodes(at(3), marks, off, LATER).next).toEqual(at(3));
    expect(skipMarkedEpisodes(at(3), null, on, LATER).next).toEqual(at(3));
    expect(skipMarkedEpisodes(at(13), marks, on, LATER).next).toEqual(at(13));
  });

  test("never lands past the last episode, or on one that is not out", () => {
    expect(skipMarkedEpisodes(at(12), marks, on, LATER).next).toBeNull();
    const beforeSix = Date.parse(weekly(5)) - DAY;
    expect(skipMarkedEpisodes(at(3), marks, on, beforeSix).next).toBeNull();
  });

  test("goes on into the next season", () => {
    const seasons = matchSeasonEpisodes(
      [...season(1, 10, 0), ...season(2, 10, 10)],
      [{ season: null, rows: malList(20, [10, 11, 12]) }],
      LATER,
    );
    expect(skipMarkedEpisodes(at(10), seasons, on, LATER).next).toEqual({ season: 2, episode: 3 });
  });

  test("says what kind was skipped", () => {
    expect(describeSkippedEpisodes([{ mark: "filler" }])).toBe("Skipped 1 filler episode");
    expect(describeSkippedEpisodes([{ mark: "recap" }, { mark: "recap" }])).toBe(
      "Skipped 2 recap episodes",
    );
    expect(describeSkippedEpisodes([{ mark: "filler" }, { mark: "recap" }], "Skips")).toBe(
      "Skips 1 filler and 1 recap episodes",
    );
    expect(describeSkippedEpisodes([])).toBeNull();
  });
});

test("a source's own marks are used without a count of the whole show", () => {
  const marks = marksFromSource([
    { season: 1, episode: 1 },
    { season: 1, episode: 2, mark: "filler" },
  ]);
  expect(fillerOf(marks)).toEqual(["1:2"]);
  expect(describeFillerCount(marks)).toBeNull();
  expect(marksFromSource([{ season: 1, episode: 1 }])).toBeNull();
});
