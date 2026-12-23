import { buildSettingsPage } from "@/app-shell/settings/build-page";
import { SettingsOverlay } from "@/app-shell/settings/SettingsOverlay";
import { createSettingsUiState } from "@/app-shell/settings/state";
import { useStagePageSpace } from "@/app-shell/stage/stage-page";
import type { Container } from "@/container";
import type { KitsuneConfig } from "@/services/persistence/ConfigService";
import { DEFAULT_CONFIG } from "@/services/persistence/ConfigStore";
import { SHIPPED_ANILIST_REDIRECT_URI } from "@/services/sync/auth-contract";
import React from "react";

import { captureSurface } from "./render-capture";

const config = {
  ...DEFAULT_CONFIG,
  providerRelay: {
    ...DEFAULT_CONFIG.providerRelay,
    enabled: true,
    baseUrl: "https://relay.example.com",
    token: "",
    fallbackToDirect: true,
    providers: {},
  },
} satisfies KitsuneConfig;

export const registryCtx = {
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
  container: {} as Container,
};

export const page = buildSettingsPage(registryCtx);
export const mainState = createSettingsUiState(config);
export const inputState = {
  ...createSettingsUiState(config),
  inputMode: {
    active: true as const,
    settingId: "providerRelayBaseUrl",
    seed: "https://relay.example.com",
    buffer: "https://relay-server-two.vercel.app",
  },
  error: null,
};
export const errorState = {
  ...inputState,
  error: "The address has to start with https://, or be on this computer.",
};

function SettingsCapture({
  state,
  error = null,
}: {
  readonly state: typeof mainState;
  readonly error?: string | null;
}) {
  return (
    <SettingsOverlay
      page={page}
      state={state}
      registryCtx={registryCtx}
      space={useStagePageSpace(true)}
      error={error}
    />
  );
}

export function settingsFixtures(): ReadonlyArray<readonly [string, React.ReactElement]> {
  return [
    ["settings-main", <SettingsCapture key="main" state={mainState} />],
    ["settings-relay-url-input", <SettingsCapture key="input" state={inputState} />],
    [
      "settings-relay-url-error",
      <SettingsCapture key="error" state={errorState} error={errorState.error} />,
    ],
  ];
}

if (import.meta.main) {
  for (const [name, node] of settingsFixtures()) {
    await captureSurface(name, node);
  }
  console.log("captured settings overlays");
  process.exit(0);
}
