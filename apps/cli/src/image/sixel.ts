// In-process sixel encoding.
//
// Sixel is a palette format from the DEC VT300 series (vt3xx-gp chapter 14):
// pixels are written in horizontal bands six rows tall, one byte per column per
// colour, where the low six bits of `byte - 0x3F` say which of those six rows
// the colour paints. A band is replayed once per colour used in it, with `$`
// returning to the left margin so the passes overlay, and `-` starting the next
// band.
//
// Kunai encodes this itself rather than shelling out to chafa. chafa remains a
// fine encoder, but it is an external binary that most users -- Windows users
// especially -- do not have, and its absence is what silently demoted capable
// terminals to the two-pixels-per-cell half-block fallback. Owning the encoder
// makes sharp posters depend on nothing but the terminal.
//
// Windows Terminal has supported sixel since 1.22; it does not implement the
// kitty graphics protocol, so this is the only true-pixel path there.

import type { DecodedImage } from "./decode";
import { fitDimensions, resampleRgba } from "./renderers/half-block";

/** Sixel introducer. `P2 = 1` makes zero bits transparent rather than background. */
const SIXEL_START = "\x1bP0;1;0q";
const SIXEL_END = "\x1b\\";

/**
 * Palette index 0 is reserved so fully transparent pixels can be *skipped*
 * rather than painted. Posters are rectangular, but overlays and rounded
 * artwork are not, and painting their transparent margin in some arbitrary
 * palette colour is worse than leaving the cell alone.
 */
const TRANSPARENT_INDEX = 0;

/** Below this alpha a pixel is absent, matching the half-block renderer. */
const ALPHA_VISIBILITY_THRESHOLD = 8;

/** Sixel colour registers are 0..100 per channel, not 0..255. */
function toSixelChannel(value: number): number {
  return Math.round((value * 100) / 255);
}

type Rgb = { r: number; g: number; b: number };

type QuantizedImage = {
  readonly width: number;
  readonly height: number;
  /** One palette index per pixel; `TRANSPARENT_INDEX` where the pixel is absent. */
  readonly indices: Uint8Array;
  readonly palette: readonly Rgb[];
};

/**
 * Colours are counted and looked up in steps of four per channel. That is finer
 * than the 0..100 scale a register can hold, and it turns a poster's hundreds of
 * thousands of pixels into a few thousand distinct colours to work on.
 */
const BIN_BITS = 6;
const BIN_SHIFT = 8 - BIN_BITS;
const BIN_COUNT = 1 << (BIN_BITS * 3);

const binOf = (r: number, g: number, b: number): number =>
  (r >> BIN_SHIFT) | ((g >> BIN_SHIFT) << BIN_BITS) | ((b >> BIN_SHIFT) << (BIN_BITS * 2));

type Channel = 0 | 1 | 2;

/** Every distinct colour once: its average, and how many pixels have it. */
type ColorCounts = {
  readonly channels: readonly [Uint8Array, Uint8Array, Uint8Array];
  readonly weight: Uint32Array;
};

function countColors(pixels: Uint32Array): ColorCounts {
  const slotOf = new Int32Array(BIN_COUNT).fill(-1);
  const count: number[] = [];
  const sums: number[] = [];
  for (const packed of pixels) {
    const r = packed & 0xff;
    const g = (packed >>> 8) & 0xff;
    const b = (packed >>> 16) & 0xff;
    const bin = binOf(r, g, b);
    let slot = slotOf[bin] ?? -1;
    if (slot < 0) {
      slot = count.length;
      slotOf[bin] = slot;
      count.push(0);
      sums.push(0, 0, 0);
    }
    count[slot] = (count[slot] ?? 0) + 1;
    const at = slot * 3;
    sums[at] = (sums[at] ?? 0) + r;
    sums[at + 1] = (sums[at + 1] ?? 0) + g;
    sums[at + 2] = (sums[at + 2] ?? 0) + b;
  }
  const mean = (channel: Channel) =>
    Uint8Array.from(count, (n, slot) => Math.round((sums[slot * 3 + channel] ?? 0) / n));
  return { channels: [mean(0), mean(1), mean(2)], weight: Uint32Array.from(count) };
}

type Box = {
  /** Slots in `order` this box owns. */
  readonly from: number;
  readonly to: number;
  /** Widest channel spread in this box, and the channel it belongs to. */
  readonly spread: number;
  readonly channel: Channel;
};

