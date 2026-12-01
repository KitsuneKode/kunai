import { expect, test } from "bun:test";

import { applySettingsToRuntime } from "@/app/bootstrap/apply-settings-to-runtime";
import type { KitsuneConfig } from "@/services/persistence/ConfigService";
import { ConfigServiceImpl } from "@/services/persistence/ConfigServiceImpl";

import { createIsolatedContainer } from "../../integration/helpers/isolated-container";

test("a theme-only settings save notifies design-theme subscribers so the shell can repaint", async () => {
  const config = await ConfigServiceImpl.load({
    load: async () => ({}),
    save: async (_config: KitsuneConfig) => {},
    reset: async () => {},
  });
  const isolated = await createIsolatedContainer("theme-repaint");
  try {
    const container = { ...isolated.container, config };
    const { subscribeDesignTheme, getDesignThemeName } = await import("@kunai/design");
    let notifications = 0;
    const unsubscribe = subscribeDesignTheme(() => {
      notifications++;
    });
    try {
      // Theme is the only changed key: every provider/profile dispatch this
      // apply emits is a no-op the deep-equal bailout now suppresses. The
      // in-place token mutation must carry its own signal or no frame ever
      // learns the palette changed.
      await applySettingsToRuntime({
        container,
        next: { ...config.getRaw(), theme: "nord" },
      });
    } finally {
      unsubscribe();
    }

    expect(notifications).toBe(1);
    expect(getDesignThemeName()).toBe("nord");
  } finally {
    isolated.dispose();
  }
});

test("an unchanged settings save still commits no session frame", async () => {
  const config = await ConfigServiceImpl.load({
    load: async () => ({}),
    save: async (_config: KitsuneConfig) => {},
    reset: async () => {},
  });
  const isolated = await createIsolatedContainer("theme-repaint-idle");
  try {
    const container = { ...isolated.container, config };
    const { stateManager } = container;
    // A first apply converges any constructor-default drift (profiles, lane
    // providers) onto the persisted config, the same way boot initialize does.
    await applySettingsToRuntime({ container, next: { ...config.getRaw() } });
    const before = stateManager.getState();
    await applySettingsToRuntime({ container, next: { ...config.getRaw() } });
    expect(stateManager.getState()).toBe(before);
  } finally {
    isolated.dispose();
  }
});
