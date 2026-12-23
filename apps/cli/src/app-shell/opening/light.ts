/* oxlint-disable typescript/no-non-null-assertion -- every index is computed from the size of the buffer it reads */
// The opening, one moment at a time
//
// One painting, lit the way a room is lit. In the dark a lantern catches and
// breathes, the others follow it, two eyes open above them, and then the moon
// comes up behind her and everything else is there too. `createFilm` is pure
// arithmetic over the painting, so a Kitty window gets it as pixels, any other
// colour terminal gets the same moment as half blocks, and a test can ask for
// any frame it likes.

import type { Rgb } from "../stage/stage-scrim";

export type Raster = { readonly width: number; readonly height: number; readonly rgb: Uint8Array };

/** When each thing happens, in seconds. The sound is written to the same marks. */
export const OPENING = {
  eyesOpen: 2.05,
  blink: 2.75,
  /** The moon and the chord land on this mark together. */
  moon: 3.5,
  /** The picture has settled and the words may come up. */
  words: 4.7,
  end: 5.6,
} as const;

/** Where the moon is, and how big, as shares of the painting. */
const MOON = { x: 0.7513, y: 0.36, radius: 0.139 } as const;
const EYES = [
  { x: 0.7067, y: 0.4075 },
  { x: 0.7578, y: 0.4335 },
] as const;
const EYE = { rx: 0.0066, ry: 0.0092, tilt: 0.16 } as const;
/** An animal's eyes in the dark: warm, not white. */
const EYESHINE: Rgb = [255, 226, 160];

/**
 * The lanterns in the order they catch. `size` is half a lantern's width. The
 * gaps close as they go, and each one that is heard has a note in the score.
 */
export const LANTERNS = [
  { x: 0.5325, y: 0.716, size: 0.027, at: 0.2 },
  { x: 0.9135, y: 0.853, size: 0.042, at: 0.85 },
  { x: 0.4668, y: 0.657, size: 0.014, at: 1.15 },
  { x: 0.904, y: 0.627, size: 0.011, at: 1.4 },
  { x: 0.4195, y: 0.627, size: 0.009, at: 1.6 },
  { x: 0.9775, y: 0.634, size: 0.012, at: 1.76 },
  { x: 0.577, y: 0.62, size: 0.017, at: 1.9 },
] as const;

const clamp = (value: number) => (value < 0 ? 0 : value > 1 ? 1 : value);
const smooth = (value: number) => {
  const t = clamp(value);
  return t * t * (3 - 2 * t);
};
const outQuart = (value: number) => 1 - (1 - clamp(value)) ** 4;

/** How far her eyes are open: shut, open, one blink. */
export function eyelids(t: number): number {
  const open = outQuart((t - OPENING.eyesOpen) / 0.32);
  const since = Math.abs(t - OPENING.blink) / 0.1;
  return open * (since < 1 ? smooth(since) : 1);
}

/** A flame takes, overshoots, settles and then breathes. */
export function flame(t: number, at: number): number {
  const since = t - at;
  if (since <= 0) return 0;
  const taking = 1 - Math.exp(-since / 0.13);
  const flare = 0.5 * Math.exp(-since / 0.22);
  const breath = 0.09 * Math.sin(since * 2.5 + at * 9) + 0.04 * Math.sin(since * 7.3 + at * 5);
  // Everything holds its breath just before the moon.
  const held = 1 - 0.62 * smooth((t - OPENING.moon + 0.6) / 0.5);
  return taking * (0.86 + flare + breath) * held;
}

/**
 * How a painting sits in a frame of another shape. It covers the frame, and what
 * is cut off is cut from the side the subject is not on.
 */