/** Measured once, when a split creates the box: the others do not change. */
function createBox(colors: ColorCounts, order: Uint32Array, from: number, to: number): Box {
  let spread = -1;
  let widest: Channel = 0;
  // Ties resolve to the lowest channel.
  for (const channel of [0, 1, 2] as const) {
    const values = colors.channels[channel];
    let low = 255;
    let high = 0;
    for (let at = from; at < to; at += 1) {
      const value = values[order[at] ?? 0] ?? 0;
      if (value < low) low = value;
      if (value > high) high = value;
    }
    if (high - low > spread) {
      spread = high - low;
      widest = channel;
    }
  }
  return { from, to, spread, channel: widest };
}

/** Order the box along its widest channel, then cut where half its pixels are on each side. */
function splitBox(colors: ColorCounts, order: Uint32Array, box: Box): readonly [Box, Box] {
  const values = colors.channels[box.channel];
  // The channel value above the slot number sorts natively, without a comparator.
  const keys = Uint32Array.from(
    order.subarray(box.from, box.to),
    (slot) => ((values[slot] ?? 0) << 18) | slot,
  ).sort();
  let total = 0;
  for (const [offset, key] of keys.entries()) {
    const slot = key & 0x3ffff;
    order[box.from + offset] = slot;
    total += colors.weight[slot] ?? 0;
  }
  let seen = 0;
  let cut = box.from + 1;
  for (let at = box.from; at < box.to - 1; at += 1) {
    seen += colors.weight[order[at] ?? 0] ?? 0;
    cut = at + 1;
    if (seen * 2 >= total) break;
  }
  return [createBox(colors, order, box.from, cut), createBox(colors, order, cut, box.to)];
}

/**
 * Median cut.
 *
 * Repeatedly splits the colour box with the widest channel spread at its median
 * along that channel, so detail is spent where the image actually varies. A
 * fixed colour cube is simpler but wastes most of its registers on colours no
 * poster contains; a poster is a photograph, and its palette is narrow and
 * unevenly distributed.
 */
function medianCut(pixels: Uint32Array, maxColors: number): Rgb[] {
  if (pixels.length === 0) return [{ r: 0, g: 0, b: 0 }];

  const colors = countColors(pixels);
  const order = Uint32Array.from(colors.weight, (_, slot) => slot);
  const boxes: Box[] = [createBox(colors, order, 0, order.length)];

  while (boxes.length < maxColors) {
    let target = -1;
    let targetSpread = 0;
    for (const [i, box] of boxes.entries()) {
      if (box.to - box.from < 2 || box.spread <= targetSpread) continue;
      targetSpread = box.spread;
      target = i;
    }
    // Every remaining box is a single colour: more registers cannot help.
    const box = boxes[target];
    if (!box) break;
    // In place, because selection resolves ties to the lowest index.
    boxes.splice(target, 1, ...splitBox(colors, order, box));
  }

  return boxes.map(({ from, to }) => {
    let weight = 0;
    const sums: [number, number, number] = [0, 0, 0];
    for (const slot of order.subarray(from, to)) {
      const n = colors.weight[slot] ?? 0;
      weight += n;
      for (const channel of [0, 1, 2] as const) {
        sums[channel] += (colors.channels[channel][slot] ?? 0) * n;
      }
    }
    const [r, g, b] = sums.map((sum) => Math.round(sum / Math.max(1, weight)));
    return { r: r ?? 0, g: g ?? 0, b: b ?? 0 };
  });
}

/** Nearest palette entry by squared distance, remembered per colour bin. */
function buildMapper(palette: readonly Rgb[]): (r: number, g: number, b: number) => number {
  const known = new Int16Array(BIN_COUNT).fill(-1);
  const reds = Int32Array.from(palette, ({ r }) => r);
  const greens = Int32Array.from(palette, ({ g }) => g);
  const blues = Int32Array.from(palette, ({ b }) => b);
  return (r, g, b) => {
    const bin = binOf(r, g, b);
    const hit = known[bin] ?? -1;
    if (hit >= 0) return hit;
    let best = 0;
    let bestDistance = Number.POSITIVE_INFINITY;
    for (let i = 0; i < reds.length; i += 1) {
      const dr = r - (reds[i] ?? 0);
      const dg = g - (greens[i] ?? 0);
      const db = b - (blues[i] ?? 0);
      const distance = dr * dr + dg * dg + db * db;
      if (distance < bestDistance) {
        bestDistance = distance;
        best = i;
      }
    }
    known[bin] = best;
    return best;
  };
}

function correctedChannel(pixel: number, error: number): number {
  const value = Math.round(pixel + error);
  return value < 0 ? 0 : value > 255 ? 255 : value;
}

