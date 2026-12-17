import { describe, expect, test } from "bun:test";

import {
  getSeededEpisodeMetadata,
  seedEpisodeMetadataFromProvider,
} from "../src/shared/anime-metadata";

describe("anime episode metadata cache bounds", () => {
  test("seededMetadataCache stays bounded under long-session title floods", () => {
    const prefix = `miruro:flood-test-${Date.now()}`;
    for (let i = 0; i < 400; i += 1) {
      seedEpisodeMetadataFromProvider(`${prefix}:${i}`, [
        { number: 1, title: `Episode 1 of ${i}`, source: "miruro" },
      ]);
    }
    // Earliest entries were evicted once the 256-entry ceiling was reached.
    expect(getSeededEpisodeMetadata(`${prefix}:0`)).toBeNull();
    expect(getSeededEpisodeMetadata(`${prefix}:100`)).toBeNull();
    // Most recent entries remain hot.
    expect(getSeededEpisodeMetadata(`${prefix}:399`)?.get(1)?.title).toBe("Episode 1 of 399");
  });
});
