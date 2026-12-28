import { expect, test } from "bun:test";

import { startupWindow, playerBudget, remainingStartupMs } from "@/app/playback/startup-window";

test("a failed file does not restart the episode clock", () => {
  const first = startupWindow("balanced", "guided", 100);
  expect(first?.until).toBe(36100);
  if (!first) throw new Error("missing startup window");
  expect(playerBudget(first, 5100)).toEqual({ noBytesMs: 8000, noProgressMs: 16000 });
  expect(playerBudget(first, 31000)).toEqual({ noBytesMs: 5100, noProgressMs: 5100 });
  expect(remainingStartupMs(first, 36101)).toBe(0);
});
test("fast is tighter and manual and quality-first keep their own timing", () => {
  const fast = startupWindow("fast", "guided", 0);
  expect(fast?.until).toBe(22000);
  expect(startupWindow("balanced", "manual", 0)).toBeUndefined();
  expect(startupWindow("quality-first", "guided", 0)).toBeUndefined();
});