/** Floyd–Steinberg diffusion to the next pixel and three in the next row. */
function diffuseError(
  current: Float32Array,
  next: Float32Array,
  offset: number,
  error: number,
): void {
  const weight = error / 16;
  current[offset + 3] = (current[offset + 3] ?? 0) + weight * 7;
  next[offset - 3] = (next[offset - 3] ?? 0) + weight * 3;
  next[offset] = (next[offset] ?? 0) + weight * 5;
  next[offset + 3] = (next[offset + 3] ?? 0) + weight;
}

function ditherPixels(
  rgba: Uint8Array,
  width: number,
  height: number,
  palette: readonly Rgb[],
): Uint8Array {
  const indices = new Uint8Array(width * height);
  const map = buildMapper(palette);
  // Padding catches error diffused beyond the left and right image edges.
  let current = new Float32Array((width + 2) * 3);
  let next = new Float32Array(current.length);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const pixel = y * width + x;
      const start = pixel * 4;
      if ((rgba[start + 3] ?? 0) < ALPHA_VISIBILITY_THRESHOLD) continue;
      const offset = (x + 1) * 3;
      const r = correctedChannel(rgba[start] ?? 0, current[offset] ?? 0);
      const g = correctedChannel(rgba[start + 1] ?? 0, current[offset + 1] ?? 0);
      const b = correctedChannel(rgba[start + 2] ?? 0, current[offset + 2] ?? 0);
      const index = map(r, g, b);
      const color = palette[index];
      if (!color) continue;
      indices[pixel] = index + 1;
      diffuseError(current, next, offset, r - color.r);
      diffuseError(current, next, offset + 1, g - color.g);
      diffuseError(current, next, offset + 2, b - color.b);
    }
    [current, next] = [next, current];
    next.fill(0);
  }
  return indices;
}

export function quantize(
  rgba: Uint8Array,
  width: number,
  height: number,
  maxColors: number,
  ground?: readonly [number, number, number],
): QuantizedImage {
  // Packed straight into the typed array the palette builder wants. A `number[]`
  // of every opaque pixel plus a `Uint32Array.from` copy is two allocations the
  // size of the image, on a path that already blocks the shell while it runs.
  const pixelCount = width * height;
  const opaque = new Uint32Array(pixelCount);
  let opaqueCount = 0;
  for (let i = 0; i < pixelCount; i += 1) {
    if ((rgba[i * 4 + 3] ?? 0) < ALPHA_VISIBILITY_THRESHOLD) continue;
    opaque[opaqueCount] =
      (rgba[i * 4] ?? 0) | ((rgba[i * 4 + 1] ?? 0) << 8) | ((rgba[i * 4 + 2] ?? 0) << 16);
    opaqueCount += 1;
  }

  // One register is spent on transparency, so the palette gets the rest.
  // `subarray` is a view, and median cut sorts its ranges in place — which is
  // exactly what it wants, and why this must not be a copy.
  const registers = Math.max(1, maxColors - 1);
  const kept = ground && registers > 1 ? [{ r: ground[0], g: ground[1], b: ground[2] }] : [];
  const palette = [
    ...medianCut(opaque.subarray(0, opaqueCount), registers - kept.length),
    // Without its own register the darkest average stands in for the page, and
    // the edge of a fade shows as a line.
    ...kept,
  ];
  return { width, height, indices: ditherPixels(rgba, width, height, palette), palette };
}

/** Emit one band row for a colour, run-length encoding repeated masks. */
function appendRun(out: string[], mask: number, count: number): void {
  const char = String.fromCharCode(0x3f + mask);
  // `!n` costs three characters minimum, so it only pays from four repeats up.
  if (count > 3) {
    out.push(`!${count}${char}`);
    return;
  }
  out.push(char.repeat(count));
}

/**
 * Encode a quantised image as a sixel data stream.
 *
 * Bands are walked colour-by-colour rather than pixel-by-pixel: a band is
 * replayed once per colour it contains, and `$` returns to the left margin so
 * the passes overlay. Writing one row at a time instead is simpler but emits six
 * times the carriage returns and defeats run-length encoding, which matters when
 * a poster is a few hundred kilobytes of escape sequence on every repaint.
 */
