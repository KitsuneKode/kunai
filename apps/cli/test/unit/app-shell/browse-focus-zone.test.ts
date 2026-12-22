import { describe, expect, test } from "bun:test";

import {
  browseFocusZoneReducer,
  isBrowseFilterFocused,
  isBrowseListFocused,
  isBrowseQueryFocused,
  isTypedCharacter,
  type BrowseFocusZoneContext,
} from "@/app-shell/browse-focus-zone";

const withResults: BrowseFocusZoneContext = {
  hasResults: true,
  hasFilterBar: true,
};

const nothingLoaded: BrowseFocusZoneContext = {
  hasResults: false,
  hasFilterBar: false,
};

describe("browseFocusZoneReducer", () => {
  test("↓ from query enters list when results exist", () => {
    expect(browseFocusZoneReducer("query", { type: "arrow-down" }, withResults)).toBe("list");
  });

  test("↓ from query stays put with nothing below it", () => {
    expect(browseFocusZoneReducer("query", { type: "arrow-down" }, nothingLoaded)).toBe("query");
  });

  test("↑ at top of list keeps list focus so the shell can wrap to the last row", () => {
    // The list is a closed loop: neither edge exits to the search box. Esc is
    // the only list → query gesture, so ↑ on row 0 must not leak focus out.
    expect(browseFocusZoneReducer("list", { type: "arrow-up" }, withResults)).toBe("list");
  });

  test("↓ at bottom of list keeps list focus so the shell can wrap to the first row", () => {
    expect(browseFocusZoneReducer("list", { type: "arrow-down" }, withResults)).toBe("list");
  });

  test("↑ from query with results enters list zone", () => {
    expect(browseFocusZoneReducer("query", { type: "arrow-up" }, withResults)).toBe("list");
  });

  test("ctrl+f shortcut focuses filter when filter bar is available", () => {
    expect(browseFocusZoneReducer("query", { type: "focus-filter-shortcut" }, withResults)).toBe(
      "filter",
    );
    expect(browseFocusZoneReducer("list", { type: "focus-filter-shortcut" }, withResults)).toBe(
      "filter",
    );
  });

  test("filter shortcut is ignored without a filter bar", () => {
    expect(
      browseFocusZoneReducer(
        "query",
        { type: "focus-filter-shortcut" },
        { ...withResults, hasFilterBar: false },
      ),
    ).toBe("query");
  });

  test("escape steps back from list and filter to query", () => {
    expect(browseFocusZoneReducer("list", { type: "escape" }, withResults)).toBe("query");
    expect(browseFocusZoneReducer("filter", { type: "escape" }, withResults)).toBe("query");
  });

  test("empty results pull focus out of list and filter", () => {
    // BrowseShell skips applying this event while `isCalendarView` — an empty
    // calendar day must keep list focus so the next ↑/↓ is not a dead key.
    expect(browseFocusZoneReducer("list", { type: "results-became-empty" }, withResults)).toBe(
      "query",
    );
    expect(browseFocusZoneReducer("filter", { type: "clear-results" }, withResults)).toBe("query");
  });

  test("↓ from filter enters list when results exist", () => {
    expect(browseFocusZoneReducer("filter", { type: "arrow-down" }, withResults)).toBe("list");
  });

  test("explicit focus helpers respect context gates", () => {
    expect(browseFocusZoneReducer("query", { type: "focus-list" }, nothingLoaded)).toBe("query");
    expect(browseFocusZoneReducer("query", { type: "focus-filter" }, nothingLoaded)).toBe("query");
  });
});

describe("browse focus zone helpers", () => {
  test("maps zones to booleans used by browse-shell", () => {
    expect(isBrowseQueryFocused("query")).toBe(true);
    expect(isBrowseListFocused("list")).toBe(true);
    expect(isBrowseFilterFocused("filter")).toBe(true);
  });

  test("typed text is anything printable, in any script, and never a chord or control byte", () => {
    for (const typed of ["a", "Q", "9", "?", "é", "鬼", "dune"]) {
      expect(isTypedCharacter(typed, {})).toBe(true);
    }
    expect(isTypedCharacter("", {})).toBe(false);
    expect(isTypedCharacter("\x1b", {})).toBe(false);
    expect(isTypedCharacter("d", { ctrl: true })).toBe(false);
    expect(isTypedCharacter("d", { meta: true })).toBe(false);
  });
});
