import { expect, test } from "bun:test";

import { stageWindow } from "@/app-shell/stage/stage-window";

test("the row in focus is always on screen and the budget is never passed", () => {
  const heights = [1, 2, 2, 1, 2, 2, 2, 1, 2];
  for (let budget = 2; budget <= 15; budget += 1) {
    for (let at = 0; at < heights.length; at += 1) {
      const { start, end } = stageWindow(heights, at, budget);
      expect(at >= start && at < end).toBe(true);
      expect(heights.slice(start, end).reduce((a, b) => a + b, 0)).toBeLessThanOrEqual(budget);
    }
  }
});

test("there is something to move to on both sides when it fits", () => {
  expect(stageWindow([1, 1, 1, 1, 1, 1, 1], 3, 3)).toEqual({ start: 2, end: 5 });
  expect(stageWindow([1, 1, 1], 9, 10)).toEqual({ start: 0, end: 3 });
  expect(stageWindow([], 0, 10)).toEqual({ start: 0, end: 0 });
});
