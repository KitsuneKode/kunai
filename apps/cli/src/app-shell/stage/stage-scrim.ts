// Shade artwork so text stays readable on top of it
//
// A terminal draws text straight over a picture, with no layer between them.
// The shade is therefore baked into the picture: every pixel is mixed toward
// the theme's own ground, more where text sits and less where it does not.
//
// Pure: pixels in, pixels out. No terminal, no theme lookups.

import type { DecodedImage } from "@/image/decode";

/** Where text sits on the surface, and so where the picture must step back. */
export type StageLook = "home" | "results" | "title" | "heavy" | "after" | "open" | "beside";

export type Rgb = readonly [number, number, number];

/** [position 0..1, how much of the ground covers the picture 0..1] */
type Stop = readonly [at: number, cover: number];

type Shade = {
  /** Cover over the whole picture before any gradient. */
  readonly flat?: number;
  /** Left to right, over this share of the width. */
  readonly left: { readonly to: number; readonly stops: readonly Stop[] };
  /** Top to bottom, starting this far down. */
  readonly bottom: { readonly from: number; readonly stops: readonly Stop[] };
  /** Top edge, where the search line and the tabs sit: full cover down to `hold`, gone by `to`. */
  readonly top?: { readonly hold: number; readonly to: number; readonly cover: number };
  /** Where words are read. Bright artwork is held back there, dark artwork is left as it is. */
  readonly words?: readonly WordArea[];
  /** How much of that holding back the rest of the picture gets, so no bright band is left between words. */
  readonly calm?: number;
};

/** Free, then held, along one direction: `[0.4, 0.5]` holds from half way on, `[0.3, 0.2]` up to a fifth. */
type WordArea = {
  readonly across?: readonly [free: number, held: number];
  readonly down?: readonly [free: number, held: number];
};

const SHADES = {
  // Home writes one title and a button, so the picture may come much closer than on a title page.
  home: {
    left: {
      to: 0.72,
      stops: [
        [0, 0.88],
        [0.5, 0.7],
        [1, 0],
      ],
    },
    bottom: {
      from: 0.46,
      stops: [
        [0, 0],
        [0.4, 0.66],
        [1, 1],
      ],
    },
    top: { hold: 0.05, to: 0.18, cover: 0.62 },
    words: [{ down: [0.2, 0.09] }],
  },
  title: {
    left: {
      to: 0.8,
      stops: [
        [0, 0.93],
        [0.65, 0.8],
        [1, 0],
      ],
    },
    bottom: {
      from: 0.4,
      stops: [
        [0, 0],
        [0.45, 0.8],
        [1, 1],
      ],
    },
    top: { hold: 0.07, to: 0.24, cover: 0.7 },
    words: [{ across: [0.84, 0.72] }],
  },
  results: {
    left: {
      to: 0.78,
      stops: [
        [0, 1],
        [0.56, 1],
        [0.68, 0.88],
        [1, 0],
      ],
    },
    bottom: {
      from: 0.35,
      stops: [
        [0, 0],
        [0.6, 0.72],
        [1, 0.96],
      ],
    },
    top: { hold: 0.13, to: 0.27, cover: 0.7 },
    words: [{ down: [0.4, 0.13] }, { down: [0.25, 0.5] }],
    calm: 0.55,
  },
  heavy: {
    flat: 0.62,
    left: {
      to: 0.85,
      stops: [
        [0, 0.8],
        [1, 0],
      ],
    },
    bottom: {
      from: 0.7,
      stops: [
        [0, 0],
        [1, 0.95],
      ],
    },
  },
  after: {
    left: {
      to: 1,
      stops: [
        [0, 1],
        [0.45, 0.86],
        [0.68, 0.62],
        [1, 0.05],
      ],
    },
    bottom: {
      from: 0.55,
      stops: [
        [0, 0],
        [1, 0.95],
      ],
    },
  },
  open: {
    left: {
      to: 0.66,
      stops: [
        [0, 0.9],
        [0.5, 0.66],
        [1, 0],
      ],
    },
    bottom: {
      from: 0.72,
      stops: [
        [0, 0],
        [1, 0.94],
      ],
    },
  },
  // Next to the words, for terminals that cannot put a picture behind them. It fades
  // toward the words and the shelf, and keeps its corner where it meets the margin.
  beside: {
    left: {
      to: 0.62,
      stops: [
        [0, 1],
        [0.12, 0.97],
        [0.3, 0.84],
        [0.5, 0.56],
        [0.7, 0.26],
        [0.86, 0.07],
        [1, 0],
      ],
    },
    bottom: {
      from: 0.42,
      stops: [
        [0, 0],
        [0.16, 0.07],
        [0.34, 0.26],
        [0.55, 0.58],
        [0.76, 0.86],
        [0.9, 0.97],
        [1, 1],
      ],
    },
  },
} as const satisfies Record<StageLook, Shade>;

