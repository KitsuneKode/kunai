/* oxlint-disable typescript/no-non-null-assertion -- every index is computed from the length of the buffer it reads */
// The sound of the opening, and the few small sounds after it
//
// Written as arithmetic, so there is no recording to license, ship or load. The
// opening is one piece: a low note that rises while the room is dark and a chord
// that lands on the same mark as the light. Everything is in one scale, so any
// two of these sounds agree with each other however fast someone presses keys.

import { LANTERNS, OPENING } from "../opening/light";

export const SAMPLE_RATE = 32_000;
const TAU = Math.PI * 2;

/** D major pentatonic from D4 up. No two of these can clash. */
const SCALE = [293.66, 329.63, 369.99, 440, 493.88, 587.33, 659.26, 739.99, 880, 987.77] as const;

type Stereo = { readonly left: Float32Array; readonly right: Float32Array };

const silence = (seconds: number): Stereo => ({
  left: new Float32Array(Math.ceil(seconds * SAMPLE_RATE)),
  right: new Float32Array(Math.ceil(seconds * SAMPLE_RATE)),
});

/** A plucked tine: a pure note, a quiet bell above it, and a soft knock. */
function pluck(into: Stereo, at: number, hertz: number, loud: number, pan = 0, ring = 1): void {
  const start = Math.round(at * SAMPLE_RATE);
  const length = Math.min(into.left.length - start, Math.round(ring * 2.4 * SAMPLE_RATE));
  const toLeft = Math.sqrt((1 - pan) / 2);
  const toRight = Math.sqrt((1 + pan) / 2);
  for (let i = 0; i < length; i += 1) {
    const t = i / SAMPLE_RATE;
    const attack = Math.min(1, t / 0.004);
    const body = Math.sin(TAU * hertz * t) * Math.exp(-t / (0.5 * ring));
    const bell = Math.sin(TAU * hertz * 2.76 * t) * Math.exp(-t / (0.09 * ring)) * 0.16;
    const octave = Math.sin(TAU * hertz * 2 * t) * Math.exp(-t / (0.22 * ring)) * 0.2;
    const knock = Math.sin(TAU * 190 * t) * Math.exp(-t / 0.012) * 0.22;
    const sample = (body + bell + octave + knock) * attack * loud;
    into.left[start + i]! += sample * toLeft;
    into.right[start + i]! += sample * toRight;
  }
}

/** A held note: three slightly different copies, so it moves a little. */
function hold(
  into: Stereo,
  hertz: number,
  loudness: (t: number) => number,
  from: number,
  to: number,
  spread: number,
): void {
  const start = Math.round(from * SAMPLE_RATE);
  const end = Math.min(into.left.length, Math.round(to * SAMPLE_RATE));
  for (let i = start; i < end; i += 1) {
    const t = i / SAMPLE_RATE;
    const loud = loudness(t);
    if (loud <= 0) continue;
    const drift = 0.0016 * Math.sin(TAU * 0.21 * t);
    const middle = Math.sin(TAU * hertz * t);
    const low = Math.sin(TAU * hertz * (1 - spread) * t + 1.1 + drift);
    const high = Math.sin(TAU * hertz * (1 + spread) * t + 2.3 - drift);
    into.left[i]! += (middle * 0.5 + low * 0.5) * loud;
    into.right[i]! += (middle * 0.5 + high * 0.5) * loud;
  }
}

/** Four echoes per side that never line up: a small wooden room. */
function room(dry: Stereo, wet: number, decay: number): void {
  const taps = [
    [0.0297, 0.0371, 0.0411, 0.0437],
    [0.0311, 0.0353, 0.0403, 0.0451],
  ] as const;
  for (const [side, channel] of [dry.left, dry.right].entries()) {
    const sum = new Float32Array(channel.length);
    for (const seconds of taps[side === 0 ? 0 : 1]) {
      const size = Math.round(seconds * SAMPLE_RATE);
      const line = new Float32Array(size);
      const keep = 10 ** ((-3 * seconds) / decay);
      let at = 0;
      let dull = 0;
      for (let i = 0; i < channel.length; i += 1) {
        const back = line[at]!;
        dull += (back - dull) * 0.42;
        line[at] = channel[i]! + dull * keep;
        sum[i]! += back;
        at = at + 1 === size ? 0 : at + 1;
      }
    }
    for (let i = 0; i < channel.length; i += 1) channel[i]! += sum[i]! * wet * 0.25;
  }
}

