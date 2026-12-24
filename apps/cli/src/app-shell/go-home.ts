// One step back to the first screen, from anywhere
//
// Every page used to be left one Esc at a time. This closes whatever is open,
// stops what is playing (the place is kept, as with any stop) and asks Browse
// for its home. Browse may not be mounted yet, so the request waits for it.

import type { Container } from "@/container";
import { isPlaybackSessionActive } from "@/domain/session/SessionState";

import { cancelAllRootOverlays } from "./cancel-root-overlay";
import {
  forceCloseRootContent,
  getRootContentSession,
  settleRootContentSessionWithFallback,
} from "./root-content-state";
import type { PlaybackShellResult } from "./types";

let wanted = false;
const listeners = new Set<() => void>();

export function subscribeHomeRequest(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export const isHomeRequested = (): boolean => wanted;

/** Browse shows its home and the request is over. */
export const clearHomeRequest = (): void => setWanted(false);

function setWanted(next: boolean): void {
  wanted = next;
  for (const listener of listeners) listener();
}

/** Whoever stops the player says where Browse should open afterwards. */
export const requestHome = (): void => setWanted(true);

export type GoHomeDeps = {
  readonly stateManager: Pick<Container["stateManager"], "getState" | "dispatch">;
  readonly workControl: Pick<Container["workControl"], "cancelActive">;
  readonly playerControl: Pick<Container["playerControl"], "returnToSearchFromPlayback">;
};

export function goHome({ stateManager, workControl, playerControl }: GoHomeDeps): "handled" {
  const { activeModals, playbackStatus } = stateManager.getState();
  if (activeModals.length > 0) cancelAllRootOverlays(activeModals, stateManager);
  requestHome();
  // Browse may open again on what the session remembers, so that goes as well.
  stateManager.dispatch({ type: "RESET_SEARCH" });

  const kind = getRootContentSession()?.kind;
  if (kind === "picker") settleRootContentSessionWithFallback();
  if (isPlaybackSessionActive(playbackStatus)) {
    // Before a player exists there is only the search for a stream to stop.
    workControl.cancelActive("go-home");
    void playerControl.returnToSearchFromPlayback("go-home");
  } else if (kind === "post-playback") {
    forceCloseRootContent<PlaybackShellResult>("back-to-search");
  }
  return "handled";
}
