import { describe, expect, test } from "bun:test";

import type { BrowseShellOption } from "@/app-shell/types";
import { buildBrowseInitialResults } from "@/app/search/browse-initial-results";

const OPTIONS: readonly BrowseShellOption<string>[] = [
  {
    value: "movie",
    label: "A Movie",
    previewMeta: ["Film", "2024"],
    localFilterFacts: { mediaType: "movie" },
  },
  {
    value: "series",
    label: "A Series",
    previewMeta: ["Series", "2024"],
    localFilterFacts: { mediaType: "series" },
  },
];

describe("buildBrowseInitialResults", () => {
  test("passes results through untouched when the query has no structured filters", () => {
    const result = buildBrowseInitialResults({ options: OPTIONS, query: "dune" });
    expect(result.options.map((o) => o.value)).toEqual(["movie", "series"]);
    expect(result.subtitleSuffix).toBe("");
    expect(result.activeBadges).toEqual([]);
  });

  test("applies the same local narrowing that interactive Enter search uses", () => {
    const result = buildBrowseInitialResults({
      options: OPTIONS,
      query: "dune type:movie",
    });
    // Bootstrap / -S must narrow identically to Enter — only the movie survives.
    expect(result.options.map((o) => o.value)).toEqual(["movie"]);
    expect(result.activeBadges).toEqual(["Films"]);
  });

  test("preserves upstream/unsupported evidence badges from the search response", () => {
    const result = buildBrowseInitialResults({
      options: OPTIONS,
      query: "dune type:movie genre:drama watched:watching",
      evidence: { upstream: ["genres"], local: [], unsupported: ["watched"] },
    });
    expect(result.activeBadges).toContain("Drama");
    expect(result.activeBadges).toContain("Started ignored");
    expect(result.subtitleSuffix).toStartWith(", ");
  });
});

test("a numbered pick sees only the downloaded rows even when preview facts are sparse", async () => {
  const { runBrowseSearch } = await import("@/app/search/browse-search");
  const results = ["a", "b"].map((id) => ({
    id,
    title: id,
    type: "movie" as const,
    year: "",
    overview: "",
    posterPath: null,
  }));
  const answer = await runBrowseSearch({
    typed: "title type:movie downloaded:true rating:8",
    mode: "series",
    intent: {
      mode: "series",
      query: "title",
      sort: "relevance",
      filters: { downloaded: true, type: "movie", minRating: 8 },
    },
    signal: new AbortController().signal,
    launch: () => {},
    container: {
      config: { youtubeMetadata: {} },
      stateManager: { getState: () => ({ mode: "series", provider: "tmdb" }) },
      queueService: { getAll: () => [] },
      historyRepository: { listLatestByTitle: () => [] },
      followedTitleRepository: { get: () => null },
      resultEnrichmentService: {
        enrichResults: async () =>
          new Map([["movie:b", { badges: [{ label: "downloaded", tone: "success" }] }]]),
      },
    } as unknown as Parameters<typeof runBrowseSearch>[0]["container"],
    searchTitles: async () => ({
      results,
      resolvedLane: "series",
      sourceId: "tmdb",
      sourceName: "TMDB",
      strategy: "registry",
      evidence: { upstream: ["type", "minRating"], local: [], unsupported: ["downloaded"] },
    }),
  });
  expect(answer.results.map((row) => row.id)).toEqual(["b"]);
  expect(answer.evidence.local).toEqual(["downloaded"]);
  expect(answer.evidence.unsupported).toEqual([]);
});