/** Same noise every time: two launches sound the same, and a test can compare. */
function noise(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state * 1_664_525 + 1_013_904_223) >>> 0;
    return state / 2_147_483_648 - 1;
  };
}

const between = (t: number, from: number, to: number) =>
  Math.min(1, Math.max(0, (t - from) / (to - from)));

/** Sixteen bit stereo in a WAV, with the loudest moment at `peak`. */
export function wav({ left, right }: Stereo, peak: number): Uint8Array<ArrayBuffer> {
  let top = 0;
  for (let i = 0; i < left.length; i += 1)
    top = Math.max(top, Math.abs(left[i]!), Math.abs(right[i]!));
  const gain = top > 0 ? (peak / top) * 32_767 : 0;
  const bytes = left.length * 4;
  const file = new Uint8Array(44 + bytes);
  const view = new DataView(file.buffer);
  const word = (at: number, text: string) => file.set(new TextEncoder().encode(text), at);
  word(0, "RIFF");
  view.setUint32(4, 36 + bytes, true);
  word(8, "WAVEfmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 2, true);
  view.setUint32(24, SAMPLE_RATE, true);
  view.setUint32(28, SAMPLE_RATE * 4, true);
  view.setUint16(32, 4, true);
  view.setUint16(34, 16, true);
  word(36, "data");
  view.setUint32(40, bytes, true);
  // A sound cut off above silence ends in a click.
  const tail = Math.min(left.length, SAMPLE_RATE * 0.01);
  for (let i = 0; i < left.length; i += 1) {
    const loud = gain * Math.min(1, (left.length - 1 - i) / tail);
    view.setInt16(44 + i * 4, left[i]! * loud, true);
    view.setInt16(46 + i * 4, right[i]! * loud, true);
  }
  return file;
}

export function openingScore(): Uint8Array<ArrayBuffer> {
  const { eyesOpen, blink, moon: bloom } = OPENING;
  const length = bloom + 6.4;
  const sound = silence(length);

  // The dark: a low fifth that grows and holds its breath just before the light.
  const rise = (t: number) =>
    between(t, 0.15, bloom - 0.25) ** 1.7 * (1 - 0.72 * between(t, bloom - 0.28, bloom - 0.04));
  hold(sound, 73.42, (t) => rise(t) * 0.34, 0, bloom, 0.004);
  hold(sound, 110, (t) => rise(t) * 0.2, 0, bloom, 0.003);
  hold(sound, 220.6, (t) => rise(t) ** 1.6 * 0.07, 0, bloom, 0.003);

  // Air, brighter as the light gets closer.
  const next = noise(7);
  let slow = 0;
  let slower = 0;
  for (let i = 0; i < bloom * SAMPLE_RATE; i += 1) {
    const t = i / SAMPLE_RATE;
    slow += (next() - slow) * (0.012 + 0.07 * between(t, 1, bloom) ** 2);
    slower += (slow - slower) * 0.004;
    const air = (slow - slower) * rise(t) * 0.42;
    sound.left[i]! += air;
    sound.right[i]! += air * 0.92;
  }

  // Each lantern as it catches, a step up the scale and further away.
  const climb = [0, 3, 1, 4, 2, 5, 6] as const;
  for (const [index, lantern] of LANTERNS.entries()) {
    const near = Math.min(1, 0.45 + lantern.size * 13);
    pluck(
      sound,
      lantern.at,
      SCALE[climb[index] ?? 6],
      0.15 * near,
      lantern.x * 2 - 1,
      0.55 + near * 0.6,
    );
  }

  // Her eyes: two small notes, then one.
  pluck(sound, eyesOpen, SCALE[3], 0.1, 0.35, 0.5);
  pluck(sound, eyesOpen + 0.09, SCALE[5], 0.12, 0.45, 0.6);
  pluck(sound, blink, SCALE[5], 0.08, 0.4, 0.4);

  // The light. A drum with no edge to it, the chord, and a run up the scale.
  const start = Math.round(bloom * SAMPLE_RATE);
  let turn = 0;
  for (let i = 0; i < 1.6 * SAMPLE_RATE; i += 1) {
    const t = i / SAMPLE_RATE;
    turn += (TAU * (42 + 46 * Math.exp(-t / 0.05))) / SAMPLE_RATE;
    const drum = Math.sin(turn) * Math.min(1, t / 0.006) * Math.exp(-t / 0.42) * 0.62;
    sound.left[start + i]! += drum;
    sound.right[start + i]! += drum;
  }
  const chord = [
    [73.42, 0.2],
    [146.83, 0.17],
    [220, 0.13],
    [293.66, 0.11],
    [369.99, 0.085],
    [440, 0.06],
    [659.26, 0.04],
  ] as const;
  for (const [hertz, loud] of chord) {
    const swell = (t: number) => {
      const s = t - bloom;
      return s < 0 ? 0 : Math.min(1, s / 0.09) * Math.exp(-s / 2.1) * between(s, 6.3, 4.2) * loud;
    };
    hold(sound, hertz, swell, bloom, length, 0.0028);
  }
  const run = [0, 2, 3, 5, 7, 8] as const;
  for (const [step, note] of run.entries())
    pluck(
      sound,
      bloom + 0.02 + step * 0.105,
      SCALE[note],
      0.2 - step * 0.018,
      step * 0.24 - 0.6,
      1.5,
    );
  pluck(sound, OPENING.words + 0.05, SCALE[9], 0.07, 0.2, 1.8);

  room(sound, 0.5, 2.6);
  return wav(sound, 0.5);
}

export type SmallSound = "move" | "choose" | "ready" | "purr" | "back";

/** `step` picks the note for a move, so walking down a list walks up the scale. */
export function smallSound(kind: SmallSound, step = 0): Uint8Array<ArrayBuffer> {
  const note = (index: number) => SCALE[((index % SCALE.length) + SCALE.length) % SCALE.length]!;
  if (kind === "purr") return purr();
  const sound = silence(kind === "ready" ? 1.8 : 0.9);
  if (kind === "move") pluck(sound, 0, note(step), 0.5, 0, 0.32);
  if (kind === "back") pluck(sound, 0, note(0), 0.5, 0, 0.3);
  if (kind === "choose") {
    pluck(sound, 0, note(step), 0.5, -0.2, 0.5);
    pluck(sound, 0.075, note(step + 3), 0.5, 0.2, 0.7);
  }
  if (kind === "ready") {
    pluck(sound, 0, note(0), 0.5, -0.3, 0.9);
    pluck(sound, 0.09, note(3), 0.5, 0, 1);
    pluck(sound, 0.18, note(5), 0.55, 0.3, 1.2);
  }
  room(sound, 0.32, 1.1);
  return wav(sound, kind === "move" ? 0.16 : 0.24);
}

/** About twenty six soft beats a second, breathing in and then out. */
function purr(): Uint8Array<ArrayBuffer> {
  const sound = silence(1.7);
  const next = noise(11);
  let low = 0;
  let lower = 0;
  for (let i = 0; i < sound.left.length; i += 1) {
    const t = i / SAMPLE_RATE;
    const breath = Math.sin(Math.PI * between(t, 0, 1.7)) ** 0.8;
    const out = t > 0.85;
    const beat = 0.5 + 0.5 * Math.sin(TAU * (out ? 24 : 27) * t);
    low += (next() - low) * (out ? 0.05 : 0.07);
    lower += (low - lower) * 0.01;
    const body = Math.sin(TAU * (out ? 88 : 97) * t) * 0.1;
    const sample = ((low - lower) * 0.9 + body) * beat ** 2.2 * breath;
    sound.left[i] = sample;
    sound.right[i] = sample;
  }
  return wav(sound, 0.3);
}
