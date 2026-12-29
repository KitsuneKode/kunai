import { describe, expect, test } from "bun:test";

import {
  buildPhoneCategories,
  buildPhoneChips,
  buildPhoneFilters,
  parsePhoneLane,
  parsePhonePage,
  parsePhoneYearInput,
  sanitizeSavedFilterName,
  validateSavedFilterQuery,
} from "@/app/serve/phone-filters";
import { buildCategorySections } from "@/domain/search/categories";
import { filterGroupsFor } from "@/domain/search/filter-catalog";
import { normalizeFilterState } from "@/domain/search/SearchIntent";
import type { SearchResult } from "@/domain/types";
import { collectSearchPages, collectShortFilms } from "@/services/search/search-pages";

const YEAR = 2026;

describe("phone filters from the shared model", () => {
  test("groups and choices come straight from filterGroupsFor for each lane", () => {
    for (const lane of ["screen", "anime"] as const) {
      const built = buildPhoneFilters({ lane, f: "", year: YEAR });
      expect("error" in built).toBe(false);
      if ("error" in built) throw new Error(built.error);
      const expected = filterGroupsFor({ lane, year: YEAR, downloads: false });
      expect(built.groups.map((g) => [g.key, g.label, g.choices.map((c) => c.id)])).toEqual(
        expected.map((g) => [g.key, g.label, g.choices.map((c) => c.id)]),
      );
    }
  });

  test("genre choices cycle off -> on -> not -> off and support multi-genre include and exclude", () => {
    const initial = buildPhoneFilters({ lane: "screen", f: "", year: YEAR });
    if ("error" in initial) throw new Error(initial.error);
    const horror1 = initial.groups
      .find((g) => g.key === "genres")
      ?.choices.find((c) => c.id === "horror");
    expect(horror1?.state).toBe("off");
    expect(horror1?.next).toBe("genre:horror");

    const included = buildPhoneFilters({ lane: "screen", f: horror1?.next ?? "", year: YEAR });
    if ("error" in included) throw new Error(included.error);
    const horror2 = included.groups
      .find((g) => g.key === "genres")
      ?.choices.find((c) => c.id === "horror");
    expect(horror2?.state).toBe("on");
    expect(horror2?.next).toBe("genre:-horror");

    const excluded = buildPhoneFilters({ lane: "screen", f: horror2?.next ?? "", year: YEAR });
    if ("error" in excluded) throw new Error(excluded.error);
    const horror3 = excluded.groups
      .find((g) => g.key === "genres")
      ?.choices.find((c) => c.id === "horror");
    expect(horror3?.state).toBe("not");
    expect(horror3?.next).toBe("");
    expect(excluded.chips).toEqual([
      { key: "genres", label: "not Horror", without: "", excluded: true },
    ]);
  });

  test("switching Type from Films to Series drops incompatible filters and explains why", () => {
    const built = buildPhoneFilters({
      lane: "screen",
      f: "type:movie genre:action,horror length:90",
      year: YEAR,
    });
    if ("error" in built) throw new Error(built.error);
    const seriesChoice = built.groups
      .find((g) => g.key === "type")
      ?.choices.find((c) => c.id === "series");
    expect(seriesChoice?.next).toBe("type:series genre:action");
    expect(seriesChoice?.drop).toBe("Dropped Horror, Under 90 minutes (not in Series)");
  });

  test("switching lane from screen to anime drops origin and screen-only genres", () => {
    const built = buildPhoneFilters({
      lane: "screen",
      f: "genre:action,crime origin:ko rating:8",
      year: YEAR,
    });
    if ("error" in built) throw new Error(built.error);
    const animeOption = built.lanes.find((l) => l.id === "anime");
    expect(animeOption?.f).toBe("genre:action rating:8");
    expect(animeOption?.drop).toBe("Dropped Crime, Korean (not in Anime)");
  });

  test("custom year input accepts valid years and ranges and refuses bad values", () => {
    expect(parsePhoneYearInput("1994", YEAR)).toBe(1994);
    expect(parsePhoneYearInput("90s", YEAR)).toEqual({ from: 1990, to: 1999 });
    expect(parsePhoneYearInput("1994-1999", YEAR)).toEqual({ from: 1994, to: 1999 });
    expect(parsePhoneYearInput("before 1980", YEAR)).toEqual({ to: 1979 });
    expect(parsePhoneYearInput("1200", YEAR)).toBeNull();
    expect(parsePhoneYearInput("abc", YEAR)).toBeNull();

    const applied = buildPhoneFilters({ lane: "screen", f: "", year: YEAR, typedYear: "1994" });
    expect("error" in applied).toBe(false);
    if ("error" in applied) throw new Error(applied.error);
    expect(applied.f).toBe("year:1994");
    expect(applied.groups.find((g) => g.key === "year")?.choices[0]).toMatchObject({
      id: "1994",
      label: "1994",
      state: "on",
    });

    const bad = buildPhoneFilters({ lane: "screen", f: "", year: YEAR, typedYear: "yesterday" });
    expect("error" in bad).toBe(true);
  });

  test("chips report ignored and partly ignored filters and explain why without repeating the chip", () => {
    const state = normalizeFilterState({
      query: "",
      genres: ["action", "horror"],
      maxMinutes: 90,
      origin: "ko",
    });
    const { chips, note } = buildPhoneChips({
      state,
      lane: "screen",
      year: YEAR,
      evidence: {
        upstream: ["origin"],
        local: ["genres"],
        unsupported: ["genres", "maxMinutes"],
      },
      hasTextQuery: true,
      ignoredErrors: 1,
    });
    expect(chips.map((c) => [c.label, c.caveat])).toEqual([
      ["Action", "partly ignored"],
      ["Horror", "partly ignored"],
      ["Korean", undefined],
      ["Under 90 minutes", "ignored"],
    ]);
    expect(note).toBe(
      "Some genres are not in this catalog. Title search cannot filter by length. 1 unrecognized filter ignored.",
    );

    const noReason = buildPhoneChips({
      state: normalizeFilterState({ query: "", provider: "demo" }),
      lane: "screen",
      year: YEAR,
      evidence: { upstream: [], local: [], unsupported: ["provider"] },
    });
    expect(noReason.chips[0]?.caveat).toBe("ignored");
    expect(noReason.note).toBeUndefined();
  });
});

