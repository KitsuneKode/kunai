import { afterEach, expect, jest, test } from "bun:test";

import {
  describeInstallStep,
  reportInstallStep,
  watchInstall,
  type InstallStep,
} from "@/services/update/install-progress";
import { showInstallProgress } from "@/services/update/upgrade-line";

afterEach(() => {
  jest.useRealTimers();
  reportInstallStep(null);
});

const half = {
  kind: "downloading",
  receivedBytes: 15_000_000,
  totalBytes: 30_000_000,
} satisfies InstallStep;

test("someone who looks late sees the step under way", () => {
  reportInstallStep(half);
  const seen: InstallStep[] = [];
  const stop = watchInstall((step) => seen.push(step));
  reportInstallStep({ kind: "installing" });
  stop();
  reportInstallStep({ kind: "checking" });
  expect(seen).toEqual([half, { kind: "installing" }]);
});

test("nothing is shown once the install is over", () => {
  reportInstallStep(half);
  reportInstallStep(null);
  const seen: InstallStep[] = [];
  watchInstall((step) => seen.push(step))();
  expect(seen).toEqual([]);
});

test("the bar only moves forward, and never sits full while there is work left", () => {
  const steps: InstallStep[] = [
    { ...half, receivedBytes: 0 },
    half,
    { ...half, receivedBytes: 30_000_000 },
    { kind: "checking" },
    { kind: "installing" },
  ];
  const shares = steps.map((step) => describeInstallStep(step).share ?? -1);
  expect(shares).toEqual([...shares].sort((a, b) => a - b));
  expect(shares.at(-1)).toBeLessThan(1);
  expect(describeInstallStep(half).words).toBe("Downloading, 15 of 30 MB");
});

test("a server that does not say the size gets no bar", () => {
  expect(describeInstallStep({ ...half, totalBytes: null })).toEqual({
    share: null,
    words: "Downloading, 15 MB so far",
  });
});

function draw(isTTY: boolean, env: NodeJS.ProcessEnv) {
  let text = "";
  let clock = 0;
  reportInstallStep(null);
  const stop = showInstallProgress(
    {
      isTTY,
      columns: 0,
      write: (more) => {
        text += more;
        return true;
      },
    },
    env,
    () => clock,
  );
  for (let part = 1; part <= 10; part += 1) {
    clock += 10;
    reportInstallStep({ ...half, receivedBytes: part * 3_000_000 });
  }
  reportInstallStep({ kind: "installing" });
  stop();
  return text;
}

test("a terminal gets one line, redrawn a few times and cleared at the end", () => {
  const text = draw(true, { NO_COLOR: "1" });
  expect(text).not.toContain("\n");
  expect(text.split("\r").length - 1).toBeLessThan(6);
  expect(text).toContain("━");
  expect(text.endsWith("\r\u001B[2K")).toBe(true);
});

test("a pipe gets each step once, in words", () => {
  expect(draw(false, {})).toBe("Downloading.\nInstalling.\n");
});

test("a screen reader gets words, and KUNAI_PLAIN=0 does not", () => {
  expect(draw(true, { INK_SCREEN_READER: "true" })).toBe("Downloading.\nInstalling.\n");
  expect(draw(true, { KUNAI_PLAIN: "1" })).toBe("Downloading.\nInstalling.\n");
  expect(draw(true, { KUNAI_PLAIN: "0", NO_COLOR: "1" })).toContain("━");
});

test("a quiet network wait still animates and stopping clears the timer", () => {
  jest.useFakeTimers();
  const frames: string[] = [];
  const output = { isTTY: true, columns: 30, write: (s: string) => !!frames.push(s) };
  const stop = showInstallProgress(output, { NO_COLOR: "1" });
  try {
    expect(frames[0]).toContain("Preparing download");
    reportInstallStep({ ...half, totalBytes: null });
    jest.advanceTimersByTime(210);
    expect(frames.at(-1)).toContain("15 MB so far");
    expect(frames.at(-1)).not.toBe(frames[1]);
    expect(frames.at(-1)).not.toContain("%");
  } finally {
    stop();
  }
  const ended = frames.length;
  const finish = showInstallProgress(output, { NO_MOTION: "1" });
  try {
    jest.advanceTimersByTime(200);
    expect(frames.length).toBe(ended + 1);
  } finally {
    finish();
  }
});
