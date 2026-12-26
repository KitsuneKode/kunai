// Where a palette command goes when a panel or a list is on screen
//
// Screens swap the top overlay, workflow actions run detached. Palette Enter
// and guide-row Enter share this, so a command can never be advertised in one
// place and dead in the other.

import type { Container } from "@/container";
import { shellModeToProviderLane } from "@/domain/provider-lane";
import { stremioAddonsEnabled } from "@/domain/provider/stremio-addons";
import type { OverlayState, SessionState } from "@/domain/session/SessionState";

import { CALENDAR_TABS, PALETTE_WORKFLOW_ACTIONS } from "./dispatch-palette-command";
import { openDiagnosticsOverlay } from "./root-overlay-bridge";
import { isRootMediaPickerOverlay } from "./root-overlay-model";
import type { RootOwnedOverlay } from "./root-shell-state";
import { runRootWorkflowSafely } from "./root-workflow-dispatch";
import type { ShellAction } from "./types";

/**
 * Palette commands the root overlay resolves inline — each maps to an overlay
 * swap in `onResolve`. Exported so the command-registry coverage test can
 * assert every advertised rootOverlay command has a reader here or in
 * PALETTE_WORKFLOW_ACTIONS.
 */
export const ROOT_OVERLAY_NAV_COMMANDS: ReadonlySet<ShellAction> = new Set([
  "settings",
  "add-source",
  "presence",
  "help",
  "guide",
  "whats-new",
  "about",
  "diagnostics",
  "downloads",
  "notifications",
  "continue",
  "history",
  "provider",
  "library",
  "up-next",
  "playlists",
  "playlist",
  "watchlist",
  "favorites",
  "calendar",
  "anime-calendar",
  "series-calendar",
]);

function overlayForCommand(
  action: ShellAction,
  state: SessionState,
  container: Container,
): OverlayState {
  const calendarTab = CALENDAR_TABS[action];
  if (calendarTab) return { type: "calendar", view: calendarTab };
  switch (action) {
    case "provider":
      return {
        type: "provider_picker",
        currentProvider: state.provider,
        lane: shellModeToProviderLane(state.mode),
      };
    case "history":
      return { type: "history" };
    case "continue":
      return { type: "history", initialFilterMode: "watching" };
    case "up-next":
      return { type: "queue" };
    case "playlists":
    case "playlist":
      return { type: "queue", view: "playlists" };
    case "watchlist":
    case "favorites":
      return { type: "saved", view: action };
    case "library":
      return { type: "library", view: "library" };
    case "notifications":
      return { type: "notifications" };
    case "downloads":
      return { type: "library", view: "queue" };
    case "settings":
      return { type: "settings" };
    case "add-source":
      return {
        type: "settings",
        initialSectionId: stremioAddonsEnabled(container.config.getRaw())
          ? "stremioAddonAdd"
          : "experimentalStremioAddons",
      };
    case "presence":
      return { type: "settings", initialSectionId: "subheading:presence" };
    case "about":
      return { type: "about" };
    case "guide":
      return { type: "guide" };
    case "whats-new":
      return { type: "guide", view: "new" };
    default:
      return { type: "help" };
  }
}

export function resolveRootOverlayCommand({
  action,
  overlay,
  state,
  container,
}: {
  readonly action: ShellAction;
  readonly overlay: RootOwnedOverlay;
  readonly state: SessionState;
  readonly container: Container;
}): void {
  const { stateManager } = container;
  const picker =
    (isRootMediaPickerOverlay(overlay) || overlay.type === "tracks_panel") && overlay.id
      ? overlay.id
      : undefined;
  if (ROOT_OVERLAY_NAV_COMMANDS.has(action)) {
    if (action === "notifications" && !container.featureFlags.attentionInbox) {
      stateManager.dispatch({
        type: "SET_PLAYBACK_FEEDBACK",
        note: "Notifications are turned off.",
      });
      return;
    }
    if (picker) stateManager.dispatch({ type: "CANCEL_PICKER", id: picker });
    if (action === "diagnostics") {
      void openDiagnosticsOverlay(container, "diagnostics-overlay-command");
      return;
    }
    stateManager.dispatch({
      type: "OPEN_OVERLAY",
      overlay: overlayForCommand(action, state, container),
    });
    return;
  }
  if (PALETTE_WORKFLOW_ACTIONS.has(action)) {
    void runRootWorkflowSafely({
      container,
      action,
      cancelPickerId: isRootMediaPickerOverlay(overlay) ? overlay.id : undefined,
    });
  }
}
