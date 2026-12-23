// What the app root has to know about the surface on screen
//
// A stage surface draws its own top line and may put a picture behind the text.
// The root then drops its header, and stops painting a background colour: a
// painted cell would cover the picture.

import { useEffect, useLayoutEffect, useSyncExternalStore } from "react";

type StageState = {
  readonly mounted: number;
  readonly picture: boolean;
  /** One surface has the whole screen: no margins, no notices, no Kanna. */
  readonly bare: boolean;
  /** Goes up when the colours changed under a surface that is still on screen. */
  readonly tint: number;
};

let state: StageState = { mounted: 0, picture: false, bare: false, tint: 0 };
const listeners = new Set<() => void>();

function update(next: StageState): void {
  if (
    next.mounted === state.mounted &&
    next.picture === state.picture &&
    next.bare === state.bare &&
    next.tint === state.tint
  )
    return;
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

/** Everything on screen reads its colours again. */
export function repaintStage(): void {
  update({ ...state, tint: state.tint + 1 });
}

/** Take the whole screen, edge to edge, until the surface unmounts. */
export function useStageBare(): void {
  useEffect(() => {
    update({ ...state, bare: true });
    return () => update({ ...state, bare: false });
  }, []);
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
