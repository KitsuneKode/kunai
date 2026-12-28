import { updateSignalFromCheck } from "@/services/notifications/notification-update-signal";
import type { NotificationService } from "@/services/notifications/NotificationService";
import type { ConfigService } from "@/services/persistence/ConfigService";

import type { BinaryAutoUpdater } from "./BinaryAutoUpdater";
import type { UpdateService } from "./UpdateService";

type BackgroundUpdateDeps = {
  readonly config: Pick<ConfigService, "getRaw">;
  readonly binaryAutoUpdater: Pick<BinaryAutoUpdater, "runOnce" | "startBackground">;
  readonly notificationService: Pick<NotificationService, "recordSignals">;
  readonly updateService: Pick<UpdateService, "checkForUpdate">;
};

/** The standalone binary updates itself. Every other install is told about a new version. */
export async function startBackgroundUpdate(
  deps: BackgroundUpdateDeps,
  currentVersion: string,
): Promise<void> {
  const check = async () => {
    if (deps.config.getRaw().offlineMode) return;
    try {
      if (deps.config.getRaw().autoApplyBinaryUpdates) {
        const result = await deps.binaryAutoUpdater.runOnce();
        if (result.status === "installed" || result.status === "pending-restart") {
          deps.notificationService.recordSignals([
            {
              type: "app-update",
              currentVersion,
              latestVersion: result.version,
              pendingRestart: true,
            },
          ]);
        }
        // Flat binaries and package-managed installs still need version notifications.
        if (result.status !== "not-applicable") return;
      }
      const signal = updateSignalFromCheck(await deps.updateService.checkForUpdate());
      if (signal) deps.notificationService.recordSignals([signal]);
    } catch {
      // checkForUpdate records its own failures, and startup never waits for this.
    }
  };
  deps.binaryAutoUpdater.startBackground({ runImmediately: false, check });
  await check();
}
