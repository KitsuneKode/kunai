// One picture, passed from screen to screen
//
// A screen that goes away leaves its picture up for a moment, so the next one
// takes over without a black frame between. If nobody does, the picture goes.

import { plainTimerAllowed } from "../plain-mode";

/** Long enough for the next screen to mount and claim the picture; too short to notice. */
const HANDOVER_MS = 150;

export function createPictureHandover(drop: () => void) {
  let owner: symbol | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const release = () => {
    clearTimeout(timer);
    timer = undefined;
    owner = null;
    drop();
  };
  return {
    claim(token: symbol): void {
      clearTimeout(timer);
      timer = undefined;
      owner = token;
    },
    /** Without a picture up there is nothing to hold on to. */
    leave(token: symbol, pictureUp: boolean): void {
      if (owner !== token) return;
      clearTimeout(timer);
      if (pictureUp && plainTimerAllowed("functional")) timer = setTimeout(release, HANDOVER_MS);
      else release();
    },
    release,
  };
}
