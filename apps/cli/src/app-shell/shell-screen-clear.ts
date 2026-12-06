import { undisplayPlacementsKeepCache } from "@/app-shell/image-pane";

import { shouldSuppressRedraw } from "./plain-mode";

let clearMountedFrame: (() => void) | undefined;

/** Only out-of-band pixel overlays need the host to erase the old frame. */
export function setMountedFrameClear(clear?: () => void): void {
  clearMountedFrame = clear;
}

/**
 * Kitty/Ghostty image cleanup without full-frame ANSI clear (hot paths).
 * Placements only — the source/prepared byte caches stay warm so a surface
 * transition does not cold-start the whole poster pipeline.
 */
export function clearShellScreenArtifacts(): void {
  if (shouldSuppressRedraw() || !process.stdout.isTTY) return;
  undisplayPlacementsKeepCache();
}

/** Release graphics before switching content. Ink owns text and cursor state. */
export function clearRootContentTransitionFrame(): void {
  if (!process.stdout.isTTY) return;
  undisplayPlacementsKeepCache();
  clearMountedFrame?.();
}
