import { describe, expect, test } from "bun:test";

import { openStretches, toLedges, type Box } from "../lib/kanna/ledges";

const SIZE = 80;
const CARD: Box = { left: 100, right: 900, top: 500, bottom: 700 };
const box = (left: number, right: number, top: number, bottom: number): Box => ({
  left,
  right,
  top,
  bottom,
});

describe("where Kanna may stand", () => {
  test("an edge with clear air above it is hers from end to end", () => {
    expect(openStretches(CARD, [], SIZE)).toEqual([[100, 900]]);
  });

  test("words above an edge keep her out of the space they stand in", () => {
    const line = box(100, 400, 460, 480);
    expect(openStretches(CARD, [line], SIZE)).toEqual([[400, 900]]);
    const middle = box(450, 500, 460, 480);
    expect(openStretches(CARD, [middle], SIZE)).toEqual([
      [100, 450],
      [500, 900],
    ]);
  });

  test("what is well above her head, or below the edge, does not matter", () => {
    const above = box(100, 900, 300, 420);
    const inside = box(100, 900, 510, 540);
    expect(openStretches(CARD, [above, inside], SIZE)).toEqual([[100, 900]]);
  });

  test("a gap she could not turn round in is not worth standing in", () => {
    const words = [box(100, 480, 460, 480), box(560, 900, 460, 480)];
    expect(openStretches(CARD, words, SIZE)).toEqual([]);
  });

  test("her whole body stays between the ends, not only her feet", () => {
    const [ledge] = toLedges([CARD], [], SIZE, "/");
    expect(ledge?.y).toBe(500);
    expect(ledge?.left).toBeGreaterThan(CARD.left + SIZE * 0.3);
    expect(ledge?.right).toBeLessThan(CARD.right - SIZE * 0.3);
  });

  test("the same page gives the same names, so she knows her favourite place", () => {
    const names = () => toLedges([CARD, CARD], [], SIZE, "/docs").map((ledge) => ledge.id);
    expect(names()).toEqual(names());
    expect(new Set(names()).size).toBe(2);
  });
});
