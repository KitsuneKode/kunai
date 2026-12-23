import { describe, expect, test } from "bun:test";

import { coverAt, parseHexColor, shadeStageArtwork } from "@/app-shell/stage/stage-scrim";

const GROUND = [20, 20, 22] as const;

function white(width: number, height: number, alpha = 255) {
  const rgba = new Uint8Array(width * height * 4).fill(255);
  for (let at = 3; at < rgba.length; at += 4) rgba[at] = alpha;
  return { width, height, rgba };
}

function shade(over: Partial<Parameters<typeof shadeStageArtwork>[0]> = {}) {
  const width = 100;
  const height = 50;
  const rgb = shadeStageArtwork({
    image: white(200, 100),
    look: "home",
    width,
    height,
    columns: 120,
    ground: GROUND,
    ...over,
  });
  return (x: number, y: number) => rgb[(y * width + x) * 3] ?? -1;
}

describe("stage artwork shade", () => {
  test("text on the left sits on near-ground pixels while the right keeps the picture", () => {
    const at = shade();
    expect(at(0, 12)).toBeLessThan(50);
    expect(at(95, 12)).toBeGreaterThan(180);
  });

  test("white artwork is dark enough to read on wherever a title page writes", () => {
    const at = shade({ look: "title" });
    // The synopsis column ends near 57% of the width.
    for (const x of [0, 20, 40, 56]) expect(at(x, 12)).toBeLessThan(90);
    // The result count sits at the right edge, on the tab row.
    expect(shade({ look: "results" })(95, 6)).toBeLessThan(80);
  });

  test("the picture has ended by the bottom row", () => {
    expect(shade()(95, 49)).toBe(GROUND[0]);
  });

  test("the results list is covered fully; its text runs over the left half", () => {
    const at = shade({ look: "results" });
    expect(at(0, 10)).toBe(GROUND[0]);
    expect(at(40, 10)).toBe(GROUND[0]);
  });

  test("a narrow terminal keeps less of the picture everywhere", () => {
    expect(shade({ columns: 60 })(95, 12)).toBeLessThan(shade()(95, 12));
  });

  test("a poster is placed on the right instead of stretched across", () => {
    const at = shade({ image: white(100, 200) });
    expect(at(30, 12)).toBe(GROUND[0]);
    expect(at(95, 12)).toBeGreaterThan(180);
  });

  test("a pale picture has no bright band between the tabs and the words below", () => {
    const at = shade({ look: "results" });
    const down = Array.from({ length: 50 }, (_, y) => at(95, y));
    expect(Math.max(...down)).toBeLessThan(150);
    // Dark artwork is left as it is: the hold only reaches what would glare.
    const dark = white(200, 100);
    dark.rgba.forEach((_, i) => i % 4 !== 3 && (dark.rgba[i] = 70));
    expect(shade({ look: "results", image: dark })(95, 14)).toBeGreaterThan(55);
  });

  test("a hard edge is blended, so drawn lines do not turn into stairs", () => {
    // Three black columns, then a white one: the edge lands where nothing is shaded.
    const rgba = new Uint8Array(4 * 2 * 4).fill(255);
    for (const y of [0, 1]) rgba.fill(0, y * 16, y * 16 + 12);
    for (const y of [0, 1]) for (const x of [0, 1, 2]) rgba[(y * 4 + x) * 4 + 3] = 255;
    const at = shade({ look: "open", image: { width: 4, height: 2, rgba } });
    const across = Array.from({ length: 20 }, (_, index) => at(67 + index, 20));
    expect(new Set(across).size).toBeGreaterThan(12);
    expect(across).toEqual(across.toSorted((a, b) => a - b));
  });

  test("transparent artwork shows the ground", () => {
    expect(shade({ image: white(200, 100, 0) })(95, 12)).toBe(GROUND[0]);
  });
});

test("cover is interpolated between stops and held past the ends", () => {
  const stops = [
    [0.2, 0],
    [0.6, 1],
  ] as const;
  expect(coverAt(stops, 0)).toBe(0);
  expect(coverAt(stops, 0.4)).toBeCloseTo(0.5);
  expect(coverAt(stops, 1)).toBe(1);
});

test("only a full hex colour is a ground; NO_COLOR has none", () => {
  expect(parseHexColor("#14Ff0a")).toEqual([20, 255, 10]);
  expect(parseHexColor("")).toBeNull();
  expect(parseHexColor("#fff")).toBeNull();
});
