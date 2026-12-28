// `/update`: look, install when this copy can, and say how it went

import { chooseFromListShell } from "@/app-shell/pickers";
import type { Container } from "@/container";
import type { BinaryAutoUpdateResult } from "@/services/update/BinaryAutoUpdater";
import type { UpdateCheckResult } from "@/services/update/UpdateService";
import { createElement } from "react";

import { openReleasePage } from "../lists/update-from-list";
import { mountRootContent } from "../root-content-state";
import { UpdateProgress } from "../stage/update-progress";

type UpdateChoice =
  | "install"
  | "changes"
  | "snooze"
  | "toggle-auto"
  | "disable"
  | "enable"
  | "back";

type UpdateLook = {
  readonly check: UpdateCheckResult;
  /** Kunai can replace this copy itself. */
  readonly canInstall: boolean;
  /** Installed on disk and newer than the one running. */
  readonly pending: string | null;
  readonly failure: string | null;
  /** What `kunai doctor` would call wrong about this install. */
  readonly troubles: string;
};

export async function openUpdatePage(container: Container): Promise<void> {
  let look = await watchUpdate(container, container.config.getRaw().autoApplyBinaryUpdates);
  while (look) {
    const choice = await askWhatNext(container, look);
    if (choice === "toggle-auto" || choice === "enable" || choice === "disable") {
      await apply(container, choice, look);
      continue;
    }
    if (choice !== "install") {
      await apply(container, choice, look);
      return;
    }
    look = await watchUpdate(container, true);
  }
}

type Seen = { look: UpdateLook | null; problem: Error | null; left: boolean };

/**
 * Null when they left the page before it was done. The install carries on, and
 * says so on whatever page they are on if it fails.
 */
export async function watchUpdate(
  container: Container,
  install: boolean,
  lookFor = lookForUpdate,
): Promise<UpdateLook | null> {
  const seen: Seen = { look: null, problem: null, left: false };
  const how = await mountRootContent<"finished" | "left">({
    kind: "picker",
    fallbackValue: "left",
    renderContent: (finish) =>
      createElement(UpdateProgress, {
        work: async () => {
          try {
            seen.look = await lookFor(container, install);
          } catch (error) {
            seen.problem = error instanceof Error ? error : new Error(String(error));
          }
          const note = seen.problem?.message ?? seen.look?.failure;
          if (seen.left && note) {
            container.stateManager.dispatch({ type: "SET_PLAYBACK_FEEDBACK", note });
          }
        },
        onDone: finish,
      }),
  }).result;
  // Also when another page took its place, which no key press says.
  seen.left = how === "left";
  if (seen.left) return null;
  if (seen.problem) throw seen.problem;
  return seen.look;
}

async function lookForUpdate(container: Container, install: boolean): Promise<UpdateLook> {
  const [updater, installer, manifests] = await Promise.all([
    import("@/services/update/BinaryAutoUpdater"),
    import("@/services/update/native-installer"),
    import("@/services/update/install-manifest"),
  ]);
  const [inspection, check] = await Promise.all([
    manifests.inspectInstallManifest(),
    container.updateService.checkForUpdate({ force: true }),
  ]);
  const manifest = inspection.status === "loaded" ? inspection.manifest : null;
  // An older single-file install has to be moved first, which `kunai upgrade` does.
  const canInstall = manifest ? manifests.isVersionedBinaryManifest(manifest) : false;
  const ran =
    canInstall && install && check.status === "update-available"
      ? await container.binaryAutoUpdater.runOnce({ force: true })
      : null;
  const [pending, diagnostics] = await Promise.all([
    updater.getPendingRestartVersion(check.currentVersion),
    installer.getInstallDiagnostics(),
  ]);
  return {
    check,
    canInstall,
    pending,
    failure: ran && failureOf(ran),
    troubles: diagnostics
      // What is fine, such as which file runs, is for `kunai doctor`.
      .filter((d) => d.level !== "info" && d.code !== "ok")
      .map((d) =>
        d.code === "manifest-mismatch"
          ? "Another installation was detected. Run kunai doctor for details."
          : d.message,
      )
      .join(" "),
  };
}

function failureOf(result: BinaryAutoUpdateResult): string | null {
  if (result.status === "error") return `The update did not install: ${result.error}`;
  if (result.status === "skipped") return "Another copy of Kunai is installing it right now.";
  return null;
}

export function describeUpdate({ check, pending, failure }: UpdateLook): string {
  if (pending) return `Kunai ${pending} is ready. It starts the next time you open Kunai.`;
  if (failure) return failure;
  switch (check.status) {
    case "update-available":
      return `Kunai ${check.latestVersion} is out. You have ${check.currentVersion}.`;
    case "up-to-date":
      return `You have the newest version, ${check.currentVersion}.`;
    case "error":
      return `Could not check for updates: ${check.error ?? "unknown error"}.`;
    case "disabled":
      return "Update checks are off.";
    default:
      return `Update checks are ${check.status}.`;
  }
}

async function askWhatNext(container: Container, look: UpdateLook): Promise<UpdateChoice | null> {
  const { autoApplyBinaryUpdates: autoApply, updateChecksEnabled: checksOn } =
    container.config.getRaw();
  const { check, pending } = look;
  const isOut = check.status === "update-available";
  const canInstall = isOut && !pending && look.canInstall;
  const options: { value: UpdateChoice; label: string; detail?: string }[] = [];
  if (canInstall) {
    const label = look.failure ? "Try again" : `Install Kunai ${check.latestVersion}`;
    options.push({ value: "install", label });
  }
  if (isOut || pending) options.push({ value: "changes", label: "See what is new" });
  if (isOut && !pending) options.push({ value: "snooze", label: "Remind me in a week" });
  options.push(
    ...(look.canInstall
      ? [
          {
            value: "toggle-auto" as const,
            label: "Automatic installs",
            detail: !checksOn
              ? autoApply
                ? "On · paused"
                : "Off"
              : autoApply
                ? "On · next launch"
                : "Off",
          },
        ]
      : []),
    checksOn
      ? {
          value: "disable",
          label: "Automatic checks",
          detail: "On",
        }
      : { value: "enable", label: "Automatic checks", detail: "Off · use /update" },
    { value: "back", label: "Back" },
  );
  return await chooseFromListShell({
    title: "Update",
    subtitle: [describeUpdate(look), pending || canInstall ? null : check.guidance, look.troubles]
      .filter(Boolean)
      .join(" "),
    options,
  });
}

async function apply(
  container: Container,
  choice: UpdateChoice | null,
  look: UpdateLook,
): Promise<void> {
  switch (choice) {
    case "changes":
      await openReleasePage(look.pending ?? look.check.latestVersion).catch((error: Error) =>
        container.stateManager.dispatch({ type: "SET_PLAYBACK_FEEDBACK", note: error.message }),
      );
      return;
    case "snooze":
      await container.updateService.snoozeForDays(7);
      return;
    case "toggle-auto":
      await container.binaryAutoUpdater.setAutoApply(
        !container.config.getRaw().autoApplyBinaryUpdates,
      );
      return;
    case "disable":
      await container.updateService.setChecksEnabled(false);
      return;
    case "enable":
      await container.updateService.setChecksEnabled(true);
      return;
    default:
  }
}
