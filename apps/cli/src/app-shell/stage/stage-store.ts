// What the app root has to know about the surface on screen
//
// A stage surface draws its own top line and may put a picture behind the text.
// The root then drops its header, and stops painting a background colour: a
// painted cell would cover the picture.

import { useLayoutEffect, useSyncExternalStore } from "react";

type StageState = { readonly mounted: number; readonly picture: boolean };

let state: StageState = { mounted: 0, picture: false };
const listeners = new Set<() => void>();

function update(next: StageState): void {
  if (next.mounted === state.mounted && next.picture === state.picture) return;
  state = next;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function setStagePicture(picture: boolean): void {
  update({ ...state, picture });
}

export function useStageState(): StageState {
  return useSyncExternalStore(subscribe, () => state);
}

/** Hold the root's header back while this surface is on screen. */
export function useStageMounted(active: boolean): void {
  // Before the first paint, or the header blinks in for one frame.
  useLayoutEffect(() => {
    if (!active) return;
    update({ ...state, mounted: state.mounted + 1 });
    return () => update({ ...state, mounted: state.mounted - 1 });
  }, [active]);
}
