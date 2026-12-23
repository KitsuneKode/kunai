// Play what was picked in History

import type { Container } from "@/container";
import type { ContinueSourcePreference } from "@/services/continuation/continuation-source";

import { resolveHistorySelectionLaunch } from "../history-selection-launch";
import {
  hasPendingRootHistorySelection,
  resolveRootHistorySelection,
  type RootHistorySelection,
} from "../root-history-bridge";
import { closeListsAndLaunch, isPlaying, playDownload } from "./launch-from-list";

/**
 * Play it, whatever screen History was opened over.
 *
 * `kunai history` and the palette route wait for the pick themselves; every
 * other way in has nobody waiting, so the launch goes to the screen underneath.
 */
export async function playHistorySelection(
  container: Container,
  selection: RootHistorySelection,
  preference: ContinueSourcePreference,
): Promise<void> {
  void import("@/services/continuation/continuation-diagnostics").then(
    ({ recordContinuationSourceResolution }) =>
      recordContinuationSourceResolution(container, {
        surface: "history",
        selection,
        preference,
        override: selection.sourceOverride,
        resolved: selection.localJobId ? "local" : "stream",
      }),
  );
  if (hasPendingRootHistorySelection() && !isPlaying(container)) {
    resolveRootHistorySelection(selection);
    container.stateManager.dispatch({ type: "CLOSE_TOP_OVERLAY" });
    return;
  }
  if (selection.localJobId) return playDownload(container, selection.localJobId);
  const launch = await resolveHistorySelectionLaunch(container, selection, "history");
  if (!launch) return;
  closeListsAndLaunch(container, launch);
}
