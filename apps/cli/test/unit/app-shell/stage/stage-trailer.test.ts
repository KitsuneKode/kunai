import { expect, test } from "bun:test";

import { browseStageKeys } from "@/app-shell/stage/stage-browse-keys";
import { detailsActions } from "@/app-shell/stage/stage-details";
import { drawTrailerFrame, trailerBox } from "@/app-shell/stage/stage-trailer";

const CELL = { width: 10, height: 21 };

test("the box keeps the shape of a film and stays inside the page", () => {
  for (const [width, rows] of [
    [84, 23],
    [72, 14],
    [200, 60],
  ] as const) {
    const box = trailerBox(width, rows, CELL);
    if (!box) throw new Error("no box");
    expect(box.cols).toBeLessThanOrEqual(width);
    expect(box.rows).toBeLessThanOrEqual(rows);
    expect((box.cols * CELL.width) / (box.rows * CELL.height)).toBeCloseTo(16 / 9, 0);
  }
});

test("too small to watch is not shown at all", () => {
  expect(trailerBox(30, 40, CELL)).toBeNull();
  expect(trailerBox(100, 6, CELL)).toBeNull();
});

test("the new picture is up before the old one goes, and the cursor is put back", () => {
  const frame = { memory: "bmFtZQ==", width: 640, height: 360 };
  const text = drawTrailerFrame(frame, { x: 4, y: 9 }, { cols: 80, rows: 21 }, 12, 11);
  expect(text.indexOf("i=12,")).toBeLessThan(text.indexOf("a=d,d=I,i=11"));
  expect(text).toContain("\x1b[10;5H");
  expect(text.startsWith("\x1b[?2026h\x1b7")).toBe(true);
  expect(text.endsWith("\x1b8\x1b[?2026l")).toBe(true);
});

test("the button and the keys say what they do while it plays", () => {
  const can = { play: true, watchlist: false, queue: false, download: false, page: false };
  const sheet = { trailerUrl: "https://example.test/t", links: { items: [] } };
  // SAFETY: the actions read only these two fields of the sheet.
  const actions = (trailerOn: boolean) =>
    detailsActions(sheet as never, { ...can, trailer: true, trailerOn }).map(({ label }) => label);
  expect(actions(false)).toEqual(["Play", "Trailer"]);
  expect(actions(true)).toEqual(["Play", "Stop trailer"]);
  const keys = browseStageKeys({ kind: "details", choices: 2, trailer: true }, "series");
  expect(keys.map(({ key, label }) => `${key} ${label}`)).toEqual([
    "Space pause",
    "m mute",
    "←→ choose",
    "Esc stop",
    "/ commands",
    "Ctrl+G home",
  ]);
});
