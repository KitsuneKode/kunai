import { expect, test } from "bun:test";

import { buildSettingsPage, listSettingsSectionLabels } from "@/app-shell/settings/build-page";
import { handleSettingsKey } from "@/app-shell/settings/controller";
import { firstSelectableRowIndex, moveSelectedIndex } from "@/app-shell/settings/navigation";
import { handleSettingsPointer } from "@/app-shell/settings/pointer";
import { createSettingsUiState } from "@/app-shell/settings/state";
import type { KitsuneConfig } from "@/services/persistence/ConfigService";
import { DEFAULT_CONFIG } from "@/services/persistence/ConfigStore";
import { SHIPPED_ANILIST_REDIRECT_URI } from "@/services/sync/auth-contract";
import type { Key } from "ink";

import { createContainerFixture } from "../support/container-fixture";

function inkKey(partial: Partial<Key>): Key {
  return partial as Key;
}

function baseConfig(): KitsuneConfig {
  return {
    ...DEFAULT_CONFIG,
    providerRelay: {
      ...DEFAULT_CONFIG.providerRelay,
      enabled: true,
      baseUrl: "https://relay.example.com",
      token: "",
    },
  };
}

function mockRegistryCtx(config: KitsuneConfig) {
  const { container } = createContainerFixture();
  return {
    config,
    presenceSnapshot: null,
    seriesProviderOptions: [],
    animeProviderOptions: [],
    youtubeProviderOptions: [],
    sync: {
      adapters: [],
      authAvailability: {
        anilist: {
          available: true as const,
          redirectUri: SHIPPED_ANILIST_REDIRECT_URI,
          clientIdSource: "shipped-default" as const,
        },
        tmdb: { available: true as const, apiKeySource: "shipped-fallback" as const },
      },
      status: {
        connected: 0,
        pending: 0,
        needsReauth: 0,
        deadLettered: 0,
        health: "disconnected" as const,
      },
    },
    container,
  };
}

function rowIndexFor(page: ReturnType<typeof buildSettingsPage>, id: string): number {
  return Math.max(
    0,
    page.rows.findIndex((row) => row.def.id === id),
  );
}

test("KUNAI_PLAIN shows the effective plain-mode switch and refuses the toggle", () => {
  const saved = process.env.KUNAI_PLAIN;
  const terminal = process.env.TERM;
  const screenReader = process.env.INK_SCREEN_READER;
  process.env.TERM = "xterm-256color";
  process.env.INK_SCREEN_READER = "false";
  try {
    const cases = [
      { env: "1", stored: false, shown: "on" },
      { env: "0", stored: true, shown: "off" },
    ] as const;
    for (const { env, stored, shown } of cases) {
      process.env.KUNAI_PLAIN = env;
      const draft = { ...baseConfig(), plainMode: stored };
      const registryCtx = mockRegistryCtx(draft);
      const section = listSettingsSectionLabels(registryCtx).indexOf("General");
      const page = buildSettingsPage(registryCtx, { activeSectionIndex: section });
      const row = page.rows.find((entry) => entry.def.id === "plainMode");
      expect(row?.valueSummary, `KUNAI_PLAIN=${env}`).toBe(shown);
      expect(row?.envBadge).toBe("env");
      expect(row?.disabledReason).toBe("Unset KUNAI_PLAIN to change this.");
      const state = {
        ...createSettingsUiState(draft),
        activeSectionIndex: section,
        selectedIndex: rowIndexFor(page, "plainMode"),
      };
      const result = handleSettingsKey("", inkKey({ return: true }), state, {
        container: registryCtx.container,
        registryCtx,
      });
      expect(result.handled).toBe(true);
      expect(result.state.draft.plainMode).toBe(stored);
      expect(result.persist).toBeUndefined();
      expect(result.state.error).toBe("Set by KUNAI_PLAIN; unset it to change here");
    }
  } finally {
    if (saved === undefined) delete process.env.KUNAI_PLAIN;
    else process.env.KUNAI_PLAIN = saved;
    if (terminal === undefined) delete process.env.TERM;
    else process.env.TERM = terminal;
    if (screenReader === undefined) delete process.env.INK_SCREEN_READER;
    else process.env.INK_SCREEN_READER = screenReader;
  }
});