/** Under this width text runs the full line, so the picture backs off everywhere. */
const NARROW_COLUMNS = 90;
/** A portrait poster fills this share of the surface instead of stretching across it. */
const PORTRAIT_FROM = 0.42;
const PORTRAIT_FADE = 0.3;
/** Faces sit high in posters; a centred crop cuts them off. */
const PORTRAIT_ANCHOR = 0.25;

export function parseHexColor(value: string): Rgb | null {
  const match = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(value);
  if (!match) return null;
  return [
    Number.parseInt(match[1] ?? "0", 16),
    Number.parseInt(match[2] ?? "0", 16),
    Number.parseInt(match[3] ?? "0", 16),
  ];
}

export function coverAt(stops: readonly Stop[], at: number): number {
  const first = stops[0];
  if (!first) return 0;
  if (at <= first[0]) return first[1];
  for (let index = 1; index < stops.length; index += 1) {
    const from = stops[index - 1];
    const to = stops[index];
    if (!from || !to || at > to[0]) continue;
    const span = to[0] - from[0];
    return span <= 0 ? to[1] : from[1] + ((to[1] - from[1]) * (at - from[0])) / span;
  }
  return stops.at(-1)?.[1] ?? 0;
}

export type StageShadeInput = {
  readonly image: DecodedImage;
  readonly look: StageLook;
  /** Output pixels. */
  readonly width: number;
  readonly height: number;
  /** Terminal columns, for the narrow-screen veil. */
  readonly columns: number;
  readonly ground: Rgb;
};

const HIGHLIGHT_FROM = 150;

/** Snow and bright skies glare in a dark terminal and swallow text; ease them down. */
function softenHighlight(value: number): number {
  return value <= HIGHLIGHT_FROM ? value : HIGHLIGHT_FROM + (value - HIGHLIGHT_FROM) * 0.4;
}

/** The most a pixel under words may differ from the ground: 4.5 to 1 against the dimmest text. */
const WORDS_REACH = 62;
/** A little of the difference stays, so the picture keeps its shape. */
const WORDS_SLACK = 0.12;

/** How far words hold the picture back along one direction, 0 to 1. */
function heldAt(area: readonly [free: number, held: number] | undefined, at: number): number {
  if (!area) return 1;
  const [free, held] = area;
  return Math.max(0, Math.min(1, (at - free) / (held - free)));
}

/** For each area, one column and one row of factors whose product is its strength. */
function wordAreas(areas: readonly WordArea[], width: number, height: number) {
  const line = (size: number, area: readonly [number, number] | undefined) =>
    Float32Array.from({ length: size }, (_, i) => heldAt(area, i / Math.max(1, size - 1)));
  return areas.map(({ across, down }) => ({ x: line(width, across), y: line(height, down) }));
}

const SOFTENED = Float32Array.from({ length: 256 }, (_, value) => softenHighlight(value));

