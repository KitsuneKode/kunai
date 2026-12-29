import type { Container } from "@/container";
import { loadPublishedCheck } from "@/services/playback/published-check";
import {
  BACKGROUND_REFRESH_INTERVAL_MS,
  getActiveProviderHotfixManifest,
  groupProvidersByLane,
  maybeBackgroundRefreshProviderManifest,
} from "@/services/providers/provider-hotfix-manifest";
import { reloadProviderRegistryPriority } from "@/services/providers/provider-registry-hotfix";

import {
  rollbackProviderDefinitionsFromShell,
  updateProviderDefinitionsFromShell,
} from "./provider-definitions-actions";

type RefreshContainer = Pick<
  Container,
  "config" | "engine" | "notificationService" | "providerRegistry" | "sourceUpdates"
>;

/** Run once after paint, then six hours after each completed check. */
export async function startSourceRefresh(
  container: RefreshContainer & Pick<Container, "logger">,
  closing: AbortSignal,
): Promise<void> {
  let next: ReturnType<typeof setTimeout> | undefined;
  const check = async () => {
    if (closing.aborted) return;
    try {
      await refreshSourcesAfterStartup(container, closing);
    } catch {
      if (!closing.aborted) container.logger.warn("Could not check for source updates");
    }
    if (!closing.aborted) {
      next = setTimeout(check, BACKGROUND_REFRESH_INTERVAL_MS);
      next.unref?.();
    }
  };
  closing.addEventListener("abort", () => clearTimeout(next), { once: true });
  await check();
}

/** After the first frame: load the installed source pack, then look for newer fixes. */
export async function refreshSourcesAfterStartup(
  container: RefreshContainer,
  closing?: AbortSignal,
): Promise<void> {
  await container.sourceUpdates.ready();
  if (closing?.aborted) return;
  const { offlineMode, sourceUpdates } = container.config.getRaw();
  if (offlineMode || !sourceUpdates) return;
  void loadPublishedCheck();

  const [pack, manifest] = await Promise.all([
    container.sourceUpdates.refresh("background"),
    maybeBackgroundRefreshProviderManifest({
      knownProvidersByLane: groupProvidersByLane(container.engine.modules),
    }),
  ]);
  if (closing?.aborted) return;
  if (manifest === "updated") reloadProviderRegistryPriority(container);
  if (pack.status === "updated") {
    container.notificationService.recordSignals([
      { type: "provider-manifest-updated", revision: pack.manifest.revision },
    ]);
    return;
  }
  const active = manifest === "updated" ? getActiveProviderHotfixManifest() : null;
  if (active) {
    container.notificationService.recordSignals([
      {
        type: "provider-manifest-updated",
        revision: active.revision,
        updatedProviders: Object.keys(active.providers),
      },
    ]);
  }
}

/** `/providers` › Source updates › Check now. Returns the line to show. */
export async function checkForSourceUpdates(container: RefreshContainer): Promise<string> {
  if (container.config.getRaw().offlineMode) return "Offline mode is on. Turn it off to check";
  const [pack, manifest] = await Promise.all([
    container.sourceUpdates.refresh("asked"),
    updateProviderDefinitionsFromShell(container),
  ]);
  if (pack.status === "updated") {
    return pack.manifest.sources.every(container.sourceUpdates.has)
      ? "Updated. The new sources are in use now"
      : "Updated. Sources that are new to Kunai join when you start it again";
  }
  if (pack.status === "failed") return `Could not update: ${pack.reason}`;
  return manifest.startsWith("Updated") ? manifest : "You have the newest sources";
}

/** `/providers` › Source updates › Undo. Returns the line to show. */
export async function undoSourceUpdate(container: RefreshContainer): Promise<string> {
  const undone = await container.sourceUpdates.rollback();
  if (undone === "previous") return "Back to the update before that one";
  if (undone === "bundled") return "Back to the sources this version came with";
  const manifest = await rollbackProviderDefinitionsFromShell(container);
  return manifest.startsWith("Rolled back") ? manifest : "Nothing to undo";
}
