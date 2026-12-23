// Poster output that needs no external binary.
//
// A cell shows two colours, one for its glyph and one for its ground. Half blocks
// give each colour the top or the bottom. Quarter blocks look at all four corners
// and let the two colours take whichever corners suit them, which draws an edge
// where it is instead of at the nearest cell. A cell is about twice as tall as it
// is wide, so half a cell is close to square and shapes keep their proportions.
//
// This is the universal fallback: it works on any truecolour terminal.

import type { DecodedImage } from "../decode";
import type { ImageRenderOptions } from "../types";

/** Indexed by the corners the glyph fills: 1 top left, 2 top right, 4 bottom left, 8 bottom right. */
const GLYPHS = [..." ▘▝▀▖▌▞▛▗▚▐▜▄▙▟█"];
const UPPER_HALF = 3;
const LOWER_HALF = 12;
const EVERY_CORNER = 15;
/** Each way to split four corners in two, once. */
const SPLITS = [UPPER_HALF, 1, 2, 4, 5, 6, 7] as const;
const RESET = "[0m";

/** Below this alpha a pixel is treated as absent rather than blended to black. */
const ALPHA_VISIBILITY_THRESHOLD = 8;

type Rgb = { readonly r: number; readonly g: number; readonly b: number };

/** A transparent pixel, distinguished from a black one so we can leave the cell bare. */
const TRANSPARENT: Rgb | null = null;

export function parseSizeSpec(size: string): { columns: number; rows: number } | null {
  const match = /^(\d+)x(\d+)$/.exec(size.trim());
  if (!match) return null;
  const columns = Number.parseInt(match[1] as string, 10);
  const rows = Number.parseInt(match[2] as string, 10);
  if (columns <= 0 || rows <= 0) return null;
  return { columns, rows };
}

/**
 * Fit `source` inside `maxWidth * maxHeight` preserving aspect ratio.
 * Never upscales: a poster smaller than the cell budget stays its own size
 * rather than turning into visible blocky artefacts.
 */
export function fitDimensions(
  source: { width: number; height: number },
  maxWidth: number,
  maxHeight: number,
): { width: number; height: number } {
  const scale = Math.min(maxWidth / source.width, maxHeight / source.height, 1);
  return {
    width: Math.max(1, Math.floor(source.width * scale)),
    height: Math.max(1, Math.floor(source.height * scale)),
  };
}

/**
 * Box-average downscale. Averaging every source pixel that lands in a target
 * cell keeps fine poster detail (text, faces) legible where nearest-neighbour
 * sampling would alias it into noise.
 */
export function resampleRgba(
  image: DecodedImage,
  targetWidth: number,
  targetHeight: number,
): Uint8Array {
  const output = new Uint8Array(targetWidth * targetHeight * 4);
  const xRatio = image.width / targetWidth;
  const yRatio = image.height / targetHeight;

  for (let y = 0; y < targetHeight; y += 1) {
    const sourceTop = Math.floor(y * yRatio);
    const sourceBottom = Math.max(sourceTop + 1, Math.floor((y + 1) * yRatio));

    for (let x = 0; x < targetWidth; x += 1) {
      const sourceLeft = Math.floor(x * xRatio);
      const sourceRight = Math.max(sourceLeft + 1, Math.floor((x + 1) * xRatio));

      let red = 0;
      let green = 0;
      let blue = 0;
      let alpha = 0;
      let samples = 0;

      for (let sy = sourceTop; sy < sourceBottom && sy < image.height; sy += 1) {
        for (let sx = sourceLeft; sx < sourceRight && sx < image.width; sx += 1) {
          const offset = (sy * image.width + sx) * 4;
          red += image.rgba[offset] as number;
          green += image.rgba[offset + 1] as number;
          blue += image.rgba[offset + 2] as number;
          alpha += image.rgba[offset + 3] as number;
          samples += 1;
        }
      }

      const target = (y * targetWidth + x) * 4;
      const divisor = samples === 0 ? 1 : samples;
      output[target] = Math.round(red / divisor);
      output[target + 1] = Math.round(green / divisor);
      output[target + 2] = Math.round(blue / divisor);
      output[target + 3] = Math.round(alpha / divisor);
    }
  }

  return output;
}

function pixelAt(rgba: Uint8Array, width: number, x: number, y: number): Rgb | null {
  const offset = (y * width + x) * 4;
  const alpha = rgba[offset + 3] as number;
  if (alpha < ALPHA_VISIBILITY_THRESHOLD) return TRANSPARENT;
  return {
    r: rgba[offset] as number,
    g: rgba[offset + 1] as number,
    b: rgba[offset + 2] as number,
  };
}

type Blend = { readonly color: Rgb; readonly error: number };
type Corners = readonly [Rgb | null, Rgb | null, Rgb | null, Rgb | null];