export function framePainting(
  painting: { readonly width: number; readonly height: number },
  width: number,
  height: number,
  subject: { readonly x: number; readonly y: number } = MOON,
) {
  const scale = Math.max(width / painting.width, height / painting.height);
  const seenWidth = width / scale;
  const seenHeight = height / scale;
  const tall = seenWidth < painting.width * 0.7;
  const left = subject.x * painting.width - seenWidth * (tall ? 0.5 : subject.x);
  const top = subject.y * painting.height - seenHeight * (tall ? 0.4 : subject.y);
  return {
    scale,
    left: Math.min(Math.max(0, left), painting.width - seenWidth),
    top: Math.min(Math.max(0, top), painting.height - seenHeight),
  };
}

/** Where the words go. The picture fades into the page there. */
export type WordsSide = "left" | "below";
/** The share of the frame the words have to themselves. */
export const WORDS_SHARE = { left: 0.42, below: 0.4 } as const satisfies Record<WordsSide, number>;

/** The colours a scene is printed in. */
export type Grade = {
  readonly ground: Rgb;
  readonly accent: Rgb;
  readonly text: Rgb;
  /** The darkest paint. On a dark theme that is the page itself. */
  readonly shadow: Rgb;
  /** 0 keeps the painter's colours, 1 is all theme. */
  readonly strength: number;
};

const luminance = (r: number, g: number, b: number) => 0.299 * r + 0.587 * g + 0.114 * b;

/** Prints a painting at a size, in a theme's colours. */
export function printPainting(
  painting: Raster,
  width: number,
  height: number,
  grade: Grade,
  words: WordsSide,
  subject?: { readonly x: number; readonly y: number },
): Raster {
  const fit = framePainting(painting, width, height, subject);
  const { rgb: from, width: across } = painting;
  const lastX = painting.width - 1;
  const lastY = painting.height - 1;
  const out = new Uint8Array(width * height * 3);
  const { ground, accent, text, shadow, strength } = grade;
  // On a light page the dark is part of the picture and has to be painted.
  const onDark = luminance(...ground) < 110;
  // A pixel that covers several painted ones takes their average, so half
  // blocks do not sparkle.
  const reach = Math.max(1, Math.round(1 / fit.scale));
  let at = 0;
  for (let y = 0; y < height; y += 1) {
    const v = fit.top + (y + 0.5) / fit.scale - reach / 2;
    const depth = (y + 0.5) / height;
    const rowSeen = words === "below" ? smooth((1 - WORDS_SHARE.below - depth) / 0.2) : 1;
    for (let x = 0; x < width; x += 1, at += 3) {
      const u = fit.left + (x + 0.5) / fit.scale - reach / 2;
      let r = 0;
      let g = 0;
      let b = 0;
      if (reach > 1) {
        for (let j = 0; j < reach; j += 1) {
          const row = Math.min(lastY, Math.max(0, Math.round(v) + j)) * across;
          for (let i = 0; i < reach; i += 1) {
            const p = (row + Math.min(lastX, Math.max(0, Math.round(u) + i))) * 3;
            r += from[p]!;
            g += from[p + 1]!;
            b += from[p + 2]!;
          }
        }
        const share = 1 / (reach * reach);
        r *= share;
        g *= share;
        b *= share;
      } else {
        const cu = Math.min(lastX, Math.max(0, u));
        const cv = Math.min(lastY, Math.max(0, v));
        const left = cu | 0;
        const top = cv | 0;
        const p = (top * across + left) * 3;
        const right = left < lastX ? 3 : 0;
        const down = top < lastY ? across * 3 : 0;
        const fx = cu - left;
        const fy = cv - top;
        const mix = (c: number) =>
          (from[p + c]! * (1 - fx) + from[p + right + c]! * fx) * (1 - fy) +
          (from[p + down + c]! * (1 - fx) + from[p + down + right + c]! * fx) * fy;
        r = mix(0);
        g = mix(1);
        b = mix(2);
      }

      const light = luminance(r, g, b) / 255;
      if (strength > 0) {
        const low = smooth(light / 0.5);
        const high = smooth((light - 0.45) / 0.5);
        const shade = (c: 0 | 1 | 2) => {
          const middle = shadow[c] * (1 - low) + accent[c] * low;
          return middle * (1 - high) + (onDark ? text[c] : 255) * high;
        };
        r += (shade(0) - r) * strength;
        g += (shade(1) - g) * strength;
        b += (shade(2) - b) * strength;
      }
      // The darkest paint is the page itself, so the picture has no edge.
      const seen =
        words === "left" ? smooth(((x + 0.5) / width - WORDS_SHARE.left + 0.04) / 0.2) : rowSeen;
      const printed = onDark ? seen * smooth((light + 0.05) / 0.16) : seen;
      out[at] = ground[0] + (r - ground[0]) * printed;
      out[at + 1] = ground[1] + (g - ground[1]) * printed;
      out[at + 2] = ground[2] + (b - ground[2]) * printed;
    }
  }
  return { width, height, rgb: out };
}

