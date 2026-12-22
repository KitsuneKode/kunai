import { describe, expect, test } from "bun:test";

import {
  browseEmptyDetail,
  noResultsTitle,
  picksFocusZone,
  STARTUP_EMPTY_TITLE,
} from "@/app-shell/browse-first-run-ui";

describe("first-run Browse", () => {
  test("picks that loaded on their own never take the search field", () => {
    expect(picksFocusZone(12, true)).toBe("query");
    // The reverse: picks the user asked for own the list, as before.
    expect(picksFocusZone(12, false)).toBe("list");
    expect(picksFocusZone(0, false)).toBe("query");
  });

  test("an empty answer names the lane that was searched", () => {
    expect(noResultsTitle("frieren", "series")).toBe("No match for “frieren” in series & films");
    expect(noResultsTitle("dune", "anime")).toBe("No match for “dune” in anime");
  });

  test("picks that never arrived say what to do without claiming a cause", () => {
    expect(browseEmptyDetail(STARTUP_EMPTY_TITLE)).toBe(
      "Type a title to search. If you are offline, reconnect and run /discover.",
    );
    expect(browseEmptyDetail("anything else")).toBeUndefined();
  });
});
