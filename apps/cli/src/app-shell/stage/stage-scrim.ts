// Shade artwork so text stays readable on top of it
//
// A terminal draws text straight over a picture, with no layer between them.
// The shade is therefore baked into the picture: every pixel is mixed toward
// the theme's own ground, more where text sits and less where it does not.
//
// Pure: pixels in, pixels out. No terminal, no theme lookups.

import type { DecodedImage } from "@/image/decode";

/** Where text sits on the surface, and so where the picture must step back. */
export type StageLook = "home" | "results" | "title" | "heavy" | "after" | "open";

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
};

const SHADES = {
  home: {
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
  },
  results: {
    left: {
      to: 0.86,
      stops: [
        [0, 1],
        [0.5, 1],
        [0.62, 0.9],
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
    top: { hold: 0.13, to: 0.36, cover: 0.7 },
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

  const out = new Uint8Array(width * height * 3);
  const { rgba } = image;
  let offset = 0;
  for (let y = 0; y < height; y += 1) {
    const row = Math.min(image.height - 1, Math.floor(sourceY + y / scale)) * image.width;
    for (let x = 0; x < width; x += 1) {
      const keep = (keepX[x] ?? 0) * (keepY[y] ?? 0);
      if (keep <= 0) {
        out[offset] = ground[0];
        out[offset + 1] = ground[1];
        out[offset + 2] = ground[2];
      } else {
        const column = Math.min(image.width - 1, Math.floor(sourceX + (x - left) / scale));
        const at = (row + column) * 4;
        // Transparent artwork (title logos, YouTube avatars) shows the ground.
        const mix = keep * ((rgba[at + 3] ?? 255) / 255);
        for (let channel = 0; channel < 3; channel += 1) {
          const base = ground[channel] ?? 0;
          out[offset + channel] = base + (softenHighlight(rgba[at + channel] ?? base) - base) * mix;
        }
      }
      offset += 3;
    }
  }
  return out;
}

const NARROW_VEIL: readonly Stop[] = [
  [0, 0.7],
  [0.75, 0.62],
  [1, 0.3],
];
