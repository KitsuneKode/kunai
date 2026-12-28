import { describe, expect, test } from "bun:test";

import { buildSettingsPage, resolveSettingsInitialLocation } from "@/app-shell/settings/build-page";
import { handleSettingsKey, resolveTextConfirmChoice } from "@/app-shell/settings/controller";
import { createSettingsUiState } from "@/app-shell/settings/state";
import type { SettingsRegistryContext } from "@/app-shell/settings/types";
import type { Container } from "@/container";
import { DEFAULT_CONFIG } from "@/services/persistence/ConfigStore";
import { inspectPastedStremioAddon } from "@/services/providers/inspect-stremio-addon";
import { SHIPPED_ANILIST_REDIRECT_URI } from "@/services/sync/auth-contract";
import type { ProviderRuntimeContext } from "@kunai/types";
import type { Key } from "ink";

const ACK = "2026-01-01T00:00:00.000Z";
const ENABLED_CONFIG = {
  ...DEFAULT_CONFIG,
  experimentalStremioAddons: true,
  stremioAddonsRiskAcknowledgedAt: ACK,
};

const EMPTY_KEY: Key = {
  upArrow: false,
  downArrow: false,
  leftArrow: false,
  rightArrow: false,
  pageDown: false,
  pageUp: false,
  home: false,
  end: false,
  return: false,
  escape: false,
  ctrl: false,
  shift: false,
  tab: false,
  backspace: false,
  delete: false,
  meta: false,
  super: false,
  hyper: false,
  capsLock: false,
  numLock: false,
};

const PUBLIC_RESOLVER = async () => ["93.184.216.34"];

