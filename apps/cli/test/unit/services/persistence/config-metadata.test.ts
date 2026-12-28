import { describe, expect, test } from "bun:test";

import { CONFIG_METADATA } from "@/services/persistence/config-metadata";

describe("config metadata", () => {
  test("keeps metadata ids unique and stable", () => {
    const ids = CONFIG_METADATA.map((entry) => entry.key);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).toContain("footerHints");
    expect(ids).toContain("downloadsEnabled");
    expect(ids).toContain("powerSaverMode");
  });
});
