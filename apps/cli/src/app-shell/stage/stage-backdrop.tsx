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
import { buildKittyRasterTransmission, withKittyStream } from "@/image/kitty-transport";
import { preparePoster } from "@/image/native-image";
import { useEffect, useState, useSyncExternalStore } from "react";

import { plainModeEnabled } from "../plain-mode";
import { allocKittyImageId } from "../poster-renderer";
import { fetchPosterSource } from "../poster-source-cache";
import { palette } from "../shell-theme";
import { sixelOverlayManager } from "../sixel-overlay";
import { heldPicture, holdPicture, onPicturesLost, showPicture } from "../terminal-pictures";
import { createPictureHandover } from "./picture-handover";
import { parseHexColor, shadeStageArtwork, type StageLook } from "./stage-scrim";
import { setStagePicture } from "./stage-store";

const OVERLAY_ID = "stage-backdrop";
/** Below every cell that paints its own background, per the Kitty graphics protocol. */
const BEHIND_TEXT = -1_073_741_825;
const FALLBACK_CELL: CellPixels = { width: 10, height: 20 };
/** Shaded artwork has no fine detail left to lose; half size sends a quarter of the bytes. */
const DETAIL = 0.5;
const MAX_WIDTH_PX = 960;
/** A window being dragged has stopped once this long passes without a new size. */
const SETTLE_MS = 150;

type Backdrop = {
  readonly url: string;
  readonly look: StageLook;
  readonly ground: string;
  readonly columns: number;
  readonly rows: number;
  readonly cell: CellPixels;
};

type Placed = {
  readonly backdrop: Backdrop;
  readonly imageId: number;
  /** Lets the terminal free it when the room is needed. */
  readonly letGo: () => void;
};

let placed: Placed | null = null;

const handover = createPictureHandover(() => {
  sixelOverlayManager.unregister(OVERLAY_ID);
  placed?.letGo();
  placed = null;
  setStagePicture(false);
});

function backdropKey({ url, look, ground, columns, rows, cell }: Backdrop): string {
  return `backdrop:${url}:${look}:${ground}:${columns}x${rows}:${cell.width}x${cell.height}`;
}

function sameArtwork(a: Backdrop | undefined, b: Backdrop): boolean {
  return a?.url === b.url && a.look === b.look && a.ground === b.ground;
}

/** The terminal stretches the picture over the cells, so any size it has will do. */
function place(imageId: number, backdrop: Backdrop): void {
  const { columns, rows } = backdrop;
  const letGo = showPicture(imageId);
  placed?.letGo();
  placed = { backdrop, imageId, letGo };
  sixelOverlayManager.commit(OVERLAY_ID, {
    rect: { x: 0, y: 0, width: columns, height: rows },
    sixel: `\x1b_Ga=p,i=${imageId},p=1,q=2,C=1,c=${columns},r=${rows},z=${BEHIND_TEXT};\x1b\\`,
    kitty: { imageId, transmission: "", kept: true },
    repaintAfterInkRender: false,
  });
  setStagePicture(true);
}

/** Null when there is no artwork to show, or when nobody wants it any more. */
async function sendBackdrop(backdrop: Backdrop, signal: AbortSignal): Promise<number | null> {
  const { url, look, columns, rows, cell } = backdrop;
  const ground = parseHexColor(backdrop.ground);
  if (!ground) return null;
  const fit = Math.min(DETAIL, MAX_WIDTH_PX / Math.max(1, columns * cell.width));
  const width = Math.max(1, Math.round(columns * cell.width * fit));
  const height = Math.max(1, Math.round(rows * cell.height * fit));

  const source = await fetchPosterSource(url, { cols: columns, variant: "detail", signal });
  if (!source || signal.aborted) return null;
  const longest = Math.max(width, height) * 2;
  const bounds = { maxWidthPx: longest, maxHeightPx: longest };
  const prepared = await preparePoster(source.bytes, bounds, signal);
  if (!prepared || signal.aborted) return null;
  const rgb = shadeStageArtwork({ image: prepared.image, look, width, height, columns, ground });
  const imageId = allocKittyImageId(true);
  const transmission = await buildKittyRasterTransmission({ rgb, width, height }, imageId);
  // Written even if the page has moved on: it is ready if they come back.
  await withKittyStream(async () => void process.stdout.write(transmission));
  return holdPicture(backdropKey(backdrop), { imageId, bytes: width * height * 4 }).imageId;
}

function leavePicture(token: symbol): void {
  handover.leave(token, placed !== null);
}

/**
 * For a screen that paints its own pictures. The last backdrop comes down at
 * once, and the screen that owned it can no longer switch pictures off.
 */
export function takeOverStagePicture(): () => void {
  const token = Symbol("own-picture");
  handover.release();
  handover.claim(token);
  setStagePicture(supportsStageBackdrop());
  return () => handover.leave(token, false);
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
    handover.claim(token);
    const backdrop = { url: shown, look, ground, columns, rows, cell: cell ?? FALLBACK_CELL };
    const controller = new AbortController();
    const { signal } = controller;
    const paint = async () => {
      const held = heldPicture(backdropKey(backdrop))?.imageId;
      const imageId = held ?? (await sendBackdrop(backdrop, signal));
      if (signal.aborted) return;
      if (imageId !== null) place(imageId, backdrop);
      // The last title's picture must not stand in for this one's.
      else if (!sameArtwork(placed?.backdrop, backdrop)) handover.release();
    };
    const repaint = () => {
      void paint().catch((error) => {
        debugImage(`Stage backdrop failed: ${String(error)}`);
        if (!signal.aborted && !sameArtwork(placed?.backdrop, backdrop)) handover.release();
      });
    };
    let settle: ReturnType<typeof setTimeout> | undefined;
    if (placed && sameArtwork(placed.backdrop, backdrop) && !heldPicture(backdropKey(backdrop))) {
      // Only the window changed. The picture on screen follows it now, and a
      // sharper one is made once the window stops.
      place(placed.imageId, backdrop);
      settle = setTimeout(repaint, SETTLE_MS);
    } else {
      repaint();
    }
    const unsubscribe = onPicturesLost(repaint);
    return () => {
      clearTimeout(settle);
      unsubscribe();
      controller.abort();
    };
  }, [shown, look, columns, rows, cell, ground, token]);

  return null;
}