function makeContext(
  manifest: Record<string, unknown>,
  onUrl?: (url: string) => void,
): ProviderRuntimeContext {
  return {
    now: () => ACK,
    fetch: {
      runtime: "direct-http",
      fetch: (async (input: string | URL | Request) => {
        const url =
          input instanceof URL ? input.toString() : input instanceof Request ? input.url : input;
        onUrl?.(url);
        return new Response(JSON.stringify(manifest), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }) as typeof fetch,
    },
  };
}

function registryCtxFor(config = ENABLED_CONFIG): SettingsRegistryContext {
  return {
    config,
    persistedConfig: config,
    presenceSnapshot: null,
    seriesProviderOptions: [{ value: "vidlink", label: "VidLink" }],
    animeProviderOptions: [{ value: "hianime", label: "HiAnime" }],
    youtubeProviderOptions: [{ value: "youtube", label: "YouTube" }],
    sync: {
      adapters: [],
      authAvailability: {
        anilist: {
          available: true as const,
          redirectUri: SHIPPED_ANILIST_REDIRECT_URI,
          clientIdSource: "shipped-default" as const,
        },
        tmdb: { available: true as const, apiKeySource: "environment" as const },
      },
      status: {
        connected: 0,
        pending: 0,
        needsReauth: 0,
        deadLettered: 0,
        health: "disconnected" as const,
      },
    },
    // SAFETY: controller tests inspect settings rows and draft config only.
    container: {} as Container,
  };
}

describe("inspectPastedStremioAddon", () => {
  test("accepts /configure and home URLs, summarizes capabilities, and scrubs configured URLs", async () => {
    let fetchedUrl = "";
    const publicResult = await inspectPastedStremioAddon(
      "  https://demo.example.com/configure/  ",
      {
        resolveAddresses: PUBLIC_RESOLVER,
        context: makeContext(
          {
            id: "com.example.demo",
            name: "Demo Addon",
            version: "1.0.0",
            resources: ["stream"],
            types: ["movie", "series"],
          },
          (url) => {
            fetchedUrl = url;
          },
        ),
      },
    );

    expect(fetchedUrl).toBe("https://demo.example.com/manifest.json");
    expect(publicResult.ok).toBe(true);
    if (publicResult.ok) {
      expect(publicResult.manifestName).toBe("Demo Addon");
      expect(publicResult.inspection.kind).toBe("playable");
      expect(publicResult.inspection.summary).toBe(
        "Demo Addon (demo.example.com): films and series",
      );
    }

    // Configured URLs (carrying a path token) never echo raw manifest.name or the path token.
    const privateResult = await inspectPastedStremioAddon(
      "  https://demo.example.com/SECRET_TOKEN_XYZ/configure/  ",
      {
        resolveAddresses: PUBLIC_RESOLVER,
        context: makeContext(
          {
            id: "com.example.demo",
            name: "Demo Addon for SECRET_TOKEN_XYZ",
            version: "1.0.0",
            resources: ["stream"],
            types: ["movie", "series"],
          },
          (url) => {
            fetchedUrl = url;
          },
        ),
      },
    );

    expect(fetchedUrl).toBe("https://demo.example.com/SECRET_TOKEN_XYZ/manifest.json");
    expect(privateResult.ok).toBe(true);
    if (!privateResult.ok) return;
    expect(privateResult.manifestName).toBe("addon @ demo.example.com");
    expect(privateResult.inspection.summary).not.toContain("SECRET_TOKEN_XYZ");
  });

  test("identifies catalog-only and torrent-only addons clearly", async () => {
    const catalogOnly = await inspectPastedStremioAddon("stremio://cat.example.com/", {
      resolveAddresses: PUBLIC_RESOLVER,
      context: makeContext({
        id: "com.example.cat",
        name: "Catalogs",
        version: "1.0.0",
        resources: ["catalog", "meta"],
        types: ["movie"],
      }),
    });
    expect(catalogOnly.ok).toBe(true);
    if (catalogOnly.ok) {
      expect(catalogOnly.inspection.kind).toBe("no-streams");
      expect(catalogOnly.inspection.summary).toContain("offers no streams");
    }

    const torrentsOnly = await inspectPastedStremioAddon("https://tor.example.com/manifest.json", {
      resolveAddresses: PUBLIC_RESOLVER,
      context: makeContext({
        id: "com.example.tor",
        name: "TorrentSource",
        version: "1.0.0",
        resources: ["stream"],
        types: ["movie"],
        behaviorHints: { p2p: true },
      }),
    });
    expect(torrentsOnly.ok).toBe(true);
    if (torrentsOnly.ok) {
      expect(torrentsOnly.inspection.kind).toBe("torrents-only");
      expect(torrentsOnly.inspection.summary).toContain("torrents");
    }
  });
});

describe("Settings add-source inspect and confirm flow", () => {
  test("Enter on a pasted URL starts manifest check, and confirming Keep saves the source with its manifest name", () => {
    const ctx = registryCtxFor(ENABLED_CONFIG);
    const keyCtx = { container: ctx.container, registryCtx: ctx };
    const { activeSectionIndex, selectedIndex } = resolveSettingsInitialLocation(
      ctx,
      "stremioAddonAdd",
    );
    const page = buildSettingsPage(ctx, { activeSectionIndex });
    expect(page.rows[selectedIndex]?.def.id).toBe("stremioAddonAdd");

    const offLocation = resolveSettingsInitialLocation(
      registryCtxFor(DEFAULT_CONFIG),
      "experimentalStremioAddons",
    );
    const offPage = buildSettingsPage(registryCtxFor(DEFAULT_CONFIG), {
      activeSectionIndex: offLocation.activeSectionIndex,
    });
    expect(offPage.rows[offLocation.selectedIndex]?.def.id).toBe("experimentalStremioAddons");

    const baseState = {
      ...createSettingsUiState(ENABLED_CONFIG),
      activeSectionIndex,
      selectedIndex,
      inputMode: {
        active: true as const,
        settingId: "stremioAddonAdd",
        buffer: "https://demo.example.com/configure",
        seed: "",
      },
    };

    const submitted = handleSettingsKey("", { ...EMPTY_KEY, return: true }, baseState, keyCtx);
    expect(submitted.inspectInput).toEqual({
      settingId: "stremioAddonAdd",
      buffer: "https://demo.example.com/configure",
    });
    expect(submitted.state.inputMode.active && submitted.state.inputMode.checking).toBe(true);
    // Nothing saved yet before confirmation.
    expect(submitted.state.draft.stremioAddons).toEqual([]);

    const confirmState = {
      ...submitted.state,
      inputMode: {
        active: true as const,
        settingId: "stremioAddonAdd",
        buffer: "https://demo.example.com/configure",
        seed: "",
        checking: false,
        confirm: {
          summary: "Demo Addon (demo.example.com): films and series",
          canonicalValue: "https://demo.example.com/manifest.json",
          displayName: "Demo Addon",
          defaultKeep: true,
          choiceIndex: 0 as const,
        },
      },
    };

    // Enter with defaultKeep=true and choiceIndex=0 keeps the source with its manifest name.
    const kept = handleSettingsKey("", { ...EMPTY_KEY, return: true }, confirmState, keyCtx);
    expect(kept.persist).toBe("immediate");
    expect(kept.state.draft.stremioAddons).toEqual([
      { url: "https://demo.example.com/manifest.json", name: "Demo Addon" },
    ]);
    expect(kept.state.inputMode.active).toBe(false);

    // For a torrent-only or catalog-only addon (defaultKeep=false), Enter on index 0 discards it.
    const warningConfirmState = {
      ...confirmState,
      inputMode: {
        ...confirmState.inputMode,
        confirm: {
          ...confirmState.inputMode.confirm,
          defaultKeep: false,
          choiceIndex: 0 as const,
        },
      },
    };
    const discarded = handleSettingsKey(
      "",
      { ...EMPTY_KEY, return: true },
      warningConfirmState,
      keyCtx,
    );
    expect(discarded.persist).toBeUndefined();
    expect(discarded.state.draft.stremioAddons).toEqual([]);
    expect(discarded.statusMessage).toBe("Source not kept.");

    // Switching to index 1 lets the user keep it explicitly if they choose.
    const moved = handleSettingsKey(
      "",
      { ...EMPTY_KEY, rightArrow: true },
      warningConfirmState,
      keyCtx,
    );
    const def = page.defById.get("stremioAddonAdd");
    if (!def || def.kind !== "text") throw new Error("expected stremioAddonAdd");
    expect(moved.state.inputMode.active && moved.state.inputMode.confirm?.choiceIndex).toBe(1);
    const explicitKeep = resolveTextConfirmChoice(moved.state, def, true);
    expect(explicitKeep.state.draft.stremioAddons).toHaveLength(1);
  });
});
