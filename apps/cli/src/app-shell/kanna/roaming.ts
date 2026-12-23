// Whether she is out on the screen, for everything that would otherwise draw a
// second fox, and the way the `/kanna` command reaches her.

import type { SessionState } from "@/domain/session/SessionState";
import type { KannaScene } from "@kunai/design/kanna";

type Out = { readonly drawn: () => void; readonly call: () => void };

let out: Out | null = null;
const listeners = new Set<() => void>();

/** She is out until the returned function is called. */
export function kannaIsOut(kanna: Out): () => void {
  out = kanna;
  for (const listener of listeners) listener();
  return () => {
    if (out !== kanna) return;
    out = null;
    for (const listener of listeners) listener();
  };
}

export const kannaRoams = (): boolean => out !== null;

export function subscribeKannaRoams(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Ink has put a frame on screen. */
export function kannaAfterInkRender(): void {
  out?.drawn();
}

/** False when she is not walking about here, so there is nobody to call over. */
export function callKanna(): boolean {
  out?.call();
  return out !== null;
}

let shown: KannaScene | null = null;
const audience = new Set<() => void>();

/** A page with news of its own gives her that instead. Null hands her back. */
export function showKanna(scene: KannaScene | null): void {
  if (scene === shown) return;
  shown = scene;
  for (const listener of audience) listener();
}

export const shownToKanna = (): KannaScene | null => shown;

export function subscribeShownToKanna(listener: () => void): () => void {
  audience.add(listener);
  return () => {
    audience.delete(listener);
  };
}

/** What the session is doing, in the only terms she cares about. */
export function sceneFor(state: Pick<SessionState, "playbackStatus" | "searchState">): KannaScene {
  switch (state.playbackStatus) {
    case "loading":
      return "searching";
    case "ready":
    case "buffering":
      return "found";
    case "playing":
    case "paused":
    case "seeking":
    case "stalled":
      return "watching";
    case "error":
      return "failed";
    default:
      return state.searchState === "loading" ? "searching" : "free";
  }
}
