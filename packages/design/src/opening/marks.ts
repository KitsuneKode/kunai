// The opening, as data: when each light comes on, and where it is in the painting
//
// The terminal draws it with arithmetic, the website with a shader, and the score
// is written to the same marks, so all three are one piece.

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

/** The four paintings, and where the light in each one comes from. */
export const PAINTINGS = {
  kanna: { x: 0.7513, y: 0.36 },
  moth: { x: 0.735, y: 0.44 },
  bus: { x: 0.7, y: 0.47 },
  bridge: { x: 0.73, y: 0.37 },
} as const;

/** Where the moon is, and how big, as shares of the painting. */
export const MOON = { ...PAINTINGS.kanna, radius: 0.139 } as const;
export const EYES = [
  { x: 0.7067, y: 0.4075 },
  { x: 0.7578, y: 0.4335 },
] as const;
export const EYE = { rx: 0.0066, ry: 0.0092, tilt: 0.16 } as const;
/** An animal's eyes in the dark: warm, not white. */
export const EYESHINE = [255, 226, 160] as const;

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

export const clamp = (value: number) => (value < 0 ? 0 : value > 1 ? 1 : value);
export const smooth = (value: number) => {
  const t = clamp(value);
  return t * t * (3 - 2 * t);
};
export const outQuart = (value: number) => 1 - (1 - clamp(value)) ** 4;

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
