// The picture behind the text
//
// Only a Kitty or Ghostty session on its own TTY gets one: those terminals can
// place an image below the text layer. tmux cannot, and other image protocols
// paint over the text, so there the surface keeps its plain ground and shows
// artwork beside the words instead.

import { detectImageCapability } from "@/image";
import {
  getTerminalCellPixels,
  subscribeTerminalCellPixels,
  type CellPixels,
} from "@/image/cell-size";
import { debugImage } from "@/image/debug";
import { buildKittyRasterTransmission } from "@/image/kitty-transport";
import { preparePoster } from "@/image/native-image";
import { useEffect, useState, useSyncExternalStore } from "react";

import { plainModeEnabled, plainTimerAllowed } from "../plain-mode";
import { allocKittyImageId, onTerminalImagesWiped } from "../poster-renderer";
import { fetchPosterSource } from "../poster-source-cache";
import { palette } from "../shell-theme";
import { sixelOverlayManager } from "../sixel-overlay";
import { parseHexColor, shadeStageArtwork, type StageLook } from "./stage-scrim";
import { setStagePicture } from "./stage-store";

const OVERLAY_ID = "stage-backdrop";
/** Below every cell that paints its own background, per the Kitty graphics protocol. */
const BEHIND_TEXT = -1_073_741_825;
const FALLBACK_CELL: CellPixels = { width: 10, height: 20 };
/** Shaded artwork has no fine detail left to lose; half size sends a quarter of the bytes. */
const DETAIL = 0.5;
const MAX_WIDTH_PX = 960;

/** Long enough for the next screen to mount and claim the picture; too short to notice. */
const HANDOVER_MS = 150;

/**
 * One picture, passed from screen to screen. A screen that goes away leaves it
 * up for a moment, so the next one takes over without a black frame between.
 */
let owner: symbol | null = null;
let pictureUrl: string | null = null;
let handover: ReturnType<typeof setTimeout> | undefined;

function dropPicture(): void {
  clearTimeout(handover);
  owner = null;
  pictureUrl = null;
  setStagePicture(false);
  sixelOverlayManager.unregister(OVERLAY_ID);
}

function claimPicture(token: symbol): void {
  clearTimeout(handover);
  owner = token;
}

function leavePicture(token: symbol): void {
  if (owner !== token) return;
  clearTimeout(handover);
  if (pictureUrl === null || !plainTimerAllowed("functional")) dropPicture();
  else handover = setTimeout(dropPicture, HANDOVER_MS);
}

export function supportsStageBackdrop(): boolean {
  if (plainModeEnabled()) return false;
  const capability = detectImageCapability();
  return (
    capability.available &&
    capability.renderer === "kitty-native" &&
    !capability.kittyPassthrough &&
    (capability.terminal === "kitty" || capability.terminal === "ghostty") &&
    parseHexColor(palette.bg) !== null
  );
}

export function StageBackdrop({
  url,
  look,
  columns,
  rows,
  active = true,
}: {
  readonly url: string | undefined;
  readonly look: StageLook;
  readonly columns: number;
  readonly rows: number;
  readonly active?: boolean;
}) {
  const cell = useSyncExternalStore(subscribeTerminalCellPixels, getTerminalCellPixels);
  const shown = active && supportsStageBackdrop() ? url : undefined;
  const ground = palette.bg;

  const [token] = useState(() => Symbol("stage-backdrop"));

  useEffect(() => () => leavePicture(token), [token]);

  useEffect(() => {
    if (!shown) {
      leavePicture(token);
      return;
    }
    claimPicture(token);
    const controller = new AbortController();
    const paint = async () => {
      const color = parseHexColor(ground);
      if (!color) return;
      const { width: cellWidth, height: cellHeight } = cell ?? FALLBACK_CELL;
      const fit = Math.min(DETAIL, MAX_WIDTH_PX / Math.max(1, columns * cellWidth));
      const width = Math.max(1, Math.round(columns * cellWidth * fit));
      const height = Math.max(1, Math.round(rows * cellHeight * fit));
      const { signal } = controller;

      const source = await fetchPosterSource(shown, { cols: columns, variant: "detail", signal });
      if (signal.aborted) return;
      // Nothing to replace the last screen's picture with, so it goes.
      if (!source) return pictureUrl === shown ? undefined : dropPicture();
      const longest = Math.max(width, height) * 2;
      const prepared = await preparePoster(
        source.bytes,
        { maxWidthPx: longest, maxHeightPx: longest },
        signal,
      );
      if (!prepared || signal.aborted) return;
      const rgb = shadeStageArtwork({
        image: prepared.image,
        look,
        width,
        height,
        columns,
        ground: color,
      });
      const imageId = allocKittyImageId(true);
      const transmission = await buildKittyRasterTransmission({ rgb, width, height }, imageId);
      if (signal.aborted) return;
      sixelOverlayManager.commit(OVERLAY_ID, {
        rect: { x: 0, y: 0, width: columns, height: rows },
        sixel: `\x1b_Ga=p,i=${imageId},p=1,q=2,C=1,c=${columns},r=${rows},z=${BEHIND_TEXT};\x1b\\`,
        kitty: { imageId, transmission },
        repaintAfterInkRender: false,
      });
      pictureUrl = shown;
      setStagePicture(true);
    };
    const repaint = () => {
      void paint().catch((error) => debugImage(`Stage backdrop failed: ${String(error)}`));
    };
    repaint();
    // A cleared screen takes the picture with it.
    const unsubscribe = onTerminalImagesWiped(repaint);
    return () => {
      unsubscribe();
      controller.abort();
    };
  }, [shown, look, columns, rows, cell, ground, token]);

  return null;
}
