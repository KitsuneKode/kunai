import { afterEach, beforeEach, expect, test } from "bun:test";
import { EventEmitter } from "node:events";

import { keepPictures, watchFrames, type FrameDamage } from "@/app-shell/frame-damage";
import { __testing as overlayTesting, SixelOverlayManager } from "@/app-shell/sixel-overlay";
import { render, Text } from "ink";
import React from "react";

const PICTURE = "PIXELS";
const saved = { ...overlayTesting.runtime };
let written: string[] = [];
let stdout = terminal();

/** A terminal that only remembers what it was sent. */
function terminal(): NodeJS.WriteStream {
  return Object.assign(Object.create(new EventEmitter()), {
    columns: 20,
    rows: 6,
    isTTY: true,
    write: (chunk: string, done?: () => void) => {
      written.push(chunk);
      if (done) queueMicrotask(done);
      return true;
    },
  });
}

beforeEach(() => {
  written = [];
  stdout = terminal();
  overlayTesting.runtime.isWindows = () => false;
  overlayTesting.runtime.schedule = (flush) => queueMicrotask(flush);
  overlayTesting.runtime.write = (text) => void written.push(text);
});
afterEach(() => {
  Object.assign(overlayTesting.runtime, saved);
});

const turn = () => new Promise<void>((resolve) => setImmediate(resolve));
const lines = (...text: string[]) => <Text>{text.join("\n")}</Text>;

/** Ink as the shell runs it: only changed lines are written. */
async function draw(output: NodeJS.WriteStream, first: React.ReactNode) {
  const ink = render(first, {
    stdout: output,
    alternateScreen: true,
    incrementalRendering: true,
    interactive: true,
    maxFps: 1_000,
    patchConsole: false,
  });
  await ink.waitUntilRenderFlush();
  return {
    async show(next: React.ReactNode) {
      ink.rerender(next);
      await ink.waitUntilRenderFlush();
      await turn();
    },
    close: () => ink.unmount(),
  };
}

test("reads the changed rows back from what Ink writes", async () => {
  const seen: FrameDamage[] = [];
  const watched = watchFrames(stdout, {
    pictures: () => [],
    damaged: (damage) => void seen.push(damage),
    settle: () => {},
  });
  const ink = await draw(watched, lines("a", "b", "c", "d"));
  const changed = async (...text: string[]) => {
    seen.length = 0;
    await ink.show(lines(...text));
    return [...seen];
  };

  expect(await changed("a", "b", "c", "d")).toEqual([]);
  expect(await changed("a", "X", "c", "d")).toEqual([new Set([1])]);
  expect(await changed("Y", "X", "c", "Z")).toEqual([new Set([0, 3])]);
  ink.close();
});

test("a write that draws nothing is no damage, and a full redraw is all of it", () => {
  expect(keepPictures("\x1b[?25l", []).damage).toBeNull();
  expect(keepPictures("\x1b[5;1H", []).damage).toBeNull();
  expect(keepPictures("\x1b[2J\x1b[Hone\ntwo", []).damage).toBe("all");
  expect(keepPictures("one\ntwo\n", []).damage).toBe("all");
});

test("a picture is sent again only when a row under it changed", async () => {
  const manager = new SixelOverlayManager();
  const ink = await draw(
    manager.watch(stdout, () => {}),
    lines("clock 1", "", "", "foot"),
  );
  manager.register("art", { rect: { x: 2, y: 1, width: 4, height: 2 }, sixel: PICTURE });
  await turn();
  await turn();
  const sent = () => written.filter((text) => text.includes(PICTURE)).length;
  expect(sent()).toBe(1);

  await ink.show(lines("clock 2", "", "", "foot"));
  await ink.show(lines("clock 3", "", "", "feet"));
  expect(sent()).toBe(1);

  // Words beside it, on its own rows.
  await ink.show(lines("clock 3", "ab    cd", "", "feet"));
  await ink.show(lines("clock 3", "ax    yd", "", "feet"));
  expect(sent()).toBe(1);

  await ink.show(lines("clock 3", "", "a word", "feet"));
  expect(sent()).toBe(2);
  ink.close();
});

