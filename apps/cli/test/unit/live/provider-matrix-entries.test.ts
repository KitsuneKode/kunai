import { describe, expect, test } from "bun:test";

import { loadProductionProviderModules } from "@/container/bootstrap-providers";
import { createProviderPrioritySnapshot } from "@/services/providers/provider-priority";
import { DEFAULT_CONFIG } from "@kunai/config";

import { PROVIDER_MATRIX_ENTRIES } from "../../live/provider-matrix-entries";

describe("provider matrix roster coverage", () => {
  test("the matrix covers exactly the production provider roster", async () => {
    const modules = await loadProductionProviderModules(
      createProviderPrioritySnapshot(DEFAULT_CONFIG),
    );

    expect(PROVIDER_MATRIX_ENTRIES.map((entry) => entry.provider).sort()).toEqual(
      modules.map((module) => module.providerId).sort(),
    );
  });

  test("every matrix row has a reachability command and a playback decode command", () => {
    for (const entry of PROVIDER_MATRIX_ENTRIES) {
      expect(entry.command[0]).toBe("bun");
      expect(entry.playbackCommand[0]).toBe("bun");
      expect(entry.playbackCommand).toContain("test/live/mpv-playback.smoke.ts");
      expect(entry.playbackCommand).toContain(entry.provider);
    }
  });

  test("matrix lanes stay inside the provider manifest media kinds", async () => {
    const modules = await loadProductionProviderModules(
      createProviderPrioritySnapshot(DEFAULT_CONFIG),
    );
    const byId = new Map<string, (typeof modules)[number]>(
      modules.map((module) => [module.providerId, module]),
    );

    for (const entry of PROVIDER_MATRIX_ENTRIES) {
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
