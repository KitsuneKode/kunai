import { Box, measureElement, Text } from "ink";
import type { DOMElement } from "ink";
import React, { useEffect, useLayoutEffect, useRef, useState } from "react";

import type { PosterResult } from "./poster-types";
import { useRootContentSuspended } from "./RootContentSuspension";
import { sixelOverlayManager } from "./sixel-overlay";

/**
 * Reserves a measured Ink rectangle for a graphics overlay. The rectangle contains
 * no text by design: Ink clears it once, the overlay manager paints the pixels
 * after that frame has reached the terminal, and later text is written around it.
 */
export function SixelPosterPane({
  poster,
  repaintAfterInkRender = true,
}: {
  readonly poster: Extract<PosterResult, { kind: "sixel" }>;
  readonly repaintAfterInkRender?: boolean;
}) {
  const ref = useRef<DOMElement>(null);
  // Owner token for this mount: slotted overlay ids are shared across
  // surfaces, so unmount cleanup must only release its own registration.
  const [ownerId] = useState(() => Math.random().toString(36).slice(2));

  const lastStateRef = useRef<{
    rect: { x: number; y: number; width: number; height: number };
    sixel: string;
    repaint: boolean;
  } | null>(null);

  // A page kept behind another still renders, and a picture ignores what hides it.
  const suspended = useRootContentSuspended();
  // A layout effect is cleaned up before the frame without this pane is written.
  useLayoutEffect(() => {
    if (suspended) return;
    return () => {
      lastStateRef.current = null;
      sixelOverlayManager.unregister(poster.overlayId, ownerId);
    };
  }, [poster.overlayId, ownerId, suspended]);

  useEffect(() => {
    const node = ref.current;
    if (!node || suspended) return;
    const rect = measureElement(node);
    if (rect.width <= 0 || rect.height <= 0) return;

    const last = lastStateRef.current;
    const rectChanged =
      !last ||
      last.rect.x !== rect.x ||
      last.rect.y !== rect.y ||
      last.rect.width !== rect.width ||
      last.rect.height !== rect.height;
    const sixelChanged = !last || last.sixel !== poster.sixel;
    const repaintChanged = !last || last.repaint !== repaintAfterInkRender;

    if (rectChanged || sixelChanged || repaintChanged) {
      lastStateRef.current = { rect, sixel: poster.sixel, repaint: repaintAfterInkRender };
      sixelOverlayManager.commit(poster.overlayId, {
        rect,
        sixel: poster.sixel,
        kitty: poster.kitty,
        repaintAfterInkRender,
        owner: ownerId,
        measure: () => (ref.current ? measureElement(ref.current) : null),
      });
    }
    // No dependency list: a sibling's line wrap can move this pane without
    // changing poster props, and a measured overlay must follow that movement.
  });

  return <Box ref={ref} width={poster.cols} height={poster.rows} />;
}

/** Standard poster output for measured overlays and in-frame text. */
export function PosterOutput({
  poster,
  repaintAfterInkRender = true,
}: {
  readonly poster: PosterResult;
  readonly repaintAfterInkRender?: boolean;
}) {
  if (poster.kind === "none") return null;
  if (poster.kind === "sixel") {
    return <SixelPosterPane poster={poster} repaintAfterInkRender={repaintAfterInkRender} />;
  }
  return <Text>{poster.placeholder}</Text>;
}
