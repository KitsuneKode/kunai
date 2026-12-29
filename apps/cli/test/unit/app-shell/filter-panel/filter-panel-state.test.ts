import { describe, expect, test } from "bun:test";

import {
  mergeBrowseQuery,
  removeFilterWordFromState,
  splitBrowseQuery,
} from "@/app-shell/browse-filter-chips";
import {
  adaptFiltersForLane,
  choiceGridColumns,
  clearAllFilters,
  clearFocusedGroup,
  createFilterPanelState,
  filterPanelKeys,
  fitFilterWords,
  groupsForPanel,
  groupSummary,
  moveChoiceIndex,
  nextChoiceState,
  parseTypedYearChoice,
  searchFilterMatches,
  spaceActionLabel,
  submitTypedMatch,
  toggleFilterPanelChoice,
  type FilterPanelContext,
} from "@/app-shell/filter-panel";
import { filterWordsFor } from "@/domain/search/filter-catalog";
import { normalizeFilterState } from "@/domain/search/SearchIntent";

const SCREEN_CTX: FilterPanelContext = {
  lane: "screen",
  year: 2026,
  downloads: true,
  hasResults: false,
};

describe("filter panel pure state", () => {
  test("genres cycle on -> not -> off and single-pick choices toggle on -> off", () => {
    expect(nextChoiceState("off", true)).toBe("on");
    expect(nextChoiceState("on", true)).toBe("not");
    expect(nextChoiceState("not", true)).toBe("off");

    expect(spaceActionLabel("off", true)).toBe("turn on");
    expect(spaceActionLabel("on", true)).toBe("rule out");
    expect(spaceActionLabel("not", true)).toBe("clear");

    expect(nextChoiceState("off", false)).toBe("on");
    expect(nextChoiceState("on", false)).toBe("off");
    expect(spaceActionLabel("off", false)).toBe("turn on");
    expect(spaceActionLabel("on", false)).toBe("turn off");
  });

  test("changing Type to Series drops film-only genres and Length and explains why in one line", () => {
    const initial = normalizeFilterState({
      type: "movie",
      genres: ["action", "horror"],
      withoutGenres: ["romance"],
      maxMinutes: 90,
    });
    const typeGroup = groupsForPanel(initial, SCREEN_CTX).find((group) => group.key === "type")!;
    const result = toggleFilterPanelChoice(initial, typeGroup, "series", SCREEN_CTX);

    expect(result.draft.type).toBe("series");
    expect(result.draft.genres).toEqual(["action"]);
    expect(result.draft.withoutGenres).toBeUndefined();
    expect(result.draft.maxMinutes).toBeUndefined();
    expect(result.notice).toContain("Horror");
    expect(result.notice).toContain("not Romance");
    expect(result.notice).toContain("Under 90 minutes");
    expect(result.notice).toContain("Series");
  });

  test("typing finds choices across groups including aliases, years, decades, and ranges", () => {
    const movieDraft = normalizeFilterState({ type: "movie" });

    const hor = searchFilterMatches("hor", movieDraft, SCREEN_CTX);
    expect(hor[0]).toMatchObject({
      kind: "choice",
      group: { key: "genres" },
      choice: { id: "horror", label: "Horror" },
    });

    const kor = searchFilterMatches("kor", movieDraft, SCREEN_CTX);
    expect(kor[0]).toMatchObject({
      kind: "choice",
      group: { key: "origin" },
      choice: { id: "ko", label: "Korean" },
    });

    const ninety = searchFilterMatches("90", movieDraft, SCREEN_CTX);
    const ninetyLabels = ninety
      .filter((match) => match.kind === "choice")
      .map((match) => match.choice.label);
    expect(ninetyLabels).toContain("1990s");
    expect(ninetyLabels).toContain("Under 90 minutes");

    expect(parseTypedYearChoice("1994", 2026)).toEqual({ id: "1994", label: "1994" });
    expect(parseTypedYearChoice("1994-1999", 2026)).toEqual({
      id: "1994..1999",
      label: "1994 to 1999",
    });
    expect(parseTypedYearChoice("1999-1994", 2026)).toEqual({
      id: "1994..1999",
      label: "1994 to 1999",
    });
    expect(parseTypedYearChoice("1970s", 2026)).toEqual({ id: "1970..1979", label: "1970s" });
    expect(parseTypedYearChoice("90s", 2026)).toEqual({ id: "1990..1999", label: "1990s" });
    expect(parseTypedYearChoice("2010..", 2026)).toEqual({
      id: "2010..",
      label: "2010 or later",
    });
    expect(parseTypedYearChoice("..1989", 2026)).toEqual({
      id: "..1989",
      label: "Before 1990",
    });

    // Decade match does not duplicate the preset 1990s choice.
    const nineties = searchFilterMatches("1990s", movieDraft, SCREEN_CTX).filter(
      (match) =>
        match.kind === "choice" && match.group.key === "year" && match.choice.id === "1990..1999",
    );
    expect(nineties).toHaveLength(1);
  });

  test("opened over results appends Only titles with typed text as the last row", () => {
    const ctx: FilterPanelContext = { ...SCREEN_CTX, hasResults: true };
    const matches = searchFilterMatches("hor", normalizeFilterState({}), ctx);
    expect(matches.at(-1)).toEqual({
      kind: "narrow",
      text: "hor",
      label: 'Only titles with "hor"',
    });

    const homeMatches = searchFilterMatches("hor", normalizeFilterState({}), SCREEN_CTX);
    expect(homeMatches.some((match) => match.kind === "narrow")).toBe(false);
  });

  test("clearFocusedGroup clears only that group and clearAllFilters preserves query text", () => {
    const initial = normalizeFilterState({
      query: "dune",
      genres: ["action"],
      year: { from: 1990, to: 1999 },
      minRating: 8,
    });
    const state = { ...createFilterPanelState(initial, SCREEN_CTX, true), groupIndex: 1 };
    const afterGroupClear = clearFocusedGroup(state, SCREEN_CTX, true);
    expect(afterGroupClear.draft.genres).toEqual([]);
    expect(afterGroupClear.draft.year).toEqual({ from: 1990, to: 1999 });
    expect(afterGroupClear.draft.query).toBe("dune");

    const afterAllClear = clearAllFilters(afterGroupClear, SCREEN_CTX, true);
    expect(afterAllClear.draft).toEqual(normalizeFilterState({ query: "dune" }));
  });

  test("genres lay out in 2-3 columns on wide panels and 1 column on narrow or plain", () => {
    const groups = groupsForPanel(normalizeFilterState({}), SCREEN_CTX);
    const genreGroup = groups.find((group) => group.key === "genres")!;
    expect(choiceGridColumns(genreGroup, 59, true, false)).toBe(2);
    expect(choiceGridColumns(genreGroup, 83, true, false)).toBe(3);
    expect(choiceGridColumns(genreGroup, 59, false, false)).toBe(1);
    expect(choiceGridColumns(genreGroup, 83, true, true)).toBe(1);
  });

  test("grid navigation moves across columns, wraps vertically, and exits left from column 0", () => {
    expect(moveChoiceIndex(0, 7, 3, "right")).toEqual({ index: 1, exitLeft: false });
    expect(moveChoiceIndex(1, 7, 3, "left")).toEqual({ index: 0, exitLeft: false });
    expect(moveChoiceIndex(0, 7, 3, "left")).toEqual({ index: 0, exitLeft: true });
    expect(moveChoiceIndex(0, 7, 3, "down")).toEqual({ index: 3, exitLeft: false });
    expect(moveChoiceIndex(6, 7, 3, "down")).toEqual({ index: 0, exitLeft: false });
    expect(moveChoiceIndex(1, 7, 3, "up")).toEqual({ index: 4, exitLeft: false });
  });

  test("groupSummary and footer reflect current choices in plain words", () => {
    const draft = normalizeFilterState({
      genres: ["action"],
      withoutGenres: ["horror"],
      year: { from: 1990, to: 1999 },
    });
    const groups = groupsForPanel(draft, SCREEN_CTX);
    expect(groupSummary(draft, groups[1]!)).toBe("Action, not Horror");
    expect(groupSummary(draft, groups[2]!)).toBe("1990s");

    const state = {
      ...createFilterPanelState(draft, SCREEN_CTX, true),
      pane: "choices" as const,
      groupIndex: 1,
      choiceIndex: 0, // Action is "on" -> Space will rule out
    };
    const keys = filterPanelKeys({
      state,
      context: SCREEN_CTX,
      wide: true,
      matches: [],
      canSave: true,
    });
    expect(keys.slice(0, 4).map((k) => `${k.key} ${k.label}`)).toEqual([
      "Enter show results",
      "Space rule out",
      "Esc close",
      "Ctrl+S save",
    ]);
  });
});

