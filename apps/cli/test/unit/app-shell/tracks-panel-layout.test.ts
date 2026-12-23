import { describe, expect, test } from "bun:test";

import {
  compactTrackDetail,
  compactTrackFailureReason,
  disambiguateSubtitleLabels,
} from "@/app-shell/tracks-panel-layout";

describe("compactTrackFailureReason", () => {
  test("says why in a few plain words", () => {
    expect(compactTrackFailureReason("Source timed out during resolve — try another mirror.")).toBe(
      "took too long",
    );
    expect(compactTrackFailureReason("Network offline")).toBe("no connection");
    expect(compactTrackFailureReason("No playable stream was exposed for this source.")).toBe(
      "had no stream",
    );
    expect(compactTrackFailureReason(undefined)).toBe("didn't work");
  });
});

describe("disambiguateSubtitleLabels", () => {
  test("leaves unique labels alone", () => {
    expect(disambiguateSubtitleLabels([{ label: "English" }, { label: "Spanish" }])).toEqual([
      "English",
      "Spanish",
    ]);
  });

  test("numbers repeats so every row has its own identity", () => {
    // A merged list routinely carries several tracks under one language name.
    // Rendered identically, picking one is guesswork.
    expect(
      disambiguateSubtitleLabels([
        { label: "English" },
        { label: "English" },
        { label: "French" },
        { label: "English" },
      ]),
    ).toEqual(["English #1", "English #2", "French", "English #3"]);
  });

  test("puts the ordinal ahead of the release detail", () => {
    // Chips truncate from the right, so a discriminator behind a long release
    // string is the first thing cut — leaving the rows indistinguishable again.
    const [first, second] = disambiguateSubtitleLabels([
      { label: "English", detail: "Bytes.1080p.WEB-DL" },
      { label: "English", detail: "RARBG.720p.BluRay" },
    ]);

    expect(first?.startsWith("English #1")).toBe(true);
    expect(second?.startsWith("English #2")).toBe(true);
    expect(first).toContain("Bytes.1080p.WEB-DL");
  });

  test("ignores a detail that only repeats the label", () => {
    expect(
      disambiguateSubtitleLabels([
        { label: "English", detail: "English" },
        { label: "English", detail: "English" },
      ]),
    ).toEqual(["English #1", "English #2"]);
  });
});

test("a row keeps the facts and drops the plumbing", () => {
  expect(compactTrackDetail("host cdn-3 · 🇯🇵 Japanese audio · 1080p · 1080p")).toBe(
    "Japanese audio, 1080p",
  );
  expect(compactTrackDetail("host cdn-3")).toBeUndefined();
});
