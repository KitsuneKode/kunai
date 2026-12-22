import { describe, expect, test } from "bun:test";

import { formatQueueEntryLabel } from "@/domain/queue/queue-entry-label";

describe("formatQueueEntryLabel", () => {
  test("returns undefined for missing or blank titles", () => {
    expect(formatQueueEntryLabel(null)).toBeUndefined();
    expect(formatQueueEntryLabel(undefined)).toBeUndefined();
    expect(
      formatQueueEntryLabel({ title: "   ", mediaKind: "movie", season: 1, episode: 1 }),
    ).toBeUndefined();
  });

  test("appends canonical position label for episodic items and omits it for movies", () => {
    expect(
      formatQueueEntryLabel({ title: "Frieren", mediaKind: "series", season: 1, episode: 3 }),
    ).toBe("Frieren · S01E03");
    expect(
      formatQueueEntryLabel({ title: "Dune", mediaKind: "movie", season: 1, episode: 1 }),
    ).toBe("Dune");
  });
});
