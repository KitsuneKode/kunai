import { expect, test } from "bun:test";

import {
  countedSeason,
  episodeCellWidth,
  episodeMapRows,
  moveOnMap,
  nextOnMap,
  ratingHeat,
} from "@/domain/media/episode-map";

const at = (season: number, episode: number) => ({ season, episode });
const two = [countedSeason(1, 7), countedSeason(2, 13)];

test("a season is one row until it is too long, then it breaks at a round number", () => {
  expect(episodeMapRows(two, 26).map((row) => row.episodes.length)).toEqual([7, 13]);

  const long = episodeMapRows([countedSeason(1, 45)], 26);
  expect(long.map((row) => [row.first, row.episodes[0], row.episodes.at(-1)])).toEqual([
    [true, 1, 20],
    [false, 21, 40],
    [false, 41, 45],
  ]);
});

test("numbers of four digits still have a space between them", () => {
  expect(episodeCellWidth(two)).toBe(3);
  expect(episodeCellWidth([countedSeason(1, 1122)])).toBe(5);
});

test("arrows walk through the seasons and up from the first row leaves", () => {
  const rows = episodeMapRows(two, 26);
  expect(moveOnMap(rows, at(1, 7), "right")).toEqual(at(2, 1));
  expect(moveOnMap(rows, at(2, 1), "left")).toEqual(at(1, 7));
  expect(moveOnMap(rows, at(2, 12), "up")).toEqual(at(1, 7));
  expect(moveOnMap(rows, at(1, 3), "down")).toEqual(at(2, 3));
  expect(moveOnMap(rows, at(1, 3), "up")).toBeNull();
  // The ends of the show are ends.
  expect(moveOnMap(rows, at(1, 1), "left")).toEqual(at(1, 1));
  expect(moveOnMap(rows, at(2, 13), "right")).toEqual(at(2, 13));
  expect(moveOnMap(rows, at(2, 5), "down")).toEqual(at(2, 5));
});

test("seasons numbered straight through keep their own numbers", () => {
  const rows = episodeMapRows(
    [
      { season: 1, episodes: [1, 2, 3] },
      { season: 2, episodes: [4, 5, 6] },
    ],
    26,
  );
  expect(moveOnMap(rows, at(1, 3), "right")).toEqual(at(2, 4));
  expect(moveOnMap(rows, at(2, 5), "up")).toEqual(at(1, 2));
});

test("the grid opens on what is next to watch", () => {
  const rows = episodeMapRows(two, 26);
  expect(nextOnMap(rows, [])).toEqual(at(1, 1));
  expect(nextOnMap(rows, [{ ...at(1, 2), done: false }])).toEqual(at(1, 2));
  expect(nextOnMap(rows, [{ ...at(1, 7), done: true }])).toEqual(at(2, 1));
  // Rewatching the first one matters more than the finale of last year.
  expect(
    nextOnMap(rows, [
      { ...at(2, 13), done: true },
      { ...at(1, 1), done: true },
    ]),
  ).toEqual(at(1, 2));
  expect(nextOnMap([], [])).toBeNull();
});

test("a better rating is never a colder colour, and no votes is no colour", () => {
  expect([undefined, 5.1, 7, 8.7, 9.9].map(ratingHeat)).toEqual([0, 1, 2, 3, 4]);
});