type Eye = {
  readonly x: number;
  readonly y: number;
  readonly rx: number;
  readonly ry: number;
};

function eyesIn(painting: Raster, width: number, height: number): readonly Eye[] {
  const fit = framePainting(painting, width, height);
  const across = painting.width * fit.scale;
  return EYES.map((eye) => ({
    x: (eye.x * painting.width - fit.left) * fit.scale,
    y: (eye.y * painting.height - fit.top) * fit.scale,
    rx: Math.max(0.75, EYE.rx * across),
    ry: Math.max(0.95, EYE.ry * across),
  }));
}

const TILT = { sin: Math.sin(EYE.tilt), cos: Math.cos(EYE.tilt) } as const;

/** Runs over the pixels near an eye with how far out each one is; 1 is its edge. */
function overEye(
  eye: Eye,
  open: number,
  reach: number,
  width: number,
  height: number,
  visit: (at: number, away: number) => void,
): void {
  const box = eye.ry * reach + 1;
  const top = Math.max(0, Math.floor(eye.y - box));
  const bottom = Math.min(height - 1, Math.ceil(eye.y + box));
  const left = Math.max(0, Math.floor(eye.x - box));
  const right = Math.min(width - 1, Math.ceil(eye.x + box));
  for (let y = top; y <= bottom; y += 1) {
    for (let x = left; x <= right; x += 1) {
      const ex = x + 0.5 - eye.x;
      const ey = y + 0.5 - eye.y;
      const across = (ex * TILT.cos + ey * TILT.sin) / eye.rx;
      const along = (ey * TILT.cos - ex * TILT.sin) / (eye.ry * open);
      visit((y * width + x) * 3, Math.sqrt(across * across + along * along));
    }
  }
}

export type Film = {
  readonly width: number;
  readonly height: number;
  /** The picture once everything is lit. */
  readonly still: Raster;
  /** Draws the moment `t` into `out`, which holds `width * height * 3` bytes. */
  readonly draw: (t: number, out: Uint8Array) => void;
};

