import { describe, expect, test } from "bun:test";

import { loadProductionProviderModules } from "@/container/bootstrap-providers";
import { createProviderPrioritySnapshot } from "@/services/providers/provider-priority";
import { DEFAULT_CONFIG } from "@kunai/config";

import { MPV_PLAYBACK_FIXTURES } from "../../live/mpv-playback-fixtures";
import { PRODUCTION_PROVIDER_MATRIX } from "../../live/provider-matrix-entries";

describe("provider matrix roster coverage", () => {
  test("decode fixtures cover exactly the current matrix", () => {
    expect([...MPV_PLAYBACK_FIXTURES.keys()].sort()).toEqual(
      PRODUCTION_PROVIDER_MATRIX.map((row) => row.provider).sort(),
    );
    for (const row of PRODUCTION_PROVIDER_MATRIX) {
      const fixture = MPV_PLAYBACK_FIXTURES.get(row.provider);
      expect(fixture?.mode).toBe(row.media === "movie" ? "series" : row.media);
      if (row.media === "anime") expect(fixture?.episode).toBeGreaterThan(0);
    }
  });

  test("every matrix row has a reachability command and a playback decode command", () => {
    for (const entry of PRODUCTION_PROVIDER_MATRIX) {
      expect(entry.command[0]).toBe("bun");
      expect(entry.playbackCommand[0]).toBe("bun");
      expect(entry.playbackCommand).toContain("test/live/mpv-playback.smoke.ts");
      expect(entry.playbackCommand).toContain(entry.provider);
    }
  });

  test("only the focused HiAnime smoke covers both audio preferences", () => {
    const row = PRODUCTION_PROVIDER_MATRIX.find((entry) => entry.provider === "hianime");
    expect(row?.fixture).toBe("Naruto E01 sub+dub");
    expect(row?.playbackFixture).toBe("Naruto E01 (one configured audio preference)");
  });

  test("matrix lanes stay inside the provider manifest media kinds", async () => {
    const modules = await loadProductionProviderModules(
      createProviderPrioritySnapshot(DEFAULT_CONFIG),
    );
    const byId = new Map<string, (typeof modules)[number]>(
      modules.map((module) => [module.providerId, module]),
    );

    for (const entry of PRODUCTION_PROVIDER_MATRIX) {
      const module = byId.get(entry.provider);
      expect(module, `${entry.provider} is registered`).toBeDefined();
      const kinds = module?.manifest.mediaKinds ?? [];
      if (entry.media === "youtube") {
        expect(kinds).toContain("video");
      } else {
        expect(kinds).toContain(entry.media);
      }
    }
  });
});
