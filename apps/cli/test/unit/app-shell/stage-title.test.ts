import { expect, test } from "bun:test";

import { largeTitleSequence } from "@/app-shell/stage/stage-title";

const draw = (scale: number) =>
  largeTitleSequence({ title: "Severance", scale, width: 40, color: null, ground: null });

test("a title that shrinks to one row is written again on that row alone", () => {
  const drawn = draw(1);
  expect(drawn).toContain("Severance");
  // Any cursor move would put it on a neighbouring row.
  expect(drawn.split("\x1b[").filter((part) => /^\d*[AB]/.test(part))).toEqual([]);
  expect(drawn).not.toContain("\x1b]66;");
});

test("a large title clears every row it covers before drawing", () => {
  const drawn = draw(3);
  expect(drawn.split("\x1b[40X")).toHaveLength(4);
  expect(drawn).toContain("\x1b]66;s=3;Severance");
});
