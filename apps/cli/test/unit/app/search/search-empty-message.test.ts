import { describe, expect, test } from "bun:test";

import { buildSearchEmptyMessage } from "@/app/search/search-empty-message";

describe("an empty search says what to try", () => {
  test("a plain miss names the lane Tab switches to", () => {
    expect(buildSearchEmptyMessage({}, "series")).toBe(
      "Try fewer words, or press Tab to search anime.",
    );
    expect(buildSearchEmptyMessage({}, "anime")).toBe(
      "Try fewer words, or press Tab twice to search series and films.",
    );
  });

  test("a known cause still outranks the lane hint (#464)", () => {
    expect(
      buildSearchEmptyMessage({ providerSearchFailures: [{ providerId: "hianime" }] }, "anime"),
    ).toContain("Search failed (hianime)");
    expect(
      buildSearchEmptyMessage({ diagnosis: { code: "catalog-fallback" } }, "series"),
    ).toContain("TMDB is not answering");
  });
});
