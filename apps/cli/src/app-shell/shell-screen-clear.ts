import { useStdout } from "ink";
import { useEffect } from "react";

import { plainModeEnabled } from "./plain-mode";
import { resendPictures } from "./terminal-pictures";
import { readStdoutDimensions } from "./use-viewport-policy";

/** The home corner, then everything below it. `ESC[2J` would push the frame into scrollback. */
const WIPE = "\x1b[H\x1b[J";
/** A window being dragged has stopped once this long passes without a new size. */
const SETTLE_MS = 60;

let clearMountedFrame: (() => void) | undefined;
let repaintMountedFrame: (() => void) | undefined;

/** Only pictures drawn over the text need the host to erase the old frame. */
export function setMountedFrameClear(clear?: () => void): void {
  clearMountedFrame = clear;
}

/** Draw every letter again. Ink alone writes only the lines it thinks have changed. */
export function repaintFrame(): void {
  repaintMountedFrame?.();
}

/** Ctrl+L: another program wrote over the terminal. Draw every letter and picture again. */
export function redrawScreen(): void {
  if (plainModeEnabled() || !process.stdout.isTTY) return;
  resendPictures();
  repaintFrame();
}

/**
 * Keep the frame whole when the window changes size.
 *
 * Kitty wraps the old rows when a window gets narrower. That moves the cursor and
 * leaves the wrapped halves on rows Ink takes for blank, so they stay until
 * something else is written there.
 */
export function useWholeFrame(): void {
  const { stdout, write } = useStdout();
  useEffect(() => {
    if (plainModeEnabled()) return undefined;
    const repaint = () => write(WIPE);
    repaintMountedFrame = repaint;
    let columns = readStdoutDimensions(stdout).cols;
    let settle: ReturnType<typeof setTimeout> | undefined;
    const resized = () => {
      // Before Ink hears of the new size, so its next frame starts on a clean screen.
      const next = readStdoutDimensions(stdout).cols;
      if (next < columns) stdout.write(WIPE);
      columns = next;
      clearTimeout(settle);
      settle = setTimeout(repaint, SETTLE_MS);
    };
    stdout.prependListener("resize", resized);
    return () => {
      clearTimeout(settle);
      stdout.off("resize", resized);
      if (repaintMountedFrame === repaint) repaintMountedFrame = undefined;
    };
  }, [stdout, write]);
}

/** One page is about to replace another. Ink owns text and cursor state. */
export function clearRootContentTransitionFrame(): void {
  if (process.stdout.isTTY) clearMountedFrame?.();
}
