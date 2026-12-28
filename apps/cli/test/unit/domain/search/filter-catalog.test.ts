import { describe, expect, test } from "bun:test";

import { serializeFilterStateQuery } from "@/app-shell/browse-filter-chips";
import {
  filterChoiceState,
  filterGroupsFor,
  filterWordsFor,
  setFilterChoice,
  type FilterLane,
} from "@/domain/search/filter-catalog";
import { normalizeFilterState } from "@/domain/search/SearchIntent";
import { parseSearchIntentText } from "@/domain/search/SearchIntentParser";

const lanes: readonly FilterLane[] = ["screen", "anime", "youtube"];

describe("filter catalog", () => {
  test("every choice survives being typed, read back and shown", () => {
    for (const lane of lanes) {
      for (const type of [undefined, "movie", "series"] as const) {
        for (const group of filterGroupsFor({ lane, type, year: 2026, downloads: true })) {
          for (const choice of group.choices) {
            for (const next of group.canExclude ? (["on", "not"] as const) : (["on"] as const)) {
              const state = setFilterChoice(
                normalizeFilterState({ query: "x" }),
                group.key,
                choice.id,
                next,
              );
              const parsed = parseSearchIntentText(serializeFilterStateQuery(state));
              expect(parsed.errors).toEqual([]);
              expect(filterChoiceState(parsed.filterState, group.key, choice.id)).toBe(next);
              expect(filterWordsFor(parsed.filterState).map((word) => word.label)).toEqual([
                next === "not" ? `not ${choice.label}` : choice.label,
              ]);
              expect(filterWordsFor(setFilterChoice(state, group.key, choice.id, "off"))).toEqual(
                [],
              );
            }
          }
        }
      }
    }
  });

  test("series are never offered a genre the catalog only files films under", () => {
    const genres = filterGroupsFor({ lane: "screen", type: "series", year: 2026, downloads: false })
      .find((group) => group.key === "genres")
      ?.choices.map((choice) => choice.id);
    expect(genres).toContain("crime");
    expect(genres).not.toContain("horror");
  });

  test("genres add up, a single-pick group replaces", () => {
    let state = normalizeFilterState({});
    state = setFilterChoice(state, "genres", "action", "on");
    state = setFilterChoice(state, "genres", "comedy", "on");
    state = setFilterChoice(state, "genres", "horror", "not");
    state = setFilterChoice(state, "minRating", "7", "on");
    state = setFilterChoice(state, "minRating", "8", "on");
    expect(serializeFilterStateQuery(state)).toBe("genre:action,comedy,-horror rating:8");
  });

  test("open ranges and decades keep their direction", () => {
    const words = (text: string) =>
      filterWordsFor(parseSearchIntentText(text).filterState).map((word) => word.label);
    expect(words("year:1990s")).toEqual(["1990s"]);
    expect(words("year:2010..")).toEqual(["2010 or later"]);
    expect(words("year:..1989")).toEqual(["Before 1990"]);
    expect(words("genre:sci-fi")).toEqual(["Science fiction"]);
  });

  test("conflicting include and exclude on the same genre lets the last one win", () => {
    const excludedLast = parseSearchIntentText("genre:horror,-horror").filterState;
    expect(excludedLast.genres).toEqual([]);
    expect(excludedLast.withoutGenres).toEqual(["horror"]);

    const includedLast = parseSearchIntentText("genre:-horror,horror").filterState;
    expect(includedLast.genres).toEqual(["horror"]);
    expect(includedLast.withoutGenres).toBeUndefined();

    const aliasConflict = parseSearchIntentText("genre:sci-fi,-science-fiction").filterState;
    expect(aliasConflict.genres).toEqual([]);
    expect(aliasConflict.withoutGenres).toEqual(["science-fiction"]);
  });
});
