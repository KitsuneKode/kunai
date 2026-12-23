import { describe, expect, test } from "bun:test";

import {
  describeProviderHedgeDetail,
  describeProviderResolveAttemptDetail,
  describeProviderResolveAttemptNote,
  describeProviderResolveProviderNote,
} from "@/domain/playback/provider-resolve-copy";

describe("provider resolve copy", () => {
  test("does not talk about skipping retries on the first attempt", () => {
    expect(
      describeProviderResolveAttemptDetail({
        providerName: "VidKing",
        attempt: 1,
        maxAttempts: 3,
      }),
    ).toBe("Trying VidKing (1/3)");

    expect(describeProviderResolveAttemptNote({ attempt: 1, maxAttempts: 3 })).toBe(
      "Kunai retries once more before it changes source.",
    );
  });

  test("only offers skipping remaining retries once a retry is actually active", () => {
    expect(describeProviderResolveAttemptNote({ attempt: 2, maxAttempts: 3 })).toBe(
      "Shift+F skips to the next source.",
    );
    expect(describeProviderResolveAttemptNote({ attempt: 3, maxAttempts: 3 })).toBe(
      "Last try here before Kunai changes source.",
    );
  });

  test("uses provider-level copy before attempt details arrive", () => {
    expect(describeProviderResolveProviderNote(false)).toBe(
      "Kunai retries here before it changes source.",
    );
    expect(describeProviderResolveProviderNote(true)).toBe("Trying the next source.");
  });

  test("names the parallel provider when hedging starts", () => {
    // The detail slot must move off the previous fallback sentence once a
    // hedged provider becomes the live attempt — otherwise the screen says
    // "trying Y" while the provider line already says the hedged provider.
    expect(describeProviderHedgeDetail({ toProviderName: "VidLink" })).toBe(
      "Trying VidLink in parallel",
    );
  });
});
