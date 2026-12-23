import { describe, expect, test } from "bun:test";

import { resolveBrowseDestinationLabel } from "@/app-shell/browse-destination";

describe("resolveBrowseDestinationLabel", () => {
  test("prefers Search when the query box has text", () => {
    expect(
      resolveBrowseDestinationLabel({
        query: "Breaking Bad",
        resultSubtitle: "12 trending · TMDB",
        hasResults: true,
        searchState: "ready",
      }),
    ).toBe("Search");
  });

  test("maps discovery subtitles to Trending / Recommendations / Surprise / Random", () => {
    expect(
      resolveBrowseDestinationLabel({
        query: "",
        resultSubtitle: "12 trending · TMDB",
        hasResults: true,
        searchState: "ready",
      }),
    ).toBe("Trending");
    expect(
      resolveBrowseDestinationLabel({
        query: "",
        resultSubtitle: "8 recommendation picks · loaded",
        hasResults: true,
        searchState: "ready",
      }),
    ).toBe("Recommendations");
    expect(
      resolveBrowseDestinationLabel({
        query: "",
        resultSubtitle: "1 surprise pick · /surprise to spin again",
        hasResults: true,
        searchState: "ready",
      }),
    ).toBe("Surprise");
    expect(
      resolveBrowseDestinationLabel({
        query: "",
        resultSubtitle: "6 random picks · /random to reshuffle",
        hasResults: true,
        searchState: "ready",
      }),
    ).toBe("Random");
  });

  test("uses loading emptyMessage hints before results land", () => {
    expect(
      resolveBrowseDestinationLabel({
        query: "",
        resultSubtitle: "",
        emptyMessage: "Loading recommendations…",
        hasResults: false,
        searchState: "loading",
      }),
    ).toBe("Recommendations");
    expect(
      resolveBrowseDestinationLabel({
        query: "",
        resultSubtitle: "",
        emptyMessage: "Loading trending…",
        hasResults: false,
        searchState: "loading",
      }),
    ).toBe("Trending");
  });

  test("idle home tip mentioning /trending stays Browse", () => {
    expect(
      resolveBrowseDestinationLabel({
        query: "",
        resultSubtitle: "",
        emptyMessage: "Search for a title, or type /trending to see what's popular",
        hasResults: false,
        searchState: "idle",
      }),
    ).toBe("Browse");
    expect(
      resolveBrowseDestinationLabel({
        query: "",
        resultSubtitle: "",
        emptyMessage: "Search for a title, or type /trending to see what's popular",
        hasResults: true,
        searchState: "ready",
      }),
    ).toBe("Browse");
  });
});
