// "Update now", done the way this copy of Kunai was installed

import type { Container } from "@/container";
import { openExternalUrlAndWait } from "@/infra/shell/open-external-url";
import { describeInstallStep, watchInstall } from "@/services/update/install-progress";
import { resolveNotificationUpdateAction } from "@/services/update/notification-update-action";
import { appReleasePageUrl } from "@/services/update/release-url";

import { noteForExternalOpenFailure } from "../external-open-fallback";
import { describeUnmanagedUpdate } from "../update-notification-copy";

/** Returns what to tell the person. Throws with the reason when nothing happened. */
export async function updateNow(
  container: Container,
  latestVersion: string | null,
  say?: (words: string) => void,
): Promise<string> {
  const { installMethodKind: channel, currentVersion } = container.updateService;
  const action = resolveNotificationUpdateAction({ channel, currentVersion, latestVersion });
  switch (action.kind) {
    case "up-to-date":
      return "You already have the newest version.";
    case "run-command":
      return action.message;
    case "open-release-page":
      await openReleasePage(latestVersion);
      return action.message;
    case "self-update": {
      const stopWatching = watchInstall((step) => say?.(describeInstallStep(step).words));
      const result = await container.binaryAutoUpdater
        .runOnce({ force: true })
        .finally(stopWatching);
      if (result.status === "installed" || result.status === "pending-restart") {
        return `Kunai ${result.version} starts the next time you open it.`;
      }
      if (result.status === "up-to-date") return "You already have the newest version.";
      if (result.status === "not-applicable") {
        return describeUnmanagedUpdate(result.channel, currentVersion, latestVersion);
      }
      throw new Error(
        result.status === "error" ? result.error : "The update did not install. Try again later.",
      );
    }
  }
}

export async function openReleasePage(latestVersion: string | null): Promise<void> {
  const opened = await openExternalUrlAndWait(appReleasePageUrl(latestVersion));
  if (!opened.ok) throw new Error(noteForExternalOpenFailure(opened));
}
