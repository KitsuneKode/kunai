import { expect, test } from "bun:test";

import { startupWindow, playerBudget, remainingStartupMs } from "@/app/playback/startup-window";
import { resolveProviderHedgeDelayMs } from "@/services/playback/provider-resolve-budget-policy";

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

test("a short automatic retry has room for two backups without changing quality-first", () => {
  const balanced = resolveProviderHedgeDelayMs("balanced");
  const fast = resolveProviderHedgeDelayMs("fast");
  expect(fast).toBeGreaterThan(0);
  expect(fast).toBeLessThan(balanced);
  // One interval starts the first backup. Two more open the extra slot
  // when both providers are still running.
  expect(3 * balanced).toBeLessThan(2000);
  expect(resolveProviderHedgeDelayMs("quality-first")).toBe(0);
});
