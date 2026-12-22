// Her strips as the terminal needs them: decoded, sized to the cells, facing
// either way. The files are embedded in the binary and copied from the site's;
// a test holds the two copies equal.

import { preparePoster } from "@/image/native-image";
import type { KannaAction, KannaFrames } from "@kunai/design/kanna";

import bat from "../brand/kanna/bat.webp" with { type: "file" };
import carry from "../brand/kanna/carry.webp" with { type: "file" };
import celebrate from "../brand/kanna/celebrate.webp" with { type: "file" };
import frames from "../brand/kanna/frames.json";
import happy from "../brand/kanna/happy.webp" with { type: "file" };
import idle from "../brand/kanna/idle.webp" with { type: "file" };
import lookDown from "../brand/kanna/look-down.webp" with { type: "file" };
import lookLeft from "../brand/kanna/look-left.webp" with { type: "file" };
import lookRight from "../brand/kanna/look-right.webp" with { type: "file" };
import lookUp from "../brand/kanna/look-up.webp" with { type: "file" };
import peek from "../brand/kanna/peek.webp" with { type: "file" };
import pounce from "../brand/kanna/pounce.webp" with { type: "file" };
import run from "../brand/kanna/run.webp" with { type: "file" };
import sad from "../brand/kanna/sad.webp" with { type: "file" };
import sit from "../brand/kanna/sit.webp" with { type: "file" };
import sleep from "../brand/kanna/sleep.webp" with { type: "file" };
import sniff from "../brand/kanna/sniff.webp" with { type: "file" };
import startled from "../brand/kanna/startled.webp" with { type: "file" };
import tilt from "../brand/kanna/tilt.webp" with { type: "file" };
import wake from "../brand/kanna/wake.webp" with { type: "file" };
import walk from "../brand/kanna/walk.webp" with { type: "file" };
import yawn from "../brand/kanna/yawn.webp" with { type: "file" };

export const KANNA_FRAMES: KannaFrames = frames;

const FILES: Readonly<Record<KannaAction, string>> = {
  bat,
  carry,
  celebrate,
  happy,
  idle,
  "look-down": lookDown,
  "look-left": lookLeft,
  "look-right": lookRight,
  "look-up": lookUp,
  peek,
  pounce,
  run,
  sad,
  sit,
  sleep,
  sniff,
  startled,
  tilt,
  wake,
  walk,
  yawn,
};

/** Filesystem or `/$bunfs/` path; `Bun.file()` reads both. */
export function kannaStripPath(action: KannaAction): string {
  return FILES[action];
}

/** Every frame of an action side by side, straight RGBA, each `size` pixels square. */
export type KannaStrip = {
  readonly frames: number;
  readonly size: number;
  readonly rgba: Uint8Array;
};

/** Turn every frame round in its own square, so frame 0 stays first. */
export function mirrorFrames(strip: KannaStrip): KannaStrip {
  const { size, rgba } = strip;
  const from = new Uint32Array(rgba.buffer, rgba.byteOffset, rgba.byteLength / 4);
  const to = new Uint32Array(from.length);
  // A line of the strip is a whole number of frames, so steps of one frame
  // never cross from one line into the next.
  for (let start = 0; start < from.length; start += size) {
    for (let x = 0; x < size; x++) to[start + x] = from[start + size - 1 - x] ?? 0;
  }
  return { ...strip, rgba: new Uint8Array(to.buffer) };
}

export async function loadKannaStrip(
  action: KannaAction,
  facing: 1 | -1,
  size: number,
): Promise<KannaStrip | null> {
  const count = KANNA_FRAMES.actions[action].frames;
  const bytes = await Bun.file(kannaStripPath(action)).bytes();
  const ready = await preparePoster(bytes, { maxWidthPx: size * count, maxHeightPx: size });
  if (!ready || ready.image.width !== size * count || ready.image.height !== size) return null;
  // A copy, because a decoder may hand back a view that is not aligned to whole pixels.
  const strip = { frames: count, size, rgba: ready.image.rgba.slice() };
  return facing === 1 ? strip : mirrorFrames(strip);
}
