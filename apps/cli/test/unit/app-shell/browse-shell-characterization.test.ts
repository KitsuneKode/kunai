import { describe, expect, test } from "bun:test";

import {
  browseSearchReducer,
  createInitialBrowseSearchState,
} from "@/app-shell/browse-search-state";

describe("browse-shell characterization", () => {
  test("submit-query resets selection and clears details", () => {
    const next = browseSearchReducer(
      {
        ...createInitialBrowseSearchState(),
        selectedIndex: 3,
        detailsOpen: true,
        detailsScroll: 2,
      },
      { type: "submit-query", submittedQuery: "frieren" },
    );

    expect(next.submittedQuery).toBe("frieren");
    expect(next.selectedIndex).toBe(0);
    expect(next.detailsOpen).toBe(false);
    expect(next.detailsScroll).toBe(0);
  });
});
