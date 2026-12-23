import { describe, expect, test } from "bun:test";

import { buildSearchEmptyMessage } from "@/app/search/search-empty-message";

describe("an empty search says why, when it knows", () => {
  test("a plain miss needs no explaining", () => {
    expect(buildSearchEmptyMessage({})).toBeUndefined();
  });

  test("sources that failed are named (#464)", () => {
    expect(
      buildSearchEmptyMessage({
        providerSearchFailures: [{ providerId: "hianime" }, { providerId: "hianime" }],
      }),
    ).toBe("hianime did not answer.");
    expect(buildSearchEmptyMessage({ diagnosis: { code: "catalog-fallback" } })).toContain(
      "TMDB is not answering",
    );
  });

  test("a link Kunai cannot follow says which ones it can", () => {
    const message = buildSearchEmptyMessage({ link: { kind: "unknown", host: "example.com" } });
    expect(message).toContain("example.com");
    expect(message).toContain("IMDb");
    expect(buildSearchEmptyMessage({ link: { kind: "imdb", id: "tt0000001" } })).toContain(
      "Search for the title",
    );
  });
});
