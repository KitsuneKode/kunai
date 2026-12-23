// A title several rows tall
//
// Kitty can draw text at a multiple of its cell size (OSC 66). Ink knows
// nothing about that, so it renders the title at normal size with blank rows
// under it, and the overlay manager writes the large version over the same
// cells once the frame is out. Everywhere else the bold line is the title.
//
// Ink's own copy also cleans up: when the next surface rewrites that first row,
// the terminal drops the whole large glyph along with it.

import { getProbedGraphicsSupport } from "@/image/probe";
import { Box, type DOMElement, measureElement, Text } from "ink";
import React, { useEffect, useRef } from "react";

import { plainModeEnabled } from "../plain-mode";
import { useRootContentSuspended } from "../RootContentSuspension";
import { measureColumns, sanitizeTerminalText, truncateLine } from "../shell-text";
import { palette } from "../shell-theme";
import { sixelOverlayManager } from "../sixel-overlay";
import { parseHexColor, type Rgb } from "./stage-scrim";
import { useStageState } from "./stage-store";

const OVERLAY_ID = "stage-title";

/** The title that has the large glyphs now. A page left under another gives them up. */
let holder: symbol | null = null;

function release(who: symbol): void {
  if (holder !== who) return;
  holder = null;
  sixelOverlayManager.unregister(OVERLAY_ID);
}

export function supportsLargeTitles(): boolean {
  return !plainModeEnabled() && getProbedGraphicsSupport()?.textSizing === true;
}

/** The largest size, up to `wanted`, at which the whole title fits on one line. */
export function titleScale(title: string, width: number, wanted: number): number {
  if (!supportsLargeTitles()) return 1;
  const columns = measureColumns(title);
  for (let scale = wanted; scale > 1; scale -= 1) {
    if (columns * scale <= width) return scale;
  }
  return 1;
}

/** How many rows tall each title on screen is really drawn, which Ink cannot tell. */
const drawnScale = new WeakMap<DOMElement, number>();

export const titleScaleOf = (node: DOMElement): number => drawnScale.get(node) ?? 1;

const sgr = (layer: 38 | 48, color: Rgb | null): string =>
  color ? `\x1b[${layer};2;${color.join(";")}m` : "";

/** Blank the block on its own ground, then draw the title over it. */
export function largeTitleSequence(input: {
  readonly title: string;
  readonly scale: number;
  readonly width: number;
  readonly color: Rgb | null;
  readonly ground: Rgb | null;
}): string {
  const { title, scale, width, color, ground } = input;
  const ink = `\x1b[1m${sgr(38, color)}`;
  if (scale === 1) return `\x1b[0m${sgr(48, ground)}\x1b[${width}X${ink}${title}\x1b[0m`;
  // `ECH` blanks in place, so a full-width block cannot wrap at the right edge.
  const cleared = Array.from({ length: scale }, () => `\x1b[${width}X`).join("\x1b[1B");
  return `\x1b[0m${sgr(48, ground)}${cleared}\x1b[${scale - 1}A${ink}\x1b]66;s=${scale};${title}\x07\x1b[0m`;
}

export function StageTitle({
  title,
  width,
  size = 2,
}: {
  readonly title: string;
  readonly width: number;
  readonly size?: 1 | 2 | 3 | 4;
}) {
  const ref = useRef<DOMElement>(null);
  const text = sanitizeTerminalText(title);
  const scale = titleScale(text, width, size);
  const { picture } = useStageState();
  const covered = useRootContentSuspended();
  const self = useRef(Symbol(OVERLAY_ID)).current;
  // One row is written too. Ink does not repaint a row it believes unchanged, so
  // a title that shrinks in place would vanish with the large glyphs it replaces.
  const sequence =
    supportsLargeTitles() && !covered
      ? largeTitleSequence({
          title: scale > 1 ? text : truncateLine(text, width),
          scale,
          width,
          color: parseHexColor(palette.text),
          ground: picture ? null : parseHexColor(palette.bg),
        })
      : null;

  useEffect(() => () => release(self), [self]);
  useEffect(() => {
    if (ref.current) drawnScale.set(ref.current, scale);
    const measure = () => (ref.current ? measureElement(ref.current) : null);
    const rect = sequence ? measure() : null;
    if (!sequence || !rect || rect.width <= 0 || rect.height <= 0) {
      release(self);
      return;
    }
    holder = self;
    sixelOverlayManager.register(OVERLAY_ID, { rect, sixel: sequence, measure });
    // No dependency list: a sibling can move this row without changing its props.
  });

  return (
    <Box ref={ref} width={width} height={scale} flexShrink={0} flexDirection="column">
      <Text bold color={palette.text}>
        {truncateLine(text, width)}
      </Text>
    </Box>
  );
}
