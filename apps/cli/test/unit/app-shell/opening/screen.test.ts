import { describe, expect, test } from "bun:test";

import type { Raster } from "@/app-shell/opening/light";
import { blockScreen, pixelScreen } from "@/app-shell/opening/screen";

const COLUMNS = 40;
const ROWS = 10;
const ESC = "\x1b";

const filled = (width: number, height: number, value: number): Raster => ({
  width,
  height,
  rgb: new Uint8Array(width * height * 3).fill(value),
});

function blocks() {
  const written: string[] = [];
  const screen = blockScreen({
    columns: COLUMNS,
    rows: ROWS,
    write: (text) => void written.push(text),
    ground: () => [0, 0, 0],
  });
  const { width, height } = screen.still;
  return { screen, written, frame: (value: number) => filled(width, height, value) };
}

/** Where each run of cells starts, counted from one. */
const places = (text: string) =>
  [...text.matchAll(new RegExp(`${ESC}\\[(\\d+);(\\d+)H`, "gu"))].map(
    ([, row, column]) => [Number(row), Number(column)] as const,
  );

describe("a picture made of blocks", () => {
  test("writes nothing when nothing changed", async () => {
    const { screen, written, frame } = blocks();
    await screen.show(frame(90));
    expect(written).toHaveLength(1);
    await screen.show(frame(90));
    expect(written).toHaveLength(1);
  });

  test("skips a step too small to see, but never ends on one", async () => {
    const { screen, written, frame } = blocks();
    await screen.show(frame(90));
    await screen.show(frame(93));
    expect(written).toHaveLength(1);
    await screen.show(frame(93), true);
    expect(written.at(-1)).toContain("48;2;93;93;93m");
  });

  test("keeps off the words once they are up", async () => {
    const { screen, written, frame } = blocks();
    await screen.show(frame(90));
    screen.makeRoom("left");
    await screen.show(frame(180));
    const columns = places(written.at(-1) ?? "").map(([, column]) => column);
    expect(Math.min(...columns)).toBeGreaterThan(COLUMNS * 0.4);
  });

  test("puts back what the letters rubbed out, and blanks the screen when it goes", async () => {
    const { screen, written, frame } = blocks();
    screen.again();
    expect(written).toHaveLength(0);
    await screen.show(frame(90));
    screen.again();
    expect(places(written[1] ?? "")).toHaveLength(ROWS);
    screen.close();
    expect(places(written[2] ?? "")).toHaveLength(ROWS);
    screen.close();
    await screen.show(frame(10));
    expect(written).toHaveLength(3);
  });
});

describe("a picture made of pixels", () => {
  test("the new frame is up before the old one goes, and none is left behind", async () => {
    const held = new Set<number>();
    let most = 0;
    let next = 7;
    const order: string[] = [];
    const screen = pixelScreen({
      columns: COLUMNS,
      rows: ROWS,
      cell: { width: 10, height: 20 },
      allocateId: () => next++,
      transmit: async (_frame, id) => `${ESC}_Ga=t,i=${id};${ESC}\\`,
      write: (text) => {
        for (const [, action, id] of text.matchAll(/_Ga=(\w)(?:,d=I)?,i=(\d+)/gu)) {
          order.push(`${action}${id}`);
          if (action === "t") held.add(Number(id));
          if (action === "d") held.delete(Number(id));
          most = Math.max(most, held.size);
        }
      },
    });
    for (let frame = 0; frame < 3; frame += 1) await screen.show(filled(4, 4, frame));
    expect(order).toEqual(["t7", "p7", "t8", "p8", "d7", "t7", "p7", "d8"]);
    expect(most).toBe(2);
    screen.close();
    expect(held.size).toBe(0);
  });

  test("never sends more pixels than a moving picture needs", () => {
    const screen = pixelScreen({
      columns: 300,
      rows: 80,
      cell: { width: 14, height: 30 },
      allocateId: () => 1,
      write: () => {},
    });
    expect(screen.moving.width).toBeLessThanOrEqual(640);
    expect(screen.still.width).toBeLessThanOrEqual(1280);
  });
});
