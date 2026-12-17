import type { Container } from "@/container";
import type { KitsuneConfig } from "@/services/persistence/ConfigService";
import { applyHotfixToProviderBootstrap } from "@/services/providers/provider-hotfix-manifest";
import { createProviderPrioritySnapshot } from "@/services/providers/provider-priority";
import { getActiveProviderHotfixManifest } from "@kunai/providers/light";

import { providerForLane } from "./lane-settings-sync";

export async function applySettingsToRuntime({
  container,
  next: requested,
}: {
  readonly container: Container;
  /** Only the fields to change; every other persisted key is left alone. */
  readonly next: Partial<KitsuneConfig>;
}): Promise<void> {
  const { stateManager, config } = container;
  const before = config.getRaw();
  // Settings offers the visible control, but the analytics service remains the
  // sole owner of what an enable/disable choice writes. In particular, enable
  // mints the id atomically with the preference and disable clears it.
  const patch: Partial<KitsuneConfig> = { ...requested };
  // Identity and cadence belong to the consent service, never to a UI snapshot.
  delete patch.installId;
  delete patch.analyticsCohort;
  delete patch.analyticsRetryAfter;
  delete patch.lastAnalyticsPingAt;
  if (requested.analytics !== undefined) {
    Object.assign(
      patch,
      requested.analytics === "unset"
        ? { analytics: "unset", installId: "", analyticsCohort: "" }
        : container.usageAnalytics.consentPatch(requested.analytics),
    );
  }

  await config.update(patch);
  await config.save();
  if (requested.analytics !== undefined) await container.usageAnalytics.settleLocalPingLog();
  const next = config.getRaw();

  if (before.theme !== next.theme) {
    // Live swap: `tokens` is rewritten in place, so the next Ink frame paints
    // the new palette with no restart. Unknown names are ignored — a
    // hand-edited config must not take the shell down.
    const { setDesignTheme } = await import("@kunai/design");
    setDesignTheme(next.theme);
  }

  const effectiveProviders = applyHotfixToProviderBootstrap(
    createProviderPrioritySnapshot(next),
    next.disabledProviders,
    getActiveProviderHotfixManifest(),
  );
  container.providerRegistry.setPriority({
    ...effectiveProviders.priority,
    disabledProviderIds: effectiveProviders.disabledProviderIds,
  });

  const state = stateManager.getState();
  for (const mode of ["series", "anime", "youtube"] as const) {
    stateManager.dispatch({
      type: "SET_DEFAULT_PROVIDER",
      mode,
      provider: providerForLane(next, mode),
    });
  }

  stateManager.dispatch({
    type: "UPDATE_LANGUAGE_PROFILE",
    kind: "anime",
    profile: next.animeLanguageProfile,
  });
  stateManager.dispatch({
    type: "UPDATE_LANGUAGE_PROFILE",
    kind: "series",
    profile: next.seriesLanguageProfile,
  });
  stateManager.dispatch({
    type: "UPDATE_LANGUAGE_PROFILE",
    kind: "movie",
    profile: next.movieLanguageProfile,
  });

  const beforeDefault = providerForLane(before, state.mode);
  const nextDefault = providerForLane(next, state.mode);
  // Changing the lane default updates the live session provider so
  // /settings → Providers (and /providers) take effect immediately.
  if (beforeDefault !== nextDefault) {
    stateManager.dispatch({
      type: "SET_PROVIDER",
      provider: nextDefault,
    });
  }

  if (state.mode === before.defaultMode && state.mode !== next.defaultMode) {
    stateManager.dispatch({
      type: "SET_MODE",
      mode: next.defaultMode,
      provider: providerForLane(next, next.defaultMode),
    });
  }

  if (before.offlineMode !== next.offlineMode) {
    container.connectivity.notifyIntentChanged();
  }
  if (before.offlineMode && !next.offlineMode) {
    // Startup skips the download-queue kick and the sync delivery pass while
    // offline (saved setting or --offline). Coming back online in the same
    // session must run them, or paused downloads and queued tracker updates
    // wait for an unrelated trigger. Analytics is deliberately not resumed
    // here: only an explicit keystroke may start it.
    container.downloadService.kickQueue("online-resume");
    container.syncService.deliverSoon();
  }

  if (
    before.presenceProvider !== next.presenceProvider ||
    before.presenceDiscordClientId !== next.presenceDiscordClientId ||
    before.presenceDiscordOpenUrl !== next.presenceDiscordOpenUrl
  ) {
    await container.presence.disconnect("settings-changed");
  }

  if (before.videasyAppId !== next.videasyAppId) {
    await invalidateVideasyCaches(container, before, next);
  }

  if (JSON.stringify(before.youtubeMetadata) !== JSON.stringify(next.youtubeMetadata)) {
    const { applyYoutubeProviderConfig } = await import("@/container/configure-youtube-provider");
    applyYoutubeProviderConfig(next, container.cacheDb, { purgeCache: true });
  }
}

async function invalidateVideasyCaches(
  container: Container,
  before: KitsuneConfig,
  next: KitsuneConfig,
): Promise<void> {
  const { invalidateVideasyProviderCaches } =
    await import("@/app/playback/videasy-cache-invalidation");
  await invalidateVideasyProviderCaches({
    cacheStore: container.cacheStore,
    sourceInventory: container.sourceInventory,
    diagnostics: container.diagnosticsService,
    reason: `videasyAppId changed ${before.videasyAppId} -> ${next.videasyAppId}`,
  });
}
