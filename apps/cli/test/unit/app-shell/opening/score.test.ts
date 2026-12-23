import { describe, expect, test } from "bun:test";

import { OPENING } from "@/app-shell/opening/light";
import { openingScore, SAMPLE_RATE, smallSound } from "@/app-shell/sound/score";

function read(bytes: Uint8Array) {
  const view = new DataView(bytes.buffer, bytes.byteOffset);
  const text = (at: number) => String.fromCharCode(...bytes.slice(at, at + 4));
  const samples = new Int16Array(bytes.buffer, bytes.byteOffset + 44);
  /** How loud it is around one moment. */
  const loudness = (seconds: number) => {
    const from = Math.round(seconds * SAMPLE_RATE) * 2;
    const part = samples.subarray(from, from + Math.round(0.08 * SAMPLE_RATE) * 2);
    return Math.sqrt(part.reduce((sum, value) => sum + value * value, 0) / part.length);
  };
  return {
    head: [text(0), text(8), view.getUint16(22, true), view.getUint32(24, true)],
    declared: view.getUint32(40, true),
    samples,
    seconds: samples.length / 2 / SAMPLE_RATE,
    peak: samples.reduce((most, value) => Math.max(most, Math.abs(value)), 0),
    loudness,
  };
}

describe("the sound", () => {
  test("is a sound file every system player can read", () => {
    const score = read(openingScore());
    expect(score.head).toEqual(["RIFF", "WAVE", 2, SAMPLE_RATE]);
    expect(score.declared).toBe(score.samples.length * 2);
  });

  test("lands with the moon, and fades to nothing", () => {
    const score = read(openingScore());
    expect(score.loudness(OPENING.moon + 0.02)).toBeGreaterThan(
      score.loudness(OPENING.moon - 0.12) * 1.5,
    );
    expect(score.seconds).toBeGreaterThan(OPENING.end);
    expect(score.loudness(score.seconds - 0.09)).toBeLessThan(200);
  });

  test("is never at full volume, and never starts or ends with a click", () => {
    const sounds = [
      openingScore(),
      ...(["move", "choose", "ready", "purr", "back"] as const).flatMap((kind) =>
        [0, 4, 9].map((step) => smallSound(kind, step)),
      ),
    ].map(read);
    for (const sound of sounds) {
      expect(sound.peak).toBeLessThan(32_767 * 0.8);
      expect(sound.peak).toBeGreaterThan(300);
      expect(Math.abs(sound.samples[0] ?? 0)).toBeLessThan(200);
      expect(Math.abs(sound.samples.at(-1) ?? 1)).toBe(0);
    }
  });
});