/** Crop to fill, shade toward the ground, and return opaque RGB. */
export function shadeStageArtwork(input: StageShadeInput): Uint8Array {
  const { image, width, height, ground } = input;
  const shade: Shade = SHADES[input.look];
  const portrait = image.height > image.width;
  const left = portrait ? Math.round(width * PORTRAIT_FROM) : 0;
  const regionWidth = width - left;

  const scale = Math.max(regionWidth / image.width, height / image.height);
  const sourceX = Math.max(0, (image.width - regionWidth / scale) / 2);
  const sourceY = Math.max(0, image.height - height / scale) * (portrait ? PORTRAIT_ANCHOR : 0.35);

  // The shade is separable, so one row and one column of factors cover every pixel.
  const keepX = new Float32Array(width);
  for (let x = 0; x < width; x += 1) {
    const at = x / Math.max(1, width - 1);
    let keep = 1 - (shade.flat ?? 0);
    if (at <= shade.left.to) keep *= 1 - coverAt(shade.left.stops, at / shade.left.to);
    if (input.columns < NARROW_COLUMNS) keep *= 1 - coverAt(NARROW_VEIL, at);
    if (portrait) {
      const into = (x - left) / Math.max(1, regionWidth * PORTRAIT_FADE);
      keep *= Math.max(0, Math.min(1, into));
    }
    keepX[x] = keep;
  }
  const keepY = new Float32Array(height);
  for (let y = 0; y < height; y += 1) {
    const at = y / Math.max(1, height - 1);
    let keep = 1;
    if (at >= shade.bottom.from) {
      keep *= 1 - coverAt(shade.bottom.stops, (at - shade.bottom.from) / (1 - shade.bottom.from));
    }
    if (shade.top && at < shade.top.to) {
      const { hold, to, cover } = shade.top;
      keep *= 1 - cover * Math.min(1, (to - at) / (to - hold));
    }
    keepY[y] = keep;
  }

  const across = blendPairs(width, image.width, sourceX, scale, left);
  const down = blendPairs(height, image.height, sourceY, scale, 0);
  const words = wordAreas(shade.words ?? [], width, height);
  const groundLight = 0.299 * ground[0] + 0.587 * ground[1] + 0.114 * ground[2];
  const out = new Uint8Array(width * height * 3);
  const { rgba } = image;
  let offset = 0;
  for (let y = 0; y < height; y += 1) {
    const upper = (down.first[y] ?? 0) * image.width;
    const lower = (down.second[y] ?? 0) * image.width;
    const lowerShare = down.share[y] ?? 0;
    for (let x = 0; x < width; x += 1) {
      const keep = (keepX[x] ?? 0) * (keepY[y] ?? 0);
      if (keep <= 0) {
        out[offset] = ground[0];
        out[offset + 1] = ground[1];
        out[offset + 2] = ground[2];
        offset += 3;
        continue;
      }
      const near = across.first[x] ?? 0;
      const far = across.second[x] ?? 0;
      const farShare = across.share[x] ?? 0;
      const a = (upper + near) * 4;
      const b = (upper + far) * 4;
      const c = (lower + near) * 4;
      const d = (lower + far) * 4;
      // Transparent artwork (title logos, YouTube avatars) shows the ground,
      // so each neighbour counts only as far as it is opaque.
      const weight = keep / 255;
      const wa = weight * (1 - farShare) * (1 - lowerShare) * (rgba[a + 3] ?? 255);
      const wb = weight * farShare * (1 - lowerShare) * (rgba[b + 3] ?? 255);
      const wc = weight * (1 - farShare) * lowerShare * (rgba[c + 3] ?? 255);
      const wd = weight * farShare * lowerShare * (rgba[d + 3] ?? 255);
      const rest = 1 - wa - wb - wc - wd;
      const pixel = offset;
      for (let channel = 0; channel < 3; channel += 1) {
        out[offset + channel] =
          (ground[channel] ?? 0) * rest +
          (SOFTENED[rgba[a + channel] ?? 0] ?? 0) * wa +
          (SOFTENED[rgba[b + channel] ?? 0] ?? 0) * wb +
          (SOFTENED[rgba[c + channel] ?? 0] ?? 0) * wc +
          (SOFTENED[rgba[d + channel] ?? 0] ?? 0) * wd;
      }
      let held = shade.calm ?? 0;
      for (const area of words) held = Math.max(held, (area.x[x] ?? 0) * (area.y[y] ?? 0));
      if (held > 0) {
        const light =
          0.299 * (out[pixel] ?? 0) + 0.587 * (out[pixel + 1] ?? 0) + 0.114 * (out[pixel + 2] ?? 0);
        const apart = Math.abs(light - groundLight);
        if (apart > WORDS_REACH) {
          const allowed = WORDS_REACH + (apart - WORDS_REACH) * WORDS_SLACK;
          const share = 1 - held * (1 - allowed / apart);
          for (let channel = 0; channel < 3; channel += 1) {
            const base = ground[channel] ?? 0;
            out[pixel + channel] = base + ((out[pixel + channel] ?? 0) - base) * share;
          }
        }
      }
      offset += 3;
    }
  }
  return out;
}

/** This close to the ground a pixel is left out. */
const GROUND_SLACK = 1;

/** The same shading as a picture of its own: clear where only the ground would show. */
export function shadeStagePane(input: Omit<StageShadeInput, "look" | "columns">): DecodedImage {
  const { width, height, ground } = input;
  const rgb = shadeStageArtwork({ ...input, look: "beside", columns: NARROW_COLUMNS });
  const rgba = new Uint8Array(width * height * 4);
  for (let from = 0, to = 0; from < rgb.length; from += 3, to += 4) {
    let apart = 0;
    for (let channel = 0; channel < 3; channel += 1) {
      const value = rgb[from + channel] ?? 0;
      rgba[to + channel] = value;
      apart = Math.max(apart, Math.abs(value - (ground[channel] ?? 0)));
    }
    rgba[to + 3] = apart > GROUND_SLACK ? 255 : 0;
  }
  return { width, height, rgba };
}

type BlendPairs = {
  readonly first: Int32Array;
  readonly second: Int32Array;
  /** How much of the second pixel to take, 0..1. */
  readonly share: Float32Array;
};

/**
 * The two source pixels each output pixel falls between. Taking only the
 * nearest one turns the thin lines of drawn artwork into stairs.
 */
function blendPairs(
  size: number,
  sourceSize: number,
  start: number,
  scale: number,
  offset: number,
): BlendPairs {
  const first = new Int32Array(size);
  const second = new Int32Array(size);
  const share = new Float32Array(size);
  const last = sourceSize - 1;
  for (let index = 0; index < size; index += 1) {
    const at = Math.max(0, Math.min(last, start + (index - offset + 0.5) / scale - 0.5));
    const low = Math.floor(at);
    first[index] = low;
    second[index] = Math.min(last, low + 1);
    share[index] = at - low;
  }
  return { first, second, share };
}

const NARROW_VEIL: readonly Stop[] = [
  [0, 0.7],
  [0.75, 0.62],
  [1, 0.3],
];