describe("phone categories and strict validation", () => {
  test("categories match domain/search/categories.ts including Yours", () => {
    const saved = [
      {
        id: "s1",
        name: "Weekend sci-fi",
        query: "type:movie genre:science-fiction rating:8",
        lane: "screen" as const,
        createdAt: "2026-12-01T00:00:00.000Z",
      },
    ];
    const phoneCats = buildPhoneCategories({ lane: "screen", year: YEAR, saved });
    const domainCats = buildCategorySections({ lane: "screen", year: YEAR, savedFilters: saved });
    expect(phoneCats.sections.map((s) => [s.id, s.label, s.items.map((i) => i.name)])).toEqual(
      domainCats.map((s) => [s.id, s.label, s.items.map((i) => i.name)]),
    );
  });

  test("validation rejects unknown lanes, pages, genres, wrong-lane filters and bad names", () => {
    expect(parsePhoneLane(null)).toBe("screen");
    expect(parsePhoneLane("anime")).toBe("anime");
    expect(parsePhoneLane("youtube")).toBeNull();

    expect(parsePhonePage(null)).toBe(1);
    expect(parsePhonePage("20")).toBe(20);
    expect(parsePhonePage("0")).toBeNull();
    expect(parsePhonePage("21")).toBeNull();
    expect(parsePhonePage("1.5")).toBeNull();

    expect(validateSavedFilterQuery("type:movie genre:horror", "screen", YEAR)).toBe(
      "type:movie genre:horror",
    );
    expect(validateSavedFilterQuery("genre:notreal", "screen", YEAR)).toBeNull();
    expect(validateSavedFilterQuery("origin:ko", "anime", YEAR)).toBeNull();
    expect(validateSavedFilterQuery("status:airing", "screen", YEAR)).toBeNull();
    expect(validateSavedFilterQuery("type:channel", "screen", YEAR)).toBeNull();
    expect(validateSavedFilterQuery("year:1500", "screen", YEAR)).toBeNull();
    expect(validateSavedFilterQuery("just words", "screen", YEAR)).toBeNull();

    expect(sanitizeSavedFilterName("  Friday night  ")).toBe("Friday night");
    expect(sanitizeSavedFilterName("   ")).toBeNull();
    expect(sanitizeSavedFilterName("a".repeat(81))).toBeNull();
    expect(sanitizeSavedFilterName("bad\u0007bell")).toBeNull();
  });

  test("collectSearchPages supports startPage and reports nextPage accurately", async () => {
    const read = async (page: number) => ({
      results: [
        {
          id: String(page),
          type: "movie" as const,
          title: `P${page}`,
          year: "2026",
          overview: "",
          posterPath: null,
        },
      ],
      lastPage: 3,
    });
    let next1: number | undefined;
    const p1 = await collectSearchPages([read], undefined, {
      startPage: 1,
      onNextPage: (next) => {
        next1 = next;
      },
    });
    expect(p1.map((r) => r.id)).toEqual(["1"]);
    expect(next1).toBe(2);

    let next3: number | undefined = 99;
    const p3 = await collectSearchPages([read], undefined, {
      startPage: 3,
      onNextPage: (next) => {
        next3 = next;
      },
    });
    expect(p3.map((r) => r.id)).toEqual(["3"]);
    expect(next3).toBeUndefined();
  });

  test("paginated multi-source refill never skips or repeats a page and keeps narrow filters", async () => {
    const makeSource = (type: "movie" | "series", prefix: string) => async (page: number) => ({
      results: Array.from({ length: 4 }, (_, index) => ({
        id: `${prefix}-${page}-${index}`,
        type,
        title: `${prefix} ${page}.${index}`,
        year: "2026",
        overview: "",
        posterPath: null,
      })),
      lastPage: 4,
    });
    const sources = [makeSource("movie", "m"), makeSource("series", "s")] as const;
    const narrow = async (rows: SearchResult[]) => rows.filter((row) => row.id.endsWith("-0"));

    const seen = new Set<string>();
    let page: number | undefined = 1;
    const pages: number[] = [];
    while (page !== undefined) {
      pages.push(page);
      let nextPage: number | undefined;
      const rows = await collectSearchPages(sources, undefined, {
        startPage: page,
        narrow,
        onNextPage: (next) => {
          nextPage = next;
        },
      });
      for (const row of rows) {
        expect(seen.has(`${row.type}:${row.id}`)).toBe(false);
        seen.add(`${row.type}:${row.id}`);
      }
      page = nextPage;
    }
    // 2 sources with MAX_PAGES=4 refill in whole 2-page rounds: [1,2] then [3,4].
    expect(pages).toEqual([1, 3]);
    expect(seen.size).toBe(32);
  });

  test("collectShortFilms paginates without repeats or skipped pages while keeping narrow", async () => {
    const read = async (page: number) => ({
      results: Array.from({ length: 10 }, (_, index) => ({
        id: String((page - 1) * 10 + index + 1),
        type: "movie" as const,
        title: `Film ${(page - 1) * 10 + index + 1}`,
        year: "2026",
        overview: "",
        posterPath: null,
      })),
      lastPage: 3,
    });
    let next1: number | undefined;
    const p1 = await collectShortFilms(
      read,
      undefined,
      {
        startPage: 1,
        narrow: async (rows) => rows.filter((row) => Number(row.id) % 2 === 1),
        onNextPage: (next) => {
          next1 = next;
        },
      },
      async () => true,
    );
    // Pages 1 (5 odd) + 2 (5 odd) + 3 (2 odd to hit target 12) -> reaches lastPage 3.
    expect(p1.length).toBe(12);
    expect(new Set(p1.map((row) => row.id)).size).toBe(12);
    expect(next1).toBeUndefined();

    // When catalog has 5 pages, page 1 stops after page 3 (12 items) and resumes at page 4.
    const longRead = async (page: number) => ({ ...(await read(page)), lastPage: 5 });
    let nextA: number | undefined;
    const a = await collectShortFilms(
      longRead,
      undefined,
      {
        startPage: 1,
        narrow: async (rows) => rows.filter((row) => Number(row.id) % 2 === 1),
        onNextPage: (next) => {
          nextA = next;
        },
      },
      async () => true,
    );
    expect(nextA).toBe(4);

    let nextB: number | undefined;
    const b = await collectShortFilms(
      longRead,
      undefined,
      {
        startPage: nextA,
        narrow: async (rows) => rows.filter((row) => Number(row.id) % 2 === 1),
        onNextPage: (next) => {
          nextB = next;
        },
      },
      async () => true,
    );
    expect(nextB).toBeUndefined();
    const combined = [...a, ...b].map((row) => row.id);
    expect(new Set(combined).size).toBe(combined.length);
    expect(b.every((row) => Number(row.id) >= 31 && Number(row.id) % 2 === 1)).toBe(true);
  });
});
