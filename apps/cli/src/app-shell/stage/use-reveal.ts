// Draws a page's charts in once, as the page opens

import { reducedMotionEnabled } from "../motion-policy";
import { useFrameTick } from "../primitives/SakuraPetal";

const FRAMES = 10;
const FRAME_MS = 45;

/** 0 to 1 over the first half second, quick then settling. 1 at once where motion is off. */
export function useReveal(): number {
  const frame = useFrameTick(true, FRAME_MS, FRAMES);
  if (reducedMotionEnabled()) return 1;
  return 1 - (1 - Math.min(1, frame / FRAMES)) ** 3;
}
