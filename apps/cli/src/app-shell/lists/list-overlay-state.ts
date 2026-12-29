import type { Container } from "@/container";
import type { SessionState } from "@/domain/session/SessionState";

import type { RootOwnedOverlay } from "../root-shell-state";

/** The overlays that are lists of your own things. */
export type ListOverlayState = Extract<
  RootOwnedOverlay,
  {
    type: "history" | "youtube-list" | "queue" | "saved" | "library" | "notifications" | "calendar";
  }
>;

/** Everything else that covers the screen. */
export type PanelOverlayState = Exclude<RootOwnedOverlay, ListOverlayState>;

export type ListOverlayProps = {
  readonly overlay: ListOverlayState;
  readonly state: SessionState;
  readonly container: Container;
};

const LIST_OVERLAYS: ReadonlySet<RootOwnedOverlay["type"]> = new Set([
  "history",
  "youtube-list",
  "queue",
  "saved",
  "library",
  "notifications",
  "calendar",
]);

export function isListOverlay(overlay: RootOwnedOverlay): overlay is ListOverlayState {
  return LIST_OVERLAYS.has(overlay.type);
}
