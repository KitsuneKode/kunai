import { afterEach, describe, expect, jest, mock, test } from "bun:test";

import {
  clearRootContentTransitionFrame,
  redrawScreen,
  setMountedFrameClear,
  useWholeFrame,
} from "@/app-shell/shell-screen-clear";
import { onPicturesLost } from "@/app-shell/terminal-pictures";
import { Text } from "ink";
import { createElement } from "react";

import { render } from "../../harness/render-capture";

describe("shell-screen-clear", () => {
  afterEach(() => setMountedFrameClear());

  test("the text renderer keeps control of its cursor and frame", () => {
    const joined = captureStdoutWrites(() => clearRootContentTransitionFrame());
    expect(joined).not.toContain("\x1b[2J");
    expect(joined).not.toContain("\x1b[H");
  });

  test("a mounted pixel overlay uses Ink's own frame clear and releases it on exit", () => {
    const clearFrame = mock(() => {});
    setMountedFrameClear(clearFrame);
    const joined = captureStdoutWrites(() => clearRootContentTransitionFrame());
    expect(clearFrame).toHaveBeenCalledTimes(1);
    expect(joined).not.toContain("\x1b[2J");

    setMountedFrameClear();
    captureStdoutWrites(() => clearRootContentTransitionFrame());
    expect(clearFrame).toHaveBeenCalledTimes(1);
  });

  test("Ctrl+L sends every picture again, then every letter", () => {
    const steps: string[] = [];
    const handle = render(createElement(Page), { columns: 40, rows: 6 });
    const stop = onPicturesLost(() => steps.push("pictures"));
    try {
      handle.stdout.write = (chunk: string) => {
        if (chunk.includes("a line of text")) steps.push("text");
        return true;
      };
      captureStdoutWrites(redrawScreen);
      expect(steps).toEqual(["pictures", "text"]);
    } finally {
      stop();
      handle.unmount();
    }
  });

  test("a narrower window starts from a clean screen and ends with a whole frame", () => {
    jest.useFakeTimers();
    const handle = render(createElement(Page), { columns: 40, rows: 6 });
    const writes: string[] = [];
    try {
      handle.stdout.write = (chunk: string) => writes.push(chunk) > 0;
      const resize = (columns: number) => {
        writes.length = 0;
        handle.stdout.columns = columns;
        handle.stdout.emit("resize");
      };
      resize(30);
      expect(writes[0]).toBe(WIPE);

      resize(50);
      expect(writes).not.toContain(WIPE);
      // The same words at a new width: Ink alone would write nothing here.
      writes.length = 0;
      jest.advanceTimersByTime(60);
      const output = writes.join("");
      expect(output.indexOf("a line of text")).toBeGreaterThan(output.indexOf(WIPE));
    } finally {
      handle.unmount();
      jest.useRealTimers();
    }
  });
});

const WIPE = "\x1b[H\x1b[J";

function Page() {
  useWholeFrame();
  return createElement(Text, null, "a line of text");
}

function captureStdoutWrites(run: () => void): string {
  const writes: string[] = [];
  const stdout = process.stdout;
  const originalWrite = stdout.write;
  const originalIsTTY = stdout.isTTY;
  Object.defineProperty(stdout, "isTTY", { value: true, configurable: true });
  const record: typeof stdout.write = (chunk) => {
    writes.push(chunk instanceof Uint8Array ? Buffer.from(chunk).toString("utf8") : chunk);
    return true;
  };
  stdout.write = record;
  try {
    run();
  } finally {
    stdout.write = originalWrite;
    Object.defineProperty(stdout, "isTTY", { value: originalIsTTY, configurable: true });
  }
  return writes.join("");
}