test("a terminal-imposed plain mode preserves the draft through keyboard and pointer activation", () => {
  const previous = process.env.TERM;
  process.env.TERM = "dumb";
  try {
    const draft = { ...baseConfig(), plainMode: true };
    const registryCtx = mockRegistryCtx(draft);
    const ctx = { container: registryCtx.container, registryCtx };
    const section = listSettingsSectionLabels(registryCtx).indexOf("General");
    const page = buildSettingsPage(registryCtx, { activeSectionIndex: section });
    const state = {
      ...createSettingsUiState(draft),
      activeSectionIndex: section,
      selectedIndex: rowIndexFor(page, "plainMode"),
    };
    const row = page.rows[state.selectedIndex];
    expect(row?.disabledReason).toBe("The terminal requires plain output for this session.");
    for (const result of [
      handleSettingsKey("", inkKey({ return: true }), state, ctx),
      handleSettingsPointer({ type: "row", id: "plainMode" }, state, ctx),
    ]) {
      expect(result.handled).toBe(true);
      expect(result.state.draft).toBe(state.draft);
      expect(result.persist).toBeUndefined();
    }
  } finally {
    if (previous === undefined) delete process.env.TERM;
    else process.env.TERM = previous;
  }
});

test("Enter on relay URL enters dedicated input mode instead of submenu", () => {
  const draft = baseConfig();
  const registryCtx = mockRegistryCtx(draft);
  const sourcesSectionIndex = listSettingsSectionLabels(registryCtx).indexOf("Sources");
  const page = buildSettingsPage(registryCtx, { activeSectionIndex: sourcesSectionIndex });
  const state = {
    ...createSettingsUiState(draft),
    activeSectionIndex: sourcesSectionIndex,
    selectedIndex: rowIndexFor(page, "providerRelayBaseUrl"),
  };

  const result = handleSettingsKey("", inkKey({ return: true }), state, {
    container: createContainerFixture().container,
    registryCtx,
  });

  expect(result.handled).toBe(true);
  expect(result.state.inputMode.active).toBe(true);
  if (!result.state.inputMode.active) return;
  expect(result.state.inputMode.settingId).toBe("providerRelayBaseUrl");
  expect(result.state.inputMode.buffer).toBe("https://relay.example.com");
  expect(result.state.submenuId).toBeNull();
});

test("Esc in relay URL input mode restores seed and exits input mode", () => {
  const draft = baseConfig();
  const registryCtx = mockRegistryCtx(draft);
  let state = createSettingsUiState(draft);
  state = {
    ...state,
    inputMode: {
      active: true,
      settingId: "providerRelayBaseUrl",
      seed: "https://relay.example.com",
      buffer: "https://changed.example.com",
    },
  };

  const result = handleSettingsKey("", inkKey({ escape: true }), state, {
    container: createContainerFixture().container,
    registryCtx,
  });

  expect(result.state.inputMode.active).toBe(false);
  expect(result.state.draft.providerRelay.baseUrl).toBe("https://relay.example.com");
});

test("Enter with invalid relay URL keeps input mode and sets error", () => {
  const draft = baseConfig();
  const registryCtx = mockRegistryCtx(draft);
  const state = {
    ...createSettingsUiState(draft),
    inputMode: {
      active: true,
      settingId: "providerRelayBaseUrl",
      seed: "",
      buffer: "http://unsafe.example.com",
    },
  };

  const result = handleSettingsKey("", inkKey({ return: true }), state, {
    container: createContainerFixture().container,
    registryCtx,
  });

  expect(result.state.inputMode.active).toBe(true);
  expect(result.state.error).toContain("safe https://");
});

test("Enter with valid relay URL commits and exits input mode", () => {
  const draft = {
    ...baseConfig(),
    providerRelay: { ...baseConfig().providerRelay, baseUrl: "" },
  };
  const registryCtx = mockRegistryCtx(draft);
  const state = {
    ...createSettingsUiState(draft),
    inputMode: {
      active: true,
      settingId: "providerRelayBaseUrl",
      seed: "",
      buffer: "https://relay-server-two.vercel.app",
    },
  };

  const result = handleSettingsKey("", inkKey({ return: true }), state, {
    container: createContainerFixture().container,
    registryCtx,
  });

  expect(result.state.inputMode.active).toBe(false);
  expect(result.state.draft.providerRelay.baseUrl).toBe("https://relay-server-two.vercel.app");
  expect(result.persist).toBe("immediate");
});

