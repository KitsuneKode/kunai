import { describe, expect, test } from "bun:test";

import { listWindow, matchesWords, moveId, queryWords } from "@/app-shell/lists/list-model";

const flat = () => 2;

describe("listWindow", () => {
  test("holds still while the selection is inside it, and moves one row at its edge", () => {
    const at = (selected: number, first: number) =>
      listWindow({ count: 100, selected, first, budget: 10, heightOf: flat });
    expect(at(0, 0)).toEqual({ first: 0, last: 4 });
    expect(at(4, 0)).toEqual({ first: 0, last: 4 });
    expect(at(5, 0)).toEqual({ first: 1, last: 5 });
    expect(at(3, 3)).toEqual({ first: 3, last: 7 });
    expect(at(2, 3)).toEqual({ first: 2, last: 6 });
  });

  test("never leaves the bottom empty when the list gets shorter", () => {
    expect(listWindow({ count: 6, selected: 5, first: 5, budget: 10, heightOf: flat })).toEqual({
      first: 1,
      last: 5,
    });
  });

  test("shows the selected row even when it alone is taller than the room", () => {
    const window = listWindow({ count: 3, selected: 2, first: 0, budget: 1, heightOf: flat });
    expect(window.first).toBe(2);
    expect(window.last).toBe(2);
  });

  test("counts headings, which only the first drawn row always has", () => {
    // Every row starts a group: a heading line, and a gap when not first.
    const headed = (_index: number, leading: boolean) => (leading ? 3 : 4);
    expect(listWindow({ count: 9, selected: 0, first: 0, budget: 11, heightOf: headed })).toEqual({
      first: 0,
      last: 2,
    });
  });

  test("asks about the rows near the selection, not the whole list", () => {
    let asked = 0;
    listWindow({
      count: 5_000,
      selected: 2_500,
      first: 2_490,
      budget: 40,
      heightOf: () => {
        asked += 1;
        return 2;
      },
    });
    expect(asked).toBeLessThan(200);
  });

  test("an empty list has no window", () => {
    expect(listWindow({ count: 0, selected: 0, first: 0, budget: 9, heightOf: flat })).toEqual({
      first: 0,
      last: -1,
    });
  });
});

test("words match in any order", () => {
  const text = "frieren anime s1 e5";
  expect(matchesWords(text, queryWords(" E5  Frier"))).toBe(true);
  expect(matchesWords(text, queryWords("frieren film"))).toBe(false);
});

test("moveId moves one row and gives the same list back when nothing moved", () => {
  const ids = ["a", "b", "c", "d"];
  expect(moveId(ids, "d", 1)).toEqual(["a", "d", "b", "c"]);
  expect(moveId(ids, "a", 9)).toEqual(["b", "c", "d", "a"]);
  expect(moveId(ids, "a", -1)).toBe(ids);
  expect(moveId(ids, "gone", 1)).toBe(ids);
});
