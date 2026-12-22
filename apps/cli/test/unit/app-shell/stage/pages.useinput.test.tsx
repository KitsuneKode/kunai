import { afterEach, describe, expect, spyOn, test } from "bun:test";

import { CountInstall } from "@/app-shell/stage/count-install";
import { MachineCheck } from "@/app-shell/stage/machine-check";
import { PlayerMissing } from "@/app-shell/stage/player-missing";
import type { CapabilitySnapshot } from "@/ui";
import React, { act } from "react";

import { ARCH, READY_MACHINE, WITHOUT_MPV, WITHOUT_YTDLP } from "../../../harness/capture-pages";
import { captureFrame, render, stripAnsi } from "../../../harness/render-capture";
import { UNSET_PAYLOAD_FIXTURE } from "../../../support/analytics-fixtures";
import { renderWithPointer } from "../../../support/pointer-render";

/** Escape as a terminal with the Kitty keyboard protocol sends it: no wait to tell it apart. */
const ESC = "\x1b[27u";
const ENTER = "\r";
const DOWN = "\x1b[B";

/** A few turns of the loop: the key, its promise, and the paint after it. */
const settle = () =>
  act(async () => {
    for (let turn = 0; turn < 4; turn += 1)
      await new Promise<void>((resolve) => setImmediate(resolve));
  });

function mount(node: React.ReactElement) {
  const handle = render(node, { columns: 80, rows: 24 });
  return {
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

describe("counting the install", () => {
  const answers = async (...keys: string[]) => {
    const seen: string[] = [];
    using page = mount(
      <CountInstall payload={UNSET_PAYLOAD_FIXTURE} onAnswer={(answer) => seen.push(answer)} />,
    );
    await page.press(...keys);
    return seen;
  };

  test("only y says yes; n and Escape say no", async () => {
    expect(await answers("y")).toEqual(["enabled"]);
    expect(await answers("n")).toEqual(["disabled"]);
    expect(await answers(ESC)).toEqual(["disabled"]);
  });

  test("Enter, arrows, space, capitals and other letters answer nothing", async () => {
    expect(await answers(ENTER, DOWN, " ", "Y", "s", "q", "\x19")).toEqual([]);
  });

  test("no click anywhere on the page says yes", async () => {
    const seen: string[] = [];
    const page = renderWithPointer(
      <CountInstall payload={UNSET_PAYLOAD_FIXTURE} onAnswer={(answer) => seen.push(answer)} />,
      { columns: 80, rows: 24 },
    );
    try {
      await settle();
      for (const region of page.dispatcher.debugRegions()) page.click(region.id);
      await settle();
      expect(seen).not.toContain("enabled");
    } finally {
      page.unmount();
    }
  });

  test.each([
    [40, 16],
    [60, 20],
    [80, 24],
    [200, 60],
  ])("everything that would be sent is on screen at %d by %d", (columns, rows) => {
    const frame = captureFrame(
      <CountInstall payload={UNSET_PAYLOAD_FIXTURE} onAnswer={() => {}} />,
      { columns, rows },
    );
    expect(frame.split("\n").length).toBeLessThanOrEqual(rows);
    for (const [name, value] of Object.entries(UNSET_PAYLOAD_FIXTURE))
      expect(frame).toMatch(new RegExp(`${name}\\s+${String(value).slice(0, 12)}`));
    expect(frame).toContain("y  Yes, count me");
    expect(frame).toContain("n  No, send nothing");
    expect(frame).toContain("IP address.");
  });
});

describe("a missing player", () => {
  let restore: () => void = () => {};
  afterEach(() => restore());

  /** Hands the page's own interval to the test, so nothing waits. */
  function holdTimer() {
    const ticks: (() => void)[] = [];
    const spy = spyOn(globalThis, "setInterval").mockImplementation(((run: () => void) => {
      ticks.push(run);
      return { unref: () => {}, ref: () => {} };
    }) as never);
    restore = () => spy.mockRestore();
    return async () => {
      act(() => ticks.at(-1)?.());
      await settle();
    };
  }

  test("goes on by itself once the player is installed", async () => {
    const tick = holdTimer();
    let installed = false;
    const done: string[] = [];
    using page = mount(
      <PlayerMissing
        snapshot={WITHOUT_MPV}
        found={async () => installed}
        onCopy={async () => true}
        onDone={(result) => done.push(result)}
        target={ARCH}
      />,
    );
    expect(page.frame()).toContain("sudo pacman -S mpv");
    await tick();
    expect(done).toEqual([]);
    installed = true;
    await tick();
    expect(done).toEqual(["found"]);
  });

  test("Enter says it looked, c copies the command, Escape browses without one", async () => {
    const copied: string[] = [];
    const done: string[] = [];
    using page = mount(
      <PlayerMissing
        snapshot={WITHOUT_MPV}
        found={async () => false}
        onCopy={async (command) => copied.push(command) > 0}
        onDone={(result) => done.push(result)}
        target={ARCH}
      />,
    );
    await page.press(ENTER);
    expect(page.frame()).toContain("Still no mpv.");
    await page.press("c");
    expect(copied).toEqual(["sudo pacman -S mpv"]);
    expect(page.frame()).toContain("Copied.");
    await page.press(ESC);
    expect(done).toEqual(["browse"]);
  });

  test("names VLC when VLC is the player this session uses", () => {
    const snapshot: CapabilitySnapshot = {
      ...READY_MACHINE,
      mpv: false,
      mpvRequired: false,
      vlc: false,
      vlcRequired: true,
    };
    using page = mount(
      <PlayerMissing
        snapshot={snapshot}
        found={async () => false}
        onCopy={async () => true}
        onDone={() => {}}
        target={ARCH}
      />,
    );
    expect(page.frame()).toContain("VLC is missing");
    expect(page.frame()).not.toContain("mpv");
  });
});

describe("the machine check", () => {
  function open(initial: CapabilitySnapshot, recheck: () => Promise<CapabilitySnapshot>) {
    const seen: string[] = [];
    const page = mount(
      <MachineCheck
        initial={initial}
        recheck={recheck}
        onCopy={async (command) => seen.push(`copy ${command}`) > 0}
        onDone={(next) => seen.push(next)}
        target={ARCH}
      />,
    );
    return Object.assign(page, { seen });
  }

  test("opens on what is missing, and Enter checks again", async () => {
    using page = open(WITHOUT_YTDLP, async () => READY_MACHINE);
    expect(page.frame()).toContain("yt-dlp is missing");
    await page.press("c");
    expect(page.seen).toEqual(["copy sudo pacman -S yt-dlp"]);
    await page.press(ENTER);
    expect(page.frame()).toContain("Everything is here");
    expect(page.frame()).not.toContain("pacman");
  });

  test("a check that fails says so and keeps the last answer", async () => {
    using page = open(WITHOUT_YTDLP, async () => {
      throw new Error("probe failed");
    });
    await page.press(ENTER);
    expect(page.frame()).toContain("Could not check. Try again.");
    expect(page.frame()).toContain("yt-dlp is missing");
  });

  test("s goes to settings and Escape closes", async () => {
    using page = open(READY_MACHINE, async () => READY_MACHINE);
    await page.press("s", ESC);
    expect(page.seen).toEqual(["settings", "close"]);
  });
});