export function encodeSixel(image: QuantizedImage): string {
  const { width, height, indices, palette } = image;
  const out: string[] = [SIXEL_START];

  // Aspect ratio 1:1, then the pixel dimensions, so the terminal reserves the
  // right area before any data arrives.
  out.push(`"1;1;${width};${height}`);

  for (const [i, { r, g, b }] of palette.entries()) {
    out.push(`#${i + 1};2;${toSixelChannel(r)};${toSixelChannel(g)};${toSixelChannel(b)}`);
  }

  const bandCount = Math.ceil(height / 6);
  // One row of masks per colour, filled in a single walk over the band.
  const masks = new Uint8Array((palette.length + 1) * width);
  const lastColumn = new Int32Array(palette.length + 1);
  for (let band = 0; band < bandCount; band += 1) {
    const top = band * 6;
    const rows = Math.min(6, height - top);

    // Which colours appear in this band at all: replaying a colour that does
    // not is pure output with no pixels.
    const present = new Set<number>();
    for (let row = 0; row < rows; row += 1) {
      const base = (top + row) * width;
      for (let x = 0; x < width; x += 1) {
        const index = indices[base + x] ?? TRANSPARENT_INDEX;
        if (index === TRANSPARENT_INDEX) continue;
        if (!present.has(index)) {
          present.add(index);
          lastColumn[index] = -1;
        }
        const at = index * width + x;
        masks[at] = (masks[at] ?? 0) | (1 << row);
        if (x > (lastColumn[index] ?? -1)) lastColumn[index] = x;
      }
    }

    let first = true;
    for (const colorIndex of present) {
      if (!first) out.push("$");
      first = false;
      out.push(`#${colorIndex}`);

      const base = colorIndex * width;
      const end = lastColumn[colorIndex] ?? -1;
      let runMask = masks[base] ?? 0;
      let runLength = 1;
      // Nothing after the colour's last pixel is sent.
      for (let x = 1; x <= end; x += 1) {
        const mask = masks[base + x] ?? 0;
        if (mask === runMask) {
          runLength += 1;
          continue;
        }
        appendRun(out, runMask, runLength);
        runMask = mask;
        runLength = 1;
      }
      appendRun(out, runMask, runLength);
      masks.fill(0, base, base + end + 1);
    }

    out.push("-");
  }

  out.push(SIXEL_END);
  return out.join("");
}

export type SixelRenderOptions = {
  /** Target size in pixels; the image is fitted inside without upscaling. */
  readonly maxWidth: number;
  readonly maxHeight: number;
  /** Palette size including the transparent register. Sixel allows at most 256. */
  readonly maxColors?: number;
  /**
   * PTY-flood guard: fail closed to null past this many encoded bytes. The
   * output is ASCII, so string length is the byte count. Callers that replay
   * the stream after Ink frames (every repaint re-sends every byte) must set
   * this; unbounded replays on ConPTY-class terminals are visible flicker.
   */
  readonly maxBytes?: number;
  /** A colour that must be exact: the page a picture fades into. */
  readonly ground?: readonly [number, number, number];
};

/** Degrade steps before giving up: halve colours, then shrink dimensions. */
const SIXEL_DEGRADE_ATTEMPTS = 6;

export function renderSixelFromImage(
  decoded: DecodedImage,
  options: SixelRenderOptions,
  signal?: AbortSignal,
): string | null {
  if (decoded.width === 0 || decoded.height === 0) return null;
  if (signal?.aborted) return null;

  let width = options.maxWidth;
  let height = options.maxHeight;
  let colors = Math.min(256, Math.max(2, options.maxColors ?? 256));
  for (let attempt = 0; attempt < SIXEL_DEGRADE_ATTEMPTS; attempt += 1) {
    if (signal?.aborted) return null;
    const fitted = fitDimensions(decoded, width, height);
    const resampled = resampleRgba(decoded, fitted.width, fitted.height);
    const sixel = encodeSixel(
      quantize(resampled, fitted.width, fitted.height, colors, options.ground),
    );
    if (options.maxBytes === undefined || sixel.length <= options.maxBytes) return sixel;
    if (signal?.aborted) return null;
    // Over budget: colours first (halving the palette roughly halves the
    // per-band passes), then dimensions. Either step alone may suffice, and
    // the loop bounds the extra encode work on the failure path.
    if (colors > 2) {
      // Payload size tracks palette size, so cut by the overshoot (at least
      // half): a stream far over budget reaches 16 or 8 colours within the
      // same attempts instead of falling back to half-block.
      const byRatio = Math.floor((colors * options.maxBytes) / sixel.length);
      colors = Math.max(2, Math.min(Math.floor(colors / 2), byRatio));
    } else {
      width = Math.max(1, Math.floor(width * 0.75));
      height = Math.max(1, Math.floor(height * 0.75));
    }
  }
  return null;
}

export const __testing = {
  TRANSPARENT_INDEX,
  SIXEL_START,
  SIXEL_END,
  medianCut,
  toSixelChannel,
};
