import { describe, expect, test } from "bun:test";

import {
  browseResultStatusLine,
  filterBrowseOptionsByResultFilter,
} from "@/app-shell/browse-preview-rail";
import type { BrowseShellOption } from "@/app-shell/types";

describe("browseResultStatusLine", () => {
  test("keeps subtitle as the single count line when not filtering", () => {
    expect(
      browseResultStatusLine({
        resultSubtitle: "6 results · AllAnime",
        resultFilter: "",
        displayCount: 6,
        totalCount: 6,
      }),
    ).toEqual({ primary: "6 results · AllAnime" });
  });

  test("shows a filtered count on the right without repeating the headline count", () => {
    expect(
      browseResultStatusLine({
        resultSubtitle: "6 results · AllAnime",
        resultFilter: "demon",
        displayCount: 2,
        totalCount: 6,
      }),
    ).toEqual({
      primary: "6 results · AllAnime",
      secondary: "2 of 6 shown",
    });
  });
});

describe("filterBrowseOptionsByResultFilter", () => {
  test("narrows visible rows without mutating the source list", () => {
    const options: BrowseShellOption<string>[] = [
      { value: "1", label: "Frieren", previewTitle: "Frieren" },
      { value: "2", label: "Chainsaw Man", previewTitle: "Chainsaw Man" },
    ];
    const filtered = filterBrowseOptionsByResultFilter(options, "frieren");
    expect(filtered).toHaveLength(1);
    expect(options).toHaveLength(2);
  });
});