describe("browse query splitting, merging, and single-word removal", () => {
  test("splits full query for display and merges typed tokens on submit", () => {
    const split = splitBrowseQuery("dune genre:action,-horror year:1990..1999");
    expect(split.text).toBe("dune");
    expect(filterWordsFor(split.filters).map((word) => word.label)).toEqual([
      "Action",
      "not Horror",
      "1990s",
    ]);

    const merged = mergeBrowseQuery("dune rating:8", split.filters);
    expect(merged.hasTypedTokens).toBe(true);
    expect(merged.fullQuery).toBe("dune genre:action,-horror year:1990..1999 rating:8");
  });

  test("removing one genre word leaves other genres intact", () => {
    const state = normalizeFilterState({
      query: "dune",
      genres: ["action"],
      withoutGenres: ["horror"],
    });
    const next = removeFilterWordFromState(state, { key: "genres", label: "not Horror" });
    expect(next.genres).toEqual(["action"]);
    expect(next.withoutGenres).toBeUndefined();
  });

  test("adaptFiltersForLane drops filters unsupported by the target lane and names them", () => {
    const toYoutube = adaptFiltersForLane(
      "dune genre:horror year:1990..1999 origin:ko",
      "youtube",
      { year: 2026, downloads: true },
    );
    expect(toYoutube.query).toBe("dune");
    expect(toYoutube.dropped).toEqual(["Horror", "1990s", "Korean"]);
    expect(toYoutube.notice).toBe("Dropped Horror, 1990s +1 more (not in YouTube)");

    const filtersOnlyToYoutube = adaptFiltersForLane("genre:horror", "youtube", {
      year: 2026,
      downloads: true,
    });
    expect(filtersOnlyToYoutube.query).toBe("");
    expect(filtersOnlyToYoutube.notice).toBe("Dropped Horror (not in YouTube)");

    const toAnime = adaptFiltersForLane("genre:horror,crime origin:ko rating:8", "anime", {
      year: 2026,
      downloads: true,
    });
    expect(toAnime.query).toBe("genre:horror rating:8");
    expect(toAnime.dropped).toEqual(["Crime", "Korean"]);
    expect(toAnime.notice).toBe("Dropped Crime, Korean (not in Anime)");
  });

  test("fitFilterWords fits whole words at 40 cols and reports +N more", () => {
    const words = [
      { key: "type" as const, label: "Films" },
      { key: "genres" as const, label: "Science fiction" },
      { key: "minRating" as const, label: "8 and up" },
      { key: "sort" as const, label: "Best rated first" },
    ];
    const fit = fitFilterWords(words, 36, "   ");
    expect(fit.shown.map((entry) => entry.word.label)).toEqual(["Films", "Science fiction"]);
    expect(fit.hidden).toBe(2);
  });

  test("submitTypedMatch picks the top match or refuses to drop unmatched text", () => {
    const withRange = {
      ...createFilterPanelState(normalizeFilterState({}), SCREEN_CTX, true),
      typed: "1994-1999",
    };
    expect(submitTypedMatch(withRange, SCREEN_CTX)).toEqual({
      kind: "outcome",
      outcome: {
        kind: "apply",
        filterState: normalizeFilterState({ year: { from: 1994, to: 1999 } }),
      },
    });

    const noHit = {
      ...createFilterPanelState(normalizeFilterState({}), SCREEN_CTX, true),
      typed: "zzzzz",
    };
    const decision = submitTypedMatch(noHit, SCREEN_CTX);
    expect(decision.kind).toBe("stay");
    if (decision.kind === "stay") {
      expect(decision.state.notice).toContain('No filter matches "zzzzz"');
    }
  });
});