/** Gets one size of the film ready. Everything that does not move is worked out here. */
export function createFilm(
  painting: Raster,
  width: number,
  height: number,
  grade: Grade,
  words: WordsSide,
): Film {
  const still = printPainting(painting, width, height, grade, words);
  const { rgb: base } = still;
  const { ground } = grade;
  const fit = framePainting(painting, width, height);
  const across = painting.width * fit.scale;
  const moonX = (MOON.x * painting.width - fit.left) * fit.scale;
  const moonY = (MOON.y * painting.height - fit.top) * fit.scale;
  const moonSize = MOON.radius * across;
  const farthest = Math.hypot(Math.max(moonX, width - moonX), Math.max(moonY, height - moonY));
  const eyes = eyesIn(painting, width, height);

  // What each lantern reaches. Water carries the light down further than air
  // carries it up, so the pool under a lantern is long.
  const lamps = LANTERNS.map((lantern) => {
    const x = (lantern.x * painting.width - fit.left) * fit.scale;
    const y = (lantern.y * painting.height - fit.top) * fit.scale;
    const size = Math.max(1.4, lantern.size * across * 1.35);
    const left = Math.max(0, Math.floor(x - size * 7));
    const right = Math.min(width, Math.ceil(x + size * 7));
    const top = Math.max(0, Math.floor(y - size * 5));
    const bottom = Math.min(height, Math.ceil(y + size * 11));
    const wide = Math.max(0, right - left);
    const reach = new Float32Array(wide * Math.max(0, bottom - top));
    for (let row = top; row < bottom; row += 1) {
      for (let column = left; column < right; column += 1) {
        const dx = (column + 0.5 - x) / size;
        const dy = ((row + 0.5 - y) / size) * (row > y ? 0.55 : 1.15);
        const away = dx * dx + dy * dy;
        const fall = 1 / (1 + away * away * 0.55) - 0.012;
        reach[(row - top) * wide + column - left] = Math.max(0, fall);
      }
    }
    return { at: lantern.at, left, right, top, bottom, wide, reach };
  });
  const light = new Float32Array(width * height);

  const draw = (t: number, out: Uint8Array): void => {
    if (t >= OPENING.end) {
      out.set(base);
      return;
    }
    light.fill(0);
    for (const lamp of lamps) {
      const power = flame(t, lamp.at);
      if (power <= 0.004) continue;
      for (let row = lamp.top; row < lamp.bottom; row += 1) {
        let from = (row - lamp.top) * lamp.wide;
        for (let at = row * width + lamp.left; at < row * width + lamp.right; at += 1, from += 1)
          light[at]! += lamp.reach[from]! * power;
      }
    }

    // The moon first, then its light over the water, the hills and her.
    const since = t - OPENING.moon;
    const lit = since > 0;
    const disc = moonSize * (0.55 + 0.5 * outQuart(since / 0.3));
    const spread = 1 - (1 - clamp((since - 0.14) / 1.9)) ** 2.6;
    const edge = lit ? disc + (farthest * 1.25 - disc) * spread : -1;
    const softness = moonSize * (0.12 + 2.2 * spread);
    const rising = smooth(since / 0.14);
    const flash = lit ? Math.exp(-since * 3) * 0.85 : 0;
    // The picture arrives a little close and leans back.
    const zoom = 1 + 0.06 * (1 - outQuart(since / 2));
    const near = lit && zoom > 1.0008;
    const [groundR, groundG, groundB] = ground;

    let at = 0;
    let cell = 0;
    for (let y = 0; y < height; y += 1) {
      const dy = y + 0.5 - moonY;
      for (let x = 0; x < width; x += 1, at += 3, cell += 1) {
        let glow = light[cell]!;
        if (lit) {
          const dx = x + 0.5 - moonX;
          const seen = smooth((edge - Math.sqrt(dx * dx + dy * dy)) / softness + 0.5) * rising;
          glow = Math.max(glow * (1 - seen), 0) + seen * (1 + flash);
        }
        if (glow < 0.006) {
          out[at] = groundR;
          out[at + 1] = groundG;
          out[at + 2] = groundB;
          continue;
        }
        let r: number;
        let g: number;
        let b: number;
        if (near) {
          const u = Math.max(0, moonX + (x + 0.5 - moonX) / zoom - 0.5);
          const v = Math.max(0, moonY + dy / zoom - 0.5);
          const left = u | 0;
          const top = v | 0;
          const fx = u - left;
          const fy = v - top;
          const p = (top * width + left) * 3;
          const right = left + 1 < width ? 3 : 0;
          const down = top + 1 < height ? width * 3 : 0;
          const w00 = (1 - fx) * (1 - fy);
          const w10 = fx * (1 - fy);
          const w01 = (1 - fx) * fy;
          const w11 = fx * fy;
          const q = p + right;
          const s = p + down;
          const e = s + right;
          r = base[p]! * w00 + base[q]! * w10 + base[s]! * w01 + base[e]! * w11;
          g = base[p + 1]! * w00 + base[q + 1]! * w10 + base[s + 1]! * w01 + base[e + 1]! * w11;
          b = base[p + 2]! * w00 + base[q + 2]! * w10 + base[s + 2]! * w01 + base[e + 2]! * w11;
        } else {
          r = base[at]!;
          g = base[at + 1]!;
          b = base[at + 2]!;
        }
        r = groundR + (r - groundR) * glow;
        g = groundG + (g - groundG) * glow;
        b = groundB + (b - groundB) * glow;
        out[at] = r > 255 ? 255 : r < 0 ? 0 : r;
        out[at + 1] = g > 255 ? 255 : g < 0 ? 0 : g;
        out[at + 2] = b > 255 ? 255 : b < 0 ? 0 : b;
      }
    }

    const lids = eyelids(t);
    const shine = (1 - smooth(since / 0.09)) * Math.min(1, lids * 4);
    if (shine <= 0.02) return;
    for (const eye of eyes) {
      overEye(eye, Math.max(0.12, lids), 4.5, width, height, (pixel, away) => {
        const inside = smooth((1.16 - away) * 3);
        // A little of the light gets out, which is what makes it an eye and not a hole.
        const halo = Math.exp(-away * away * 0.32) * 0.26 * lids;
        const power = (inside + (1 - inside) * halo) * shine;
        if (power < 0.01) return;
        for (const c of [0, 1, 2] as const)
          out[pixel + c]! += (EYESHINE[c] - out[pixel + c]!) * power;
      });
    }
  };

  return { width, height, still, draw };
}