/** What a terminal shows, one string per row, from the moves and erases Ink uses. */
function replay(rows: string[], text: string): string[] {
  const grid = rows.map((row) => [...row.padEnd(12)]);
  let [x, y] = [0, 0];
  // oxlint-disable-next-line eslint/no-control-regex -- terminal sequences start with ESC
  for (const [token] of text.matchAll(/\x1b\[[?\d;]*[A-Za-z]|[\s\S]/g)) {
    const count = Number(/\d+/.exec(token)?.[0] ?? 1);
    const row = grid[y] ?? [];
    if (token === "\n" || token.endsWith("E")) [x, y] = [0, y + 1];
    else if (token.endsWith("G") && token.length > 1) x = count - 1;
    else if (token.endsWith("K") && token.length > 1) row.fill(" ", x);
    else if (token.endsWith("X") && token.length > 1) row.fill(" ", x, x + count);
    else if (token.length === 1) row[x++] = token;
  }
  return grid.map((row) => row.join("").trimEnd());
}

test("words beside a picture change and the picture's cells are left alone", () => {
  const picture = [{ x: 4, y: 1, width: 4, height: 1 }];
  const before = ["top", "old #### old", "end"];
  const drawn = (line: string) => keepPictures(`\x1b[2A\x1b[E${line}\n`, picture);

  const whole = drawn("\x1b[1G\x1b[K\x1b[31mnew\x1b[39m      no");
  expect(whole.damage).toBeNull();
  expect(replay(before, whole.text)).toEqual(["top", "new #### no", "end"]);
  expect(whole.text).toContain("\x1b[31mnew");

  expect(replay(before, drawn("\x1b[2G\x1b[Kx").text)).toEqual(["top", "ox  ####", "end"]);
  expect(replay(before, drawn("\x1b[10G\x1b[Kxy").text)).toEqual(["top", "old #### xy", "end"]);

  const over = drawn("\x1b[1G\x1b[Kwords all over");
  expect(over.damage).toEqual(new Set([1]));
  expect(replay(before, over.text)[1]).toBe("words all over");
});

test("a new picture waits for the frame that clears what stood in its place", async () => {
  const waiting: { readonly flush: () => void; readonly delayMs: number }[] = [];
  overlayTesting.runtime.schedule = (flush, delayMs = 0) => void waiting.push({ flush, delayMs });
  const manager = new SixelOverlayManager();
  const ink = await draw(
    manager.watch(stdout, () => {}),
    lines("top", "a name", "", "foot"),
  );
  written = [];
  manager.commit("art", { rect: { x: 0, y: 1, width: 8, height: 2 }, sixel: PICTURE });
  expect(waiting.map(({ delayMs }) => delayMs > 16)).toEqual([true]);

  await ink.show(lines("top", "", "", "foot"));
  for (const { flush } of waiting.splice(0)) flush();
  const cleared = written.findIndex((text) => text.includes("\x1b[K"));
  const painted = written.flatMap((text, at) => (text.includes(PICTURE) ? [at] : []));
  expect(cleared).toBeGreaterThanOrEqual(0);
  expect(painted).toHaveLength(1);
  expect(painted[0]).toBeGreaterThan(cleared);
  ink.close();
});

test("a picture that leaves is cleared before the page that replaces it", async () => {
  const manager = new SixelOverlayManager();
  manager.watch(stdout, () => {});
  manager.register("art", { rect: { x: 2, y: 1, width: 4, height: 2 }, sixel: PICTURE });
  await turn();
  await turn();
  written = [];
  manager.unregister("art");
  const cleared = written.join("");
  expect(cleared).toContain("\x1b[2;3H");
  expect(cleared).toContain("\x1b[3;3H");
  expect(cleared.split("    ").length - 1).toBe(2);
});

test("a picture that moved asks for the rows it left to be drawn again", async () => {
  let redrawn = 0;
  let y = 1;
  const manager = new SixelOverlayManager();
  manager.watch(stdout, () => {
    redrawn += 1;
  });
  const measure = () => ({ x: 2, y, width: 4, height: 2 });
  manager.register("art", { rect: measure(), sixel: PICTURE, measure });
  await turn();
  await turn();
  expect(redrawn).toBe(0);
  y = 3;
  const later: (() => void)[] = [];
  overlayTesting.runtime.schedule = (run) => void later.push(run);
  manager.afterInkRender();
  later.shift()?.();
  expect(written.at(-1)).toContain("\x1b[4;3H");
  // The picture can move while Ink writes the frame, which must end first.
  expect(redrawn).toBe(0);
  later.shift()?.();
  expect(redrawn).toBe(1);
});