test("pasted text chunks append to relay URL input mode", () => {
  const draft = {
    ...baseConfig(),
    providerRelay: { ...baseConfig().providerRelay, baseUrl: "" },
  };
  const registryCtx = mockRegistryCtx(draft);
  const state = {
    ...createSettingsUiState(draft),
    inputMode: {
      active: true,
      settingId: "providerRelayBaseUrl",
      seed: "",
      buffer: "",
    },
  };

  const result = handleSettingsKey(
    "\u001b[200~https://relay-server-two.vercel.app\u001b[201~",
    inkKey({}),
    state,
    {
      container: createContainerFixture().container,
      registryCtx,
    },
  );

  expect(result.state.inputMode.active).toBe(true);
  if (!result.state.inputMode.active) return;
  expect(result.state.inputMode.buffer).toBe("https://relay-server-two.vercel.app");
});

test("typing on main list before Enter on text row preserves search query when entering input mode", () => {
  const draft = {
    ...baseConfig(),
    providerRelay: { ...baseConfig().providerRelay, baseUrl: "" },
  };
  const registryCtx = mockRegistryCtx(draft);
  const page = buildSettingsPage(registryCtx, { searchQuery: "relay" });
  const state = {
    ...createSettingsUiState(draft),
    searchQuery: "relay",
    selectedIndex: rowIndexFor(page, "providerRelayBaseUrl"),
  };

  const opened = handleSettingsKey("", inkKey({ return: true }), state, {
    container: createContainerFixture().container,
    registryCtx,
  });
  expect(opened.state.inputMode.active).toBe(true);
  if (!opened.state.inputMode.active) return;
  expect(opened.state.searchQuery).toBe("relay");
});

test("Esc on dirty main settings closes without reverting immediate-applied draft", () => {
  const snapshot = baseConfig();
  const draft = {
    ...snapshot,
    showMemory: !snapshot.showMemory,
  };
  const registryCtx = mockRegistryCtx(draft);
  const state = {
    ...createSettingsUiState(snapshot),
    draft,
  };

  const result = handleSettingsKey("", inkKey({ escape: true }), state, {
    container: createContainerFixture().container,
    registryCtx,
  });

  expect(result.handled).toBe(true);
  expect(result.closeOverlay).toBe(true);
  expect(result.state.draft.showMemory).toBe(draft.showMemory);
});

test("`/` focuses the settings filter without becoming filter text", () => {
  const draft = baseConfig();
  const registryCtx = mockRegistryCtx(draft);
  const state = createSettingsUiState(draft);

  const result = handleSettingsKey("/", inkKey({}), state, {
    container: createContainerFixture().container,
    registryCtx,
  });

  expect(result.handled).toBe(true);
  expect(result.state.searchFocused).toBe(true);
  expect(result.state.searchQuery).toBe("");
});

test("typing on the main list does not enter search — filter requires `/` first", () => {
  const draft = baseConfig();
  const registryCtx = mockRegistryCtx(draft);
  const state = createSettingsUiState(draft);

  const typed = handleSettingsKey("r", inkKey({}), state, {
    container: createContainerFixture().container,
    registryCtx,
  });
  expect(typed.handled).toBe(false);
  expect(typed.state.searchQuery).toBe("");

  const focused = handleSettingsKey("/", inkKey({}), state, {
    container: createContainerFixture().container,
    registryCtx,
  });
  const afterType = handleSettingsKey("r", inkKey({}), focused.state, {
    container: createContainerFixture().container,
    registryCtx,
  });
  expect(afterType.state.searchQuery).toBe("r");
});

test("`?` and `j`/`k` keys reach navigation instead of the filter", () => {
  const draft = baseConfig();
  const registryCtx = mockRegistryCtx(draft);
  const state = createSettingsUiState(draft);

  const help = handleSettingsKey("?", inkKey({}), state, {
    container: createContainerFixture().container,
    registryCtx,
  });
  expect(help.handled).toBe(false);
  expect(help.state.searchQuery).toBe("");

  const page = buildSettingsPage(registryCtx, {});
  const down = handleSettingsKey("j", inkKey({}), state, {
    container: createContainerFixture().container,
    registryCtx,
  });
  expect(down.handled).toBe(true);
  // `j` moves to the next *selectable* row; sub-headings are skipped.
  expect(down.state.selectedIndex).toBe(moveSelectedIndex(page, state.selectedIndex, 1));
  expect(down.state.selectedIndex).toBeGreaterThan(state.selectedIndex);
  expect(down.state.searchQuery).toBe("");
});