/** She blinks: the still picture with her eyes closed. */
export function closedEyes(painting: Raster, still: Raster): Raster {
  const rgb = still.rgb.slice();
  const { width, height } = still;
  for (const eye of eyesIn(painting, width, height)) {
    // Fur from just above the eye, then one line where the lids meet.
    const above = Math.max(0, Math.round(eye.y - eye.ry * 1.9)) * width;
    const from = (above + Math.min(width - 1, Math.round(eye.x))) * 3;
    const fur = [still.rgb[from]!, still.rgb[from + 1]!, still.rgb[from + 2]!] as const;
    overEye(eye, 1, 1.5, width, height, (pixel, away) => {
      const cover = smooth((1.45 - away) * 4);
      for (const c of [0, 1, 2] as const) rgb[pixel + c]! += (fur[c] - rgb[pixel + c]!) * cover;
    });
    overEye({ ...eye, y: eye.y + eye.ry * 0.3 }, 0.2, 1.4, width, height, (pixel, away) => {
      const line = smooth((1.2 - away) * 3) * 0.85;
      for (const c of [0, 1, 2] as const) rgb[pixel + c]! *= 1 - line;
    });
  }
  return { width, height, rgb };
}

/** One picture opening into another from where the new one's light is. */
export function drawChange(
  from: Uint8Array,
  to: Raster,
  source: { readonly x: number; readonly y: number },
  progress: number,
  out: Uint8Array,
): void {
  const { width, height, rgb } = to;
  if (progress >= 1) {
    out.set(rgb);
    return;
  }
  const cx = source.x * width;
  const cy = source.y * height;
  const farthest = Math.hypot(Math.max(cx, width - cx), Math.max(cy, height - cy));
  const run = outQuart(progress);
  const softness = farthest * (0.14 + 0.5 * run);
  const edge = run * (farthest + softness);
  const lift = 1 + 0.35 * (1 - run);
  let at = 0;
  for (let y = 0; y < height; y += 1) {
    const dy = y + 0.5 - cy;
    for (let x = 0; x < width; x += 1) {
      const dx = x + 0.5 - cx;
      const seen = smooth((edge - Math.sqrt(dx * dx + dy * dy)) / softness);
      for (let c = 0; c < 3; c += 1, at += 1) {
        const next = Math.min(255, rgb[at]! * lift);
        out[at] = from[at]! + (next - from[at]!) * seen;
      }
    }
  }
}
