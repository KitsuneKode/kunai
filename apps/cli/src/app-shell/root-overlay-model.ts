import type { OverlayState, SessionState } from "@/domain/session/SessionState";

import type { RootOwnedOverlay } from "./root-shell-state";
import type { ShellPickerOption } from "./types";

export function isRootChoiceOverlay(
  overlay: RootOwnedOverlay,
): overlay is Extract<
  RootOwnedOverlay,
  | { type: "provider_picker" }
  | { type: "settings" }
  | { type: "season_picker" }
  | { type: "episode_picker" }
  | { type: "subtitle_picker" }
  | { type: "recommendation_picker" }
> {
  return (
    overlay.type === "provider_picker" ||
    overlay.type === "settings" ||
    isRootMediaPickerOverlay(overlay)
  );
}

export function isRootMediaPickerOverlay(
  overlay: OverlayState,
): overlay is Extract<
  OverlayState,
  | { type: "season_picker" }
  | { type: "episode_picker" }
  | { type: "subtitle_picker" }
  | { type: "recommendation_picker" }
> {
  return (
    overlay.type === "season_picker" ||
    overlay.type === "episode_picker" ||
    overlay.type === "subtitle_picker" ||
    overlay.type === "recommendation_picker"
  );
}

export function getRootOverlayResetKey(overlay: RootOwnedOverlay): string {
  if (overlay.type === "episode_picker") {
    return `${overlay.type}:${overlay.season}:${overlay.options.map((option) => option.value).join(",")}`;
  }
  if (overlay.type === "season_picker") {
    return `${overlay.type}:${overlay.options.map((option) => option.value).join(",")}`;
  }
  // The guide and what is new are two pages, each with its own place and note.
  if (overlay.type === "guide") return `${overlay.type}:${overlay.view ?? "all"}`;
  return overlay.type;
}

export function getRootOverlayInitialIndex(overlay: RootOwnedOverlay): number {
  if (overlay.type === "episode_picker" || overlay.type === "season_picker") {
    const initial = overlay.initialIndex ?? 0;
    return Number.isFinite(initial) && initial >= 0 ? initial : -1;
  }
  return 0;
}

export function buildRootGenericPickerOptions(
  overlay: Extract<
    RootOwnedOverlay,
    | { type: "season_picker" }
    | { type: "episode_picker" }
    | { type: "subtitle_picker" }
    | { type: "recommendation_picker" }
  >,
): readonly ShellPickerOption<string>[] {
  return overlay.options.map((option) => ({
    value: option.value,
    label: option.label,
    detail: option.detail,
    previewBody: option.previewBody,
    previewImageUrl: option.previewImageUrl,
    tone: option.tone,
    badge: option.badge,
  }));
}

export function getRootOverlayTitle(overlay: RootOwnedOverlay, _state: SessionState): string {
  if (overlay.type === "help") return "Help";
  if (overlay.type === "guide") return overlay.view === "new" ? "What's new" : "Guide";
  if (overlay.type === "about") return "About";
  if (overlay.type === "diagnostics") return "Diagnostics";
  if (overlay.type === "library") return "Downloads";
  if (overlay.type === "saved") return "Saved";
  if (overlay.type === "history") return "History";
  if (overlay.type === "youtube-list") return overlay.title;
  if (overlay.type === "queue") return "Queue";
  if (overlay.type === "notifications") return "Notifications";
  if (overlay.type === "calendar") return "Calendar";
  if (overlay.type === "settings") return "Settings";
  if (overlay.type === "season_picker") return "Choose season";
  if (overlay.type === "episode_picker") return "Choose episode";
  if (overlay.type === "subtitle_picker") return "Choose subtitles";
  if (overlay.type === "recommendation_picker") return "Recommendations";
  if (overlay.type === "tracks_panel") return "Tracks";
  return "Sources";
}
