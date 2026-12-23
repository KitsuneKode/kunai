import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import { Opening, wordsSide, type OpeningAnswers } from "@/app-shell/opening/Opening";
import { DEFAULT_THEME_NAME, getDesignThemeName, listThemes, setDesignTheme } from "@kunai/design";
import React, { act } from "react";

import { render, stripAnsi } from "../../../harness/render-capture";

const ESC = "\x1b[27u";
const ENTER = "\r";
const DOWN = "\x1b[B";
const LEFT = "\x1b[D";

beforeEach(() => void setDesignTheme(DEFAULT_THEME_NAME));
afterEach(() => void setDesignTheme(DEFAULT_THEME_NAME));

/** The tests' terminal draws no pictures, so it starts at the words. */
async function open(size: { columns: number; rows: number } = { columns: 80, rows: 24 }) {
  const done: (OpeningAnswers | null)[] = [];
  const sound: boolean[] = [];
  const handle = render(
    <Opening
      mode="series"
      soundOn
      canHear
      onSound={(on) => void sound.push(on)}
      onDone={(answers) => void done.push(answers)}
    />,
    size,
  );
  const settle = () =>
    act(async () => {
      for (let turn = 0; turn < 6; turn += 1)
        await new Promise<void>((resolve) => setImmediate(resolve));
    });
  await settle();
  return {
    done,
    sound,
    frame: () => stripAnsi(handle.lastFrame()),
    press: async (...keys: string[]) => {
      for (const key of keys) {
        act(() => handle.stdin.enqueue([key]));
        await settle();
      }
    },
    [Symbol.dispose]: () => handle.unmount(),
  };
}

describe("the opening", () => {
  test("two choices and out", async () => {
    using it = await open();
    expect(it.frame()).toContain("Type a title, watch it.");
    await it.press(ENTER);
    expect(it.frame()).toContain("What do you watch?");
    await it.press(DOWN, ENTER);
    expect(it.frame()).toContain("Pick your colours");
    await it.press(DOWN);
    const picked = getDesignThemeName();
    expect(picked).not.toBe(DEFAULT_THEME_NAME);
    await it.press(ENTER);
    expect(it.done).toEqual([{ mode: "anime", theme: picked }]);
  });

  test("Esc changes nothing, whatever was tried on", async () => {
    using it = await open();
    await it.press(ENTER, ENTER, DOWN, DOWN);
    expect(getDesignThemeName()).not.toBe(DEFAULT_THEME_NAME);
    await it.press(ESC);
    expect(it.done).toEqual([null]);
    expect(getDesignThemeName()).toBe(DEFAULT_THEME_NAME);
  });

  test("left goes back a step and keeps the choice", async () => {
    using it = await open();
    await it.press(ENTER, DOWN, DOWN, ENTER, LEFT);
    expect(it.frame()).toMatch(/▌ YouTube/u);
    await it.press(ENTER, ENTER);
    expect(it.done[0]?.mode).toBe("youtube");
  });

  test("m turns the sound off, and says so", async () => {
    using it = await open();
    expect(it.frame()).toContain("m sound off");
    await it.press("m");
    expect(it.sound).toEqual([false]);
    expect(it.frame()).toContain("m sound on");
  });

  test("keys stay on screen at every size", async () => {
    for (const size of [
      { columns: 50, rows: 16 },
      { columns: 80, rows: 24 },
      { columns: 200, rows: 60 },
    ]) {
      using it = await open(size);
      for (const step of ["Type a title", "What do you watch?", "Pick your colours"]) {
        expect(it.frame(), `${size.columns}x${size.rows}`).toContain(step);
        expect(it.frame(), `${step} at ${size.columns}x${size.rows}`).toContain("Esc skip");
        await it.press(ENTER);
      }
    }
  });

  test("a long window puts the words beside the picture, a tall one under it", () => {
    expect(wordsSide(160, 45)).toBe("left");
    expect(wordsSide(80, 24)).toBe("below");
    expect(wordsSide(100, 60)).toBe("below");
  });

  test("offers every set of colours there is", async () => {
    using it = await open({ columns: 160, rows: 45 });
    await it.press(ENTER, ENTER);
    for (const { label } of listThemes()) expect(it.frame()).toContain(label);
  });
});
