import { expect, test } from "bun:test";

import { applySettingsToRuntime } from "@/app/bootstrap/apply-settings-to-runtime";

import { createIsolatedContainer } from "../../integration/helpers/isolated-container";

test("audio only, on or off, drops streams saved the other way", async () => {
  const isolated = await createIsolatedContainer("audio-only");
  try {
    const { cacheStore, config } = isolated.container;
    const save = () =>
      cacheStore.set("youtube:a", {
        url: "https://www.youtube.com/watch?v=jNQXAC9IVRw",
        headers: {},
        timestamp: Date.now(),
      });
    for (const audioOnly of [true, false]) {
      await save();
      await applySettingsToRuntime({
        container: isolated.container,
        next: { youtubeMetadata: { ...config.getRaw().youtubeMetadata, dearrow: audioOnly } },
      });
      expect(await cacheStore.get("youtube:a")).not.toBeNull();
      await applySettingsToRuntime({
        container: isolated.container,
        next: { youtubeMetadata: { ...config.getRaw().youtubeMetadata, audioOnly } },
      });
      expect(await cacheStore.get("youtube:a")).toBeNull();
    }
  } finally {
    isolated.dispose();
  }
});
