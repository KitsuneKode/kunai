import { describe, expect, test } from "bun:test";

import {
  createFilm,
  drawChange,
  printPainting,
  type Grade,
  type Raster,
} from "@/app-shell/opening/light";
import { loadPicture, PICTURES } from "@/app-shell/opening/pictures";
import { eyelids, LANTERNS, OPENING } from "@kunai/design/opening";

const WIDTH = 160;
const HEIGHT = 90;
const NIGHT: Grade = {
  ground: [12, 12, 11],
  shadow: [12, 12, 11],
  accent: [255, 143, 177],
  text: [240, 235, 225],
  strength: 0,
};

const painting = async (): Promise<Raster> => {
  const loaded = await loadPicture("kanna");
  if (!loaded) throw new Error("the painting did not load");
  return loaded;
};
const light = (rgb: Uint8Array) => rgb.reduce((sum, value) => sum + value, 0) / rgb.length;
const farthest = (one: Uint8Array, other: Uint8Array) =>
  one.reduce((most, value, at) => Math.max(most, Math.abs(value - (other[at] ?? 0))), 0);

describe("the opening film", () => {
  test("goes from a dark room to exactly the picture that stays", async () => {
    const film = createFilm(await painting(), WIDTH, HEIGHT, NIGHT, "left");
    const frame = new Uint8Array(WIDTH * HEIGHT * 3);

    film.draw(0, frame);
    expect(
      farthest(
        frame,
        frame.map((_, at) => NIGHT.ground[at % 3] ?? 0),
      ),
    ).toBeLessThan(4);

    film.draw(OPENING.moon - 0.05, frame);
    const lanterns = light(frame);
    film.draw(OPENING.moon + 0.6, frame);
    expect(light(frame)).toBeGreaterThan(lanterns * 1.8);

    // The sharp still takes the film's place, so any difference would be a jump.
    film.draw(OPENING.end, frame);
    expect(farthest(frame, film.still.rgb)).toBeLessThan(3);
  });

  test("lights the lanterns one after another, all before the moon", () => {
    const starts = LANTERNS.map((lantern) => lantern.at);
    expect(starts).toEqual(starts.toSorted((a, b) => a - b));
    expect(new Set(starts).size).toBe(starts.length);
    expect(Math.max(...starts)).toBeLessThan(OPENING.eyesOpen + 0.5);
    expect(OPENING.eyesOpen).toBeLessThan(OPENING.moon);
    expect(OPENING.moon).toBeLessThan(OPENING.words);
  });

  test("she looks before the light comes, and blinks once on the way", () => {
    expect(eyelids(OPENING.eyesOpen - 0.1)).toBe(0);
    const looking = Array.from({ length: 100 }, (_, step) =>
      eyelids(OPENING.eyesOpen + 0.3 + (step / 100) * (OPENING.moon - OPENING.eyesOpen - 0.3)),
    );
    expect(Math.max(...looking)).toBeCloseTo(1, 1);
    expect(Math.min(...looking)).toBeLessThan(0.3);
    expect(looking.at(-1)).toBeGreaterThan(0.9);
  });
});

describe("a picture in the colours of the page", () => {
  test("leaves the words' side in the page's own colour", async () => {
    for (const ground of [
      [12, 12, 11],
      [255, 255, 255],
    ] as const) {
      const grade: Grade = { ...NIGHT, ground, strength: 0.6 };
      const printed = printPainting(await painting(), WIDTH, HEIGHT, grade, "left");
      for (let y = 0; y < HEIGHT; y += 7) {
        const at = (y * WIDTH + 8) * 3;
        expect(Array.from(printed.rgb.subarray(at, at + 3))).toEqual([...ground]);
      }
    }
  });

  test("every choice has a picture that loads", async () => {
    // SAFETY: the keys of the table are its names.
    for (const name of Object.keys(PICTURES) as (keyof typeof PICTURES)[]) {
      const loaded = await loadPicture(name);
      expect(loaded?.width, name).toBeGreaterThan(600);
    }
  });

  test("changing pictures starts on the old one and ends on the new one", async () => {
    const next = printPainting(await painting(), WIDTH, HEIGHT, NIGHT, "left");
    const from = new Uint8Array(next.rgb.length).fill(200);
    const out = new Uint8Array(next.rgb.length);
    drawChange(from, next, { x: 0.7, y: 0.4 }, 0, out);
    expect(farthest(out, from)).toBeLessThan(3);
    drawChange(from, next, { x: 0.7, y: 0.4 }, 1, out);
    expect(farthest(out, next.rgb)).toBe(0);
  });
});
