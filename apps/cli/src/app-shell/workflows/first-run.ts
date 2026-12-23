// The pages that are not about a title: a missing player, what this computer
// has, whether to count the install, and an outside link asking to run.

import { chooseFromListShell } from "@/app-shell/pickers";
import { describeKunaiHandoffLaunch, type KunaiHandoffLaunch } from "@/app/bootstrap/handoff-url";
import type { Container } from "@/container";
import { copyToClipboard } from "@/infra/clipboard";
import { probeCapabilities } from "@/ui";
import { createElement } from "react";

import { mountRootContent } from "../root-content-state";
import { openRootOwnedOverlay } from "../root-overlay-bridge";
import { CountInstall } from "../stage/count-install";
import { MachineCheck } from "../stage/machine-check";
import { missingPlayer, PlayerMissing } from "../stage/player-missing";

/** The probe, for the player this session resolved to. */
function probeThisMachine(container: Container, probe: typeof probeCapabilities) {
  return (options: Parameters<typeof probeCapabilities>[0] = {}) =>
    probe({
      playerMode: container.playerMode,
      mpvHwdecMode: container.config.mpvHwdec,
      ...options,
    });
}

/** Stops here only when nothing on this computer can play the video. */
export async function askForMissingPlayer(
  container: Container,
  probe: typeof probeCapabilities = probeCapabilities,
): Promise<"ready" | "found" | "browse"> {
  const snapshot = container.capabilitySnapshot;
  if (!snapshot || !missingPlayer(snapshot)) return "ready";
  const look = probeThisMachine(container, probe);
  const result = await mountRootContent<"found" | "browse">({
    kind: "picker",
    ownsMachineVerdict: true,
    fallbackValue: "browse",
    renderContent: (finish) =>
      createElement(PlayerMissing, {
        snapshot,
        // Path lookups only: running curl every two seconds would be rude.
        found: async () =>
          missingPlayer(await look({ canExecuteCurlInvocation: () => true })) === null,
        onCopy: copyToClipboard,
        onDone: finish,
      }),
  }).result;
  if (result === "found") container.capabilitySnapshot = await look();
  return result;
}

export function closeActiveOverlays(container: Container): void {
  const depth = container.stateManager.getState().activeModals.length;
  for (let closed = 0; closed < depth; closed += 1)
    container.stateManager.dispatch({ type: "CLOSE_TOP_OVERLAY" });
}

/** `/setup` and `kunai --setup`. */
export async function openMachineCheck(
  container: Container,
  probe: typeof probeCapabilities = probeCapabilities,
): Promise<void> {
  closeActiveOverlays(container);
  const look = probeThisMachine(container, probe);
  const recheck = async (probeMpvHwaccel: boolean) => {
    const next = await look({ probeMpvHwaccel });
    container.capabilitySnapshot = next;
    return next;
  };
  const initial = await recheck(false);
  const next = await mountRootContent<"close" | "settings">({
    kind: "picker",
    ownsMachineVerdict: true,
    fallbackValue: "close",
    renderContent: (finish) =>
      createElement(MachineCheck, {
        initial,
        recheck: () => recheck(true),
        onCopy: copyToClipboard,
        onDone: finish,
      }),
  }).result;
  if (next === "settings") await openRootOwnedOverlay(container, { type: "settings" });
}

/**
 * Asked once, as someone leaves a session, and never again. A session torn
 * down while the page is up is not an answer and writes nothing.
 */
export async function askToCountInstall(
  container: Container,
  isInteractive = Boolean(process.stdin.isTTY && process.stdout.isTTY),
): Promise<void> {
  if (!container.usageAnalytics.shouldAsk({ isInteractive })) return;
  const answer = await mountRootContent<"enabled" | "disabled" | null>({
    kind: "picker",
    ownsMachineVerdict: true,
    fallbackValue: null,
    renderContent: (finish) =>
      createElement(CountInstall, {
        payload: container.usageAnalytics.describePayload(),
        onAnswer: finish,
      }),
  }).result;
  if (answer === null) return;
  // Through the service: it owns what an answer means on disk.
  await container.usageAnalytics.setConsent(answer);
}

export async function confirmProtocolHandoff(handoff: KunaiHandoffLaunch): Promise<boolean> {
  const choice = await chooseFromListShell({
    title: "Open Kunai Link",
    subtitle: describeKunaiHandoffLaunch(handoff),
    options: [
      {
        value: "continue" as const,
        label: "Continue",
        detail: "Run this local Kunai action",
      },
      {
        value: "cancel" as const,
        label: "Cancel",
        detail: "Ignore the external link and close",
      },
    ],
  });
  return choice === "continue";
}
