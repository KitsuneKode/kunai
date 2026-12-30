import type { OverlayState, SessionState, StateTransition } from "@/domain/session/SessionState";
import { isPlaybackSessionActive } from "@/domain/session/SessionState";

import type { KeyScope } from "./keybindings";
import type { RootContentKind } from "./root-content-state";

export type RootOwnedOverlay = Extract<
  OverlayState,
  {
    type:
      | "help"
      | "guide"
      | "about"
      | "diagnostics"
      | "library"
      | "provider_picker"
      | "history"
      | "youtube-list"
      | "queue"
      | "saved"
      | "notifications"
      | "calendar"
      | "settings"
      | "season_picker"
      | "episode_picker"
      | "subtitle_picker"
      | "recommendation_picker"
      | "tracks_panel";
  }
>;

export type RootShellSurface =
  | "error"
  | "playback"
  | "root-content"
  | "root-overlay"
  | "mounted-screen"
  | "idle";

function isRootOwnedOverlay(overlay: OverlayState | null | undefined): overlay is RootOwnedOverlay {
  return (
    overlay?.type === "help" ||
    overlay?.type === "guide" ||
    overlay?.type === "about" ||
    overlay?.type === "diagnostics" ||
    overlay?.type === "library" ||
    overlay?.type === "provider_picker" ||
    overlay?.type === "history" ||
    overlay?.type === "youtube-list" ||
    overlay?.type === "queue" ||
    overlay?.type === "saved" ||
    overlay?.type === "notifications" ||
    overlay?.type === "calendar" ||
    overlay?.type === "settings" ||
    overlay?.type === "season_picker" ||
    overlay?.type === "episode_picker" ||
    overlay?.type === "subtitle_picker" ||
    overlay?.type === "recommendation_picker" ||
    overlay?.type === "tracks_panel"
  );
}

function getTopOverlay(state: SessionState): OverlayState | null {
  return state.activeModals.at(-1) ?? null;
}

export function getRootOwnedOverlay(state: SessionState): RootOwnedOverlay | null {
  const overlay = getTopOverlay(state);
  return isRootOwnedOverlay(overlay) ? overlay : null;
}

export function resolveRootShellSurface(
  state: SessionState,
  {
    hasRootContent,
    hasMountedScreen,
    rootContentKind,
  }: {
    hasRootContent: boolean;
    hasMountedScreen: boolean;
    /** Kind of the mounted root-content session, when one is mounted. */
    rootContentKind?: RootContentKind;
  },
): RootShellSurface {
  const rootOverlay = getRootOwnedOverlay(state);
  if (state.playbackStatus === "error") {
    // Recovery pickers (such as /report-issue confirmation) and overlays must
    // stay reachable while the phase waits on the failure panel. Closing them
    // returns to the original failure without dismissing it.
    if (hasRootContent && rootContentKind === "picker") {
      return "root-content";
    }
    return rootOverlay?.type === "provider_picker" ||
      rootOverlay?.type === "tracks_panel" ||
      rootOverlay?.type === "settings"
      ? "root-overlay"
      : "error";
  }
  // A countdown runs after the player finished and before anything else starts.
  if (isPlaybackSessionActive(state.playbackStatus) || state.autoNext) {
    if (rootOverlay) {
      return "root-overlay";
    }
    // A picker mounted as root content during playback (the `m` title-control
    // menu routes through openListShell → mountRootContent) must take over the
    // terminal, exactly like a root-owned overlay does. Returning "playback"
    // here rendered the loading/playing surface over it, so the menu looked
    // dead while its promise sat awaiting a selection the user could not see.
    // Scoped to "picker" so a browse/post-play session can never mask playback.
    if (hasRootContent && rootContentKind === "picker") {
      return "root-content";
    }
    return "playback";
  }
  // A picker opened from an overlay (History `m`) has to cover that overlay.
  // Leaving the surface on root-overlay paints History over the menu, so the
  // confirmation never appears. Scoped to picker, same as playback.
  if (hasRootContent && rootContentKind === "picker") {
    return "root-content";
  }
  // Any root-owned overlay (tracks, season/episode/provider pickers, settings,
  // history, queue, help, …) opened while a root-content session (browse /
  // post-play / picker) is mounted must take over the whole terminal. The old
  // code only promoted `tracks_panel`; every other overlay fell through to
  // "root-content", which renders the mounted session and silently drops the
  // overlay — so post-play submenus, the browse `m` menu, provider switching,
  // and cache-purge dialogs all looked broken (they were just hidden underneath).
  if (hasRootContent && rootOverlay) {
    return "root-overlay";
  }
  if (hasRootContent) {
    return "root-content";
  }
  if (rootOverlay) {
    return "root-overlay";
  }
  if (hasMountedScreen) {
    return "mounted-screen";
  }
  return "idle";
}

/**
 * Overlay currently being documented by `?`.
 *
 * `help` is skipped because pressing `?` pushes it on top of the surface it is
 * meant to describe; documenting `help` itself would be circular. `confirm` is
 * skipped for the same reason — it is a transient prompt over a real surface.
 */
function overlayUnderHelp(state: SessionState): OverlayState | null {
  const modals = state.activeModals ?? [];
  for (let i = modals.length - 1; i >= 0; i -= 1) {
    const overlay = modals[i];
    if (!overlay) continue;
    if (overlay.type === "help" || overlay.type === "confirm") continue;
    return overlay;
  }
  return null;
}

/**
 * Keybinding scope the `?` help overlay should document, derived from what the
 * user is actually doing beneath the overlay. Globals are folded in by
 * `bindingsForScope`.
 *
 * The top overlay wins, because that is the surface whose keys are live. This
 * used to switch on `playbackStatus` alone and so could only ever return
 * `player`, `postPlayback`, or `browse` — pressing `?` in Up Next, History,
 * Notifications, Library or Downloads showed *browse* help, leaving the bindings
 * those surfaces define undocumented and unreachable.
 */
export function resolveHelpScope(state: SessionState): KeyScope {
  const overlay = overlayUnderHelp(state);
  switch (overlay?.type) {
    case "youtube-list":
    case "queue":
    case "history":
    case "saved":
    case "library":
    case "notifications":
    case "calendar":
      return "lists";
    default:
      break;
  }

  switch (state.playbackStatus) {
    case "loading":
    case "ready":
    case "buffering":
    case "seeking":
    case "stalled":
    case "playing":
    case "paused":
      return "player";
    case "finished":
      return "postPlayback";
    default:
      return "browse";
  }
}

export function resolveEscTransition(state: SessionState): StateTransition | null {
  if (state.activeModals.length > 0) {
    return { type: "CLOSE_TOP_OVERLAY" };
  }
  return null;
}
