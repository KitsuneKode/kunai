import { describe, expect, test } from "bun:test";

import { createSleepTimer } from "@/app/serve/web/sleep.js";

describe("sleep timer and stop after this episode", () => {
  test("counts down with injected clock and pauses playback on expiry", () => {
    let time = 1_000_000;
    let expired = 0;
    let scheduled: (() => void) | undefined;
    let delay = 0;
    let cleared = 0;

    const timer = createSleepTimer({
      onExpire: () => {
        expired += 1;
      },
      now: () => time,
      setTimer: ((fn: () => void, ms: number) => {
        scheduled = fn;
        delay = ms;
        return 42;
      }) as unknown as typeof setTimeout,
      clearTimer: (() => {
        cleared += 1;
      }) as unknown as typeof clearTimeout,
    });

    timer.setMinutes(30);
    expect(delay).toBe(30 * 60_000);
    expect(timer.label()).toBe("Sleep in 30 min");

    time += 14 * 60_000 + 10_000;
    expect(timer.remainingMinutes()).toBe(16);

    scheduled!();
    expect(expired).toBe(1);
    expect(timer.state.endsAt).toBeNull();
    expect(timer.label()).toBe("");

    timer.setMinutes(15);
    timer.setMinutes(0);
    expect(cleared).toBe(1);
    expect(timer.label()).toBe("");
  });

  test("stop after this episode consumes once and resets cleanly", () => {
    const timer = createSleepTimer({
      onExpire: () => {},
      setTimer: (() => 1) as unknown as typeof setTimeout,
      clearTimer: (() => {}) as unknown as typeof clearTimeout,
    });

    timer.setStopAfterCurrent(true);
    expect(timer.label()).toBe("Stops after this episode");
    expect(timer.consumeStopAfterCurrent()).toBe(true);
    expect(timer.consumeStopAfterCurrent()).toBe(false);
    expect(timer.label()).toBe("");

    timer.setMinutes(45);
    timer.setStopAfterCurrent(true);
    expect(timer.label()).toBe("Sleep in 45 min · Stops after this episode");
    timer.reset();
    expect(timer.label()).toBe("");
  });
});