test("Esc while filtering clears the filter before the overlay closes", () => {
  const draft = baseConfig();
  const registryCtx = mockRegistryCtx(draft);
  const state = {
    ...createSettingsUiState(draft),
    searchFocused: true,
    searchQuery: "relay",
  };

  const first = handleSettingsKey("", inkKey({ escape: true }), state, {
    container: createContainerFixture().container,
    registryCtx,
  });
  expect(first.closeOverlay).toBeUndefined();
  expect(first.state.searchQuery).toBe("");
  expect(first.state.searchFocused).toBe(false);

  const second = handleSettingsKey("", inkKey({ escape: true }), first.state, {
    container: createContainerFixture().container,
    registryCtx,
  });
  expect(second.closeOverlay).toBe(true);
});

test("Enter while filtering keeps the applied filter and leaves the field", () => {
  const draft = baseConfig();
  const registryCtx = mockRegistryCtx(draft);
  const state = {
    ...createSettingsUiState(draft),
    searchFocused: true,
    searchQuery: "relay",
  };

  const result = handleSettingsKey("", inkKey({ return: true }), state, {
    container: createContainerFixture().container,
    registryCtx,
  });
  expect(result.state.searchFocused).toBe(false);
  expect(result.state.searchQuery).toBe("relay");
});

test("single-provider YouTube keeps mode settings but hides provider controls", () => {
  const config = baseConfig();
  const ctx = {
    ...mockRegistryCtx(config),
    youtubeProviderOptions: [{ value: "youtube", label: "YouTube" }],
  };
  const page = buildSettingsPage(ctx, { searchQuery: "provider" });
  expect(page.rowById.has("youtubeProvider")).toBe(false);
  expect(page.rowById.has("youtubeProviderPriority")).toBe(false);
  expect(config.youtubeProvider).toBe("youtube");
  const sources = buildSettingsPage(ctx, {
    activeSectionIndex: listSettingsSectionLabels(ctx).indexOf("Sources"),
  });
  expect(sources.rows.some((row) => row.def.id === "youtubeMetadataInstanceUrl")).toBe(true);
});

test("YouTube provider controls return when a second registered choice exists", () => {
  const config = baseConfig();
  const ctx = {
    ...mockRegistryCtx(config),
    youtubeProviderOptions: [
      { value: "youtube", label: "YouTube" },
      { value: "youtube-other", label: "Other" },
    ],
  };
  const page = buildSettingsPage(ctx, { searchQuery: "provider" });
  expect(page.rowById.has("youtubeProvider")).toBe(true);
  expect(page.rowById.has("youtubeProviderPriority")).toBe(true);
});

test("pointer ignores hidden, section and unknown rows and never leaves the selectable range", () => {
  const config = baseConfig();
  const registryCtx = {
    ...mockRegistryCtx(config),
    youtubeProviderOptions: [{ value: "youtube", label: "YouTube" }],
  };
  const ctx = { container: registryCtx.container, registryCtx };
  const initial = createSettingsUiState(config);
  const page = buildSettingsPage(registryCtx, { activeSectionIndex: initial.activeSectionIndex });
  const state = { ...initial, selectedIndex: firstSelectableRowIndex(page) };

  for (const id of ["youtubeProvider", "section:general", "not-a-row"]) {
    const result = handleSettingsPointer({ type: "row", id }, state, ctx);
    expect(result.handled).toBe(false);
    expect(result.state).toBe(state);
  }

  const up = handleSettingsPointer({ type: "scroll", direction: "up" }, state, ctx);
  expect(up.state.selectedIndex).toBe(state.selectedIndex);
  let current = state;
  for (let step = 0; step < page.rows.length + 3; step++) {
    const result = handleSettingsPointer({ type: "scroll", direction: "down" }, current, ctx);
    expect(page.rows[result.state.selectedIndex]).toBeDefined();
    current = result.state;
  }
  expect(page.rows[current.selectedIndex]?.def.kind).not.toBe("section");

  const busy = { ...state, busy: true };
  expect(handleSettingsPointer({ type: "scroll", direction: "down" }, busy, ctx).handled).toBe(
    false,
  );
});
