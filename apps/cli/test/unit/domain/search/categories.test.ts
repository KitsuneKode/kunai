import { describe, expect, test } from "bun:test";

import {
  buildCategorySections,
  canSaveFilterQuery,
  filterCategorySections,
  parseSavedFilters,
  pickRandomCategory,
  savedFilterDefaultName,
  starterDefinitionsFor,
} from "@/domain/search/categories";
import { filterGroupsFor, filterWordsFor } from "@/domain/search/filter-catalog";
import { parseSearchIntentText } from "@/domain/search/SearchIntentParser";

describe("categories domain", () => {
  test("every starter parses cleanly and carries real filters", () => {
    for (const lane of ["screen", "anime"] as const) {
      const starters = starterDefinitionsFor(lane, 2026);
      expect(starters.length).toBeGreaterThanOrEqual(7);
      for (const starter of starters) {
        const parsed = parseSearchIntentText(starter.query);
        expect(parsed.errors).toEqual([]);
        expect(filterWordsFor(parsed.filterState).length).toBeGreaterThan(0);
      }
    }
  });

  test("genres and decades come directly from filterGroupsFor", () => {
    for (const lane of ["screen", "anime"] as const) {
      const groups = filterGroupsFor({ lane, year: 2026, downloads: false });
      const expectedGenres = groups
        .find((group) => group.key === "genres")
        ?.choices.map((choice) => choice.label);
      const expectedDecades = groups
        .find((group) => group.key === "year")
        ?.choices.filter((choice) => choice.id.includes(".."))
        .map((choice) => choice.label);

      const sections = buildCategorySections({ lane, year: 2026 });
      expect(sections.find((s) => s.id === "genre")?.items.map((item) => item.name)).toEqual(
        expectedGenres,
      );
      expect(sections.find((s) => s.id === "decade")?.items.map((item) => item.name)).toEqual(
        expectedDecades,
      );
    }
  });

  test("youtube lane exposes only its catalog types", () => {
    const sections = buildCategorySections({ lane: "youtube", year: 2026 });
    expect(sections.map((section) => section.id)).toEqual(["type"]);
    expect(sections[0]?.items.map((item) => item.query)).toEqual([
      "type:video",
      "type:short",
      "type:playlist",
      "type:channel",
    ]);
  });

  test("yours section shows only saved filters for the active lane", () => {
    const saved = [
      {
        id: "one",
        name: "Short sci-fi",
        query: "type:movie genre:science-fiction length:90",
        lane: "screen" as const,
        createdAt: "2026-12-01T00:00:00.000Z",
      },
      {
        id: "two",
        name: "Mecha classics",
        query: "genre:mecha year:1990..1999",
        lane: "anime" as const,
        createdAt: "2026-12-01T00:00:00.000Z",
      },
    ];
    const screenYours = buildCategorySections({
      lane: "screen",
      year: 2026,
      savedFilters: saved,
    }).find((section) => section.id === "yours");
    expect(screenYours?.items.map((item) => item.name)).toEqual(["Short sci-fi"]);
    expect(screenYours?.items[0]?.savedId).toBe("one");
  });

  test("filterCategorySections matches names, filter words, and aliases", () => {
    const sections = buildCategorySections({ lane: "screen", year: 2026 });
    const byScifi = filterCategorySections(sections, "scifi").flatMap((s) =>
      s.items.map((item) => item.name),
    );
    expect(byScifi).toContain("Science fiction");

    const byKdrama = filterCategorySections(sections, "kdrama").flatMap((s) =>
      s.items.map((item) => item.name),
    );
    expect(byKdrama).toContain("Korean dramas");

    expect(filterCategorySections(sections, "zzzz-no-match")).toEqual([]);
  });

  test("pickRandomCategory picks deterministically from available items", () => {
    const sections = buildCategorySections({ lane: "anime", year: 2026 });
    const all = sections.flatMap((section) => section.items);
    expect(pickRandomCategory(sections, () => 0)?.id).toBe(all[0]?.id);
    expect(pickRandomCategory(sections, () => 0.999)?.id).toBe(all[all.length - 1]?.id);
    expect(pickRandomCategory([])).toBeNull();
  });

  test("canSaveFilterQuery and savedFilterDefaultName use the shared filter words", () => {
    expect(canSaveFilterQuery("")).toBe(false);
    expect(canSaveFilterQuery("dune")).toBe(false);
    expect(canSaveFilterQuery("type:movie rating:8")).toBe(true);
    expect(savedFilterDefaultName("type:movie rating:8")).toBe("Films, 8 and up");
    expect(savedFilterDefaultName("love genre:comedy,-horror")).toBe("love, Comedy, not Horror");
  });

  test("parseSavedFilters skips broken entries and duplicates without crashing", () => {
    const raw = [
      null,
      42,
      "broken",
      { id: "", name: "Empty id", query: "genre:drama", lane: "screen" },
      { id: "bad-lane", name: "Bad lane", query: "genre:drama", lane: "podcasts" },
      { id: "no-filter", name: "Plain text", query: "dune", lane: "screen" },
      { id: "bad-query", name: "Unknown filter", query: "nope:value", lane: "screen" },
      { id: "good", name: "Valid", query: "genre:drama rating:8", lane: "screen" },
      { id: "good", name: "Duplicate id", query: "genre:comedy", lane: "screen" },
    ];
    expect(parseSavedFilters(raw)).toEqual([
      {
        id: "good",
        name: "Valid",
        query: "genre:drama rating:8",
        lane: "screen",
        createdAt: new Date(0).toISOString(),
      },
    ]);
    expect(parseSavedFilters({ not: "an array" })).toEqual([]);
  });
});

test("YouTube presets are reachable alongside the type choices", () => {
  const sections = buildCategorySections({
    lane: "youtube",
    year: 2026,
    savedFilters: [
      {
        lane: "youtube",
        id: "lists",
        name: "Sets",
        createdAt: "2026",
        query: "jazz type:playlist",
      },
    ],
  });
  expect(sections.find((s) => s.id === "yours")?.items[0]).toMatchObject({
    savedId: "lists",
    query: "jazz type:playlist",
  });
});
