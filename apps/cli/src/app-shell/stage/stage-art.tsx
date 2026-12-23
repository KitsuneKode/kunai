// The picture beside the words
//
// Sixel, inline images and colour blocks are drawn in the cells themselves, so
// text cannot sit on top of them. Those terminals get the same wide artwork in a
// pane of its own, faded into the page on every side.

import { detectImageCapability } from "@/image";
import { Box } from "ink";
import React from "react";

import { plainModeEnabled } from "../plain-mode";
import { palette } from "../shell-theme";
import { PosterOutput } from "../SixelPosterPane";
import { usePosterPreview } from "../use-poster-preview";
import { supportsStageBackdrop } from "./stage-backdrop";

/** Smaller than this it is a smudge. */
const MIN_COLUMNS = 24;
const MIN_ROWS = 7;

export function supportsStageArt(): boolean {
  return !plainModeEnabled() && !supportsStageBackdrop() && detectImageCapability().available;
}

/** The terminal shows wide artwork, behind the words or beside them. */
export function showsStageArtwork(): boolean {
  return supportsStageBackdrop() || supportsStageArt();
}

/** Rows a wide picture takes at this width, up to `most`. Zero when it does not fit. */
export function stageArtRows(columns: number, most: number): number {
  const rows = Math.min(most, Math.round((columns * 9) / 32));
  return columns >= MIN_COLUMNS && rows >= MIN_ROWS && supportsStageArt() ? rows : 0;
}

/** Narrower than this the words need the whole page. */
const MIN_BESIDE = 64;

/** A picture to the right of the words, and the width it leaves them. */
export function stageArtBeside(url: string | undefined, width: number, most: number) {
  const columns = Math.floor(width * 0.54);
  const rows = url && width >= MIN_BESIDE ? stageArtRows(columns, most) : 0;
  return { url, columns, rows, textWidth: rows > 0 ? width - columns - 2 : width };
}

export function StageArt({
  url,
  columns,
  rows,
  active = true,
}: {
  readonly url: string | undefined;
  readonly columns: number;
  /** From `stageArtRows`. */
  readonly rows: number;
  readonly active?: boolean;
}) {
  const { poster } = usePosterPreview(url, {
    rows,
    cols: columns,
    enabled: active && rows > 0 && Boolean(url),
    debounceMs: 40,
    variant: "detail",
    placementSlot: "stage-art",
    fadeInto: palette.bg,
  });
  if (rows === 0) return null;
  // Held open, so nothing moves when the picture lands.
  return (
    <Box width={columns} height={rows} flexShrink={0} overflow="hidden">
      <PosterOutput poster={poster} />
    </Box>
  );
}
