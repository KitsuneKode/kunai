import { describe, expect, test } from "bun:test";
import fs from "node:fs";
import path from "node:path";

import { LANTERNS, PAINTINGS } from "@kunai/design/opening";

import { homeOpening } from "../lib/home-content";
import { fitPainting, paintingFile, type PaintingName } from "../lib/opening/film";
import { FRAGMENT, HEIGHT_PER_WIDTH } from "../lib/opening/shader";

const SCREENS = [
  ["a laptop", 1440, 900],
  ["a wide screen", 3440, 1440],
  ["a phone", 390, 844],
  ["a phone on its side", 844, 390],
  ["a tablet", 820, 1180],
] as const;
const NAMES = Object.keys(PAINTINGS).filter((name): name is PaintingName => name in PAINTINGS);

describe("the opening on the page", () => {
  test.each(SCREENS)("on %s every painting fills its space and keeps its light", (_, w, h) => {
    for (const name of NAMES) {
      const { left, top, across } = fitPainting(name, w, h);
      const upright = w < h;
      const room = upright ? h * 0.62 : h;
      expect(left).toBeGreaterThanOrEqual(0);
      expect(top).toBeGreaterThanOrEqual(0);
      expect(left + w / across).toBeLessThanOrEqual(1.000001);
      expect(top + room / across).toBeLessThanOrEqual(HEIGHT_PER_WIDTH + 0.000001);
      const light = PAINTINGS[name];
      const x = (light.x - left) * across;
      const y = (light.y * HEIGHT_PER_WIDTH - top) * across;
      // Beside the words on a wide screen, above them on an upright one.
      expect(x).toBeGreaterThan(upright ? w * 0.3 : w * 0.5);
      expect(x).toBeLessThan(w * 0.9);
      expect(y).toBeGreaterThan(0);
      expect(y).toBeLessThan(room);
    }
  });

  test("every painting an answer turns to is there to fetch", () => {
    for (const name of ["kanna", ...homeOpening.answers.map((answer) => answer.art)] as const)
      expect(fs.existsSync(path.join(import.meta.dir, "../public", paintingFile(name)))).toBe(true);
  });

  test("the shader lights every lantern the score plays a note for", () => {
    expect(FRAGMENT).toContain(`uniform float power[${LANTERNS.length}]`);
    expect(FRAGMENT.match(/light \+= lamp\(/g)).toHaveLength(LANTERNS.length);
    // A whole number without a point is an integer in GLSL, and does not compile.
    expect(FRAGMENT).not.toMatch(/vec2\((\d+),|, (\d+)\)/);
  });
});
