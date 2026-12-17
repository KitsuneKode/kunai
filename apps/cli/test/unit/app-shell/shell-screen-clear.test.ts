import { afterEach, describe, expect, mock, test } from "bun:test";

import {
  clearRootContentTransitionFrame,
  setMountedFrameClear,
} from "@/app-shell/shell-screen-clear";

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
});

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