/** The colour that stands in for these corners, and how wrong it is in total. */
function blend(corners: Corners, mask: number): Blend {
  let r = 0;
  let g = 0;
  let b = 0;
  let count = 0;
  for (let at = 0; at < 4; at += 1) {
    const corner = corners[at];
    if (!corner || (mask & (1 << at)) === 0) continue;
    r += corner.r;
    g += corner.g;
    b += corner.b;
    count += 1;
  }
  const color = {
    r: Math.round(r / Math.max(1, count)),
    g: Math.round(g / Math.max(1, count)),
    b: Math.round(b / Math.max(1, count)),
  };
  let error = 0;
  for (let at = 0; at < 4; at += 1) {
    const corner = corners[at];
    if (!corner || (mask & (1 << at)) === 0) continue;
    error += (corner.r - color.r) ** 2 + (corner.g - color.g) ** 2 + (corner.b - color.b) ** 2;
  }
  return { color, error };
}

type Cell = { readonly mask: number; readonly ink: Rgb | null; readonly ground: Rgb | null };

function drawCell(corners: Corners, quarters: boolean): Cell {
  let visible = 0;
  for (let at = 0; at < 4; at += 1) if (corners[at]) visible |= 1 << at;
  if (visible === 0) return { mask: 0, ink: null, ground: null };
  if (visible !== EVERY_CORNER) {
    // A clear corner has to stay the ground: as ink it would be the text colour.
    const halves =
      (visible & UPPER_HALF ? UPPER_HALF : 0) | (visible & LOWER_HALF ? LOWER_HALF : 0);
    const mask = quarters ? visible : halves;
    return { mask, ink: blend(corners, mask).color, ground: null };
  }
  let best: Cell = { mask: UPPER_HALF, ink: null, ground: null };
  let least = Number.POSITIVE_INFINITY;
  for (const mask of quarters ? SPLITS : [UPPER_HALF]) {
    const ink = blend(corners, mask);
    const ground = blend(corners, EVERY_CORNER ^ mask);
    if (ink.error + ground.error >= least) continue;
    least = ink.error + ground.error;
    best = { mask, ink: ink.color, ground: ground.color };
  }
  return best;
}

/**
 * Build the escape-sequence body. Pure and exported so tests can assert on the
 * emitted colours without touching a real terminal. `quarters` needs a font with
 * the quadrant glyphs, which the old Windows console does not have.
 */
export function buildHalfBlockOutput(
  image: DecodedImage,
  options: ImageRenderOptions & { readonly quarters?: boolean },
): string {
  const spec = parseSizeSpec(options.size) ?? { columns: 30, rows: options.maxRows };
  const cellRows = Math.max(1, Math.min(spec.rows, options.maxRows));
  const fitted = fitDimensions(image, spec.columns, cellRows * 2);
  // An odd height would leave a half-painted final row.
  const height = fitted.height + (fitted.height % 2);
  const width = fitted.width * 2;
  const resampled = resampleRgba(image, width, height);

  const lines: string[] = [];
  for (let y = 0; y < height; y += 2) {
    let line = "";
    let ink: Rgb | null | undefined;
    let ground: Rgb | null | undefined;

    for (let x = 0; x < width; x += 2) {
      const cell = drawCell(
        [
          pixelAt(resampled, width, x, y),
          pixelAt(resampled, width, x + 1, y),
          pixelAt(resampled, width, x, y + 1),
          pixelAt(resampled, width, x + 1, y + 1),
        ],
        options.quarters ?? false,
      );
      if (cell.mask === 0) {
        if (ink !== undefined || ground !== undefined) line += RESET;
        ink = undefined;
        ground = undefined;
        line += " ";
        continue;
      }
      // Only re-emit an SGR sequence when the colour actually changes; a poster
      // has large flat regions and this roughly halves the bytes written.
      if (cell.ink && !sameColor(cell.ink, ink)) {
        line += `\x1b[38;2;${cell.ink.r};${cell.ink.g};${cell.ink.b}m`;
        ink = cell.ink;
      }
      if (cell.ground && !sameColor(cell.ground, ground)) {
        line += `\x1b[48;2;${cell.ground.r};${cell.ground.g};${cell.ground.b}m`;
      } else if (!cell.ground && ground) {
        line += "\x1b[49m";
      }
      ground = cell.ground;
      line += GLYPHS[cell.mask];
    }

    lines.push(`${line}${RESET}`);
  }

  return `${lines.join("\n")}\n`;
}

function sameColor(a: Rgb | null, b: Rgb | null | undefined): boolean {
  if (b === undefined) return false;
  if (a === null || b === null) return a === b;
  return a.r === b.r && a.g === b.g && a.b === b.b;
}
