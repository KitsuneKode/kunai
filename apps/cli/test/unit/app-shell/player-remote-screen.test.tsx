import { expect, test } from "bun:test";

import { LoadingShell } from "@/app-shell/loading-shell";
import { timeRow } from "@/app-shell/stage/stage-timeline";
import type { LoadingShellState } from "@/app-shell/types";
import type { PlayerLevels, PlayerMove } from "@/domain/playback/player-move";
import React, { act } from "react";

import { renderWithPointer } from "../../support/pointer-render";

const playing: LoadingShellState = {
  title: "Sintel",
  operation: "playing",
  currentPosition: 100,
  duration: 1_000,
};

function open(state: LoadingShellState = playing, answer: PlayerLevels | null = {}) {
  const moves: PlayerMove[] = [];
  const page = renderWithPointer(
    <LoadingShell
      state={state}
      onStop={() => {}}
      onMove={async (move) => {
        moves.push(move);
        return answer;
      }}
    />,
    { columns: 100, rows: 30 },
  );
  const press = async (keys: string) => {
    await act(async () => page.stdin.enqueue(keys));
  };
  return { ...page, moves, press };
}

test("the keys drive the player, and the clock moves before it answers", async () => {
  const page = open();
  try {
    expect(page.lastFrame()).toContain("Space pause");
    await page.press(" ");
    await page.press("\x1b[C");
    await page.press("\x1b[C");
    expect(page.moves).toEqual([
      { kind: "pause" },
      { kind: "go", to: 110 },
      // From where the last press was heading, not from where the video still is.
      { kind: "go", to: 120 },
    ]);
    expect(page.lastFrame()).toContain("2:00");
    await page.press("5");
    expect(page.moves.at(-1)).toEqual({ kind: "go", to: 500 });
  } finally {
    page.unmount();
  }
});

test("a click on the line goes there, and pointing at it says the time", async () => {
  const page = open();
  try {
    page.hover("playback:timeline");
    expect(page.lastFrame()).toContain("8:2");
    await act(async () => page.click("playback:timeline"));
    const [move] = page.moves;
    if (move?.kind !== "go") throw new Error("the click did not seek");
    expect(Math.abs(move.to - 500)).toBeLessThan(15);
  } finally {
    page.unmount();
  }
});

test("dragging picks once, where the button comes up", async () => {
  const page = open();
  try {
    await act(async () => page.drag("playback:timeline", "playback:timeline", "playback:timeline"));
    expect(page.moves).toHaveLength(1);
  } finally {
    page.unmount();
  }
});

test("the wheel changes the volume and says so", async () => {
  const page = open(playing, { volume: 65 });
  try {
    await act(async () => page.wheel("playback:page", "down"));
    expect(page.moves).toEqual([{ kind: "volume", by: -5 }]);
    expect(page.lastFrame()).toContain("Volume 65%");
  } finally {
    page.unmount();
  }
});

test("a jump the player refused is taken back", async () => {
  const page = open(playing, null);
  try {
    await page.press("\x1b[C");
    expect(page.lastFrame()).toContain("1:40");
  } finally {
    page.unmount();
  }
});

test("the time under the pointer never pushes the row wider", () => {
  for (const column of [0, 3, 20, 55, 59]) {
    const row = timeRow(60, "1:40", "15:00 left", { column, text: "8:20" });
    expect(row.left.length + row.mark.length + row.right.length).toBe(60);
  }
});
