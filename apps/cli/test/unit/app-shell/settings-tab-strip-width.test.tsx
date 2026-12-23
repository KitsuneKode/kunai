import { describe, expect, test } from "bun:test";

import { buildSettingsPage } from "@/app-shell/settings/build-page";
import { SettingsOverlay } from "@/app-shell/settings/SettingsOverlay";
import { createSettingsUiState } from "@/app-shell/settings/state";
import type { SettingsRegistryContext, SettingsUiState } from "@/app-shell/settings/types";
import { stagePageSpace } from "@/app-shell/stage/stage-page";
import type { Container } from "@/container";
import { DEFAULT_CONFIG } from "@/services/persistence/ConfigStore";
import { SHIPPED_ANILIST_REDIRECT_URI } from "@/services/sync/auth-contract";
import React from "react";

import { captureFrame } from "../../harness/render-capture";
import { renderedWidth } from "../../support/rendered-width";

const COMPACT_SETTINGS_TABS = ["General", "Sources", "Playback", "Accounts", "Privacy"];

function mockRegistryCtx(): SettingsRegistryContext {
  return {
    config: DEFAULT_CONFIG,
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
    // SAFETY: render-only test fixture; container is never dereferenced by SettingsOverlay.
    container: {} as Container,
  };
}

function overlayAt(
  columns: number,
  rows: number,
  activeSectionIndex: number,
  patch: Partial<SettingsUiState> = {},
): string {
  const registryCtx = mockRegistryCtx();
  const page = buildSettingsPage(registryCtx, { activeSectionIndex });
  const state = { ...createSettingsUiState(DEFAULT_CONFIG), activeSectionIndex, ...patch };
  return captureFrame(
    <SettingsOverlay
      page={page}
      state={state}
      registryCtx={registryCtx}
      space={stagePageSpace({ columns, rows }, true)}
      error={null}
    />,
    { columns, rows },
  );
}

describe("Settings pages at narrow and wide viewports", () => {
  test.each([
    [64, 22, COMPACT_SETTINGS_TABS],
    [120, 40, COMPACT_SETTINGS_TABS],
  ])("all five pages are named on one line at %i columns", (columns, rows, tabs) => {
    for (const index of tabs.keys()) {
      const lines = overlayAt(columns, rows, index).split("\n");
      expect(lines.some((line) => tabs.every((tab) => line.includes(tab)))).toBe(true);
      for (const line of lines) expect(renderedWidth(line)).toBeLessThanOrEqual(columns);
    }
  });

  test("the page you are on keeps its name however narrow it gets", () => {
    for (const columns of [40, 50, 60, 70, 80]) {
      for (const [index, tab] of COMPACT_SETTINGS_TABS.entries()) {
        const lines = overlayAt(columns, 24, index).split("\n");
        expect(lines.slice(1, 4).join("\n")).toContain(tab);
        for (const line of lines) expect(renderedWidth(line)).toBeLessThanOrEqual(columns);
      }
    }
  });

  test("the last row names the keys that work here", () => {
    const main = overlayAt(120, 30, 0);
    expect(main).toMatch(/Tab +next page/);
    expect(main).toMatch(/Esc +back/);
    const order = overlayAt(120, 30, 1, { submenuId: "animeProviderPriority" });
    expect(order).toContain("move up or down");
    expect(order).not.toMatch(/Enter +choose/);
  });
});
