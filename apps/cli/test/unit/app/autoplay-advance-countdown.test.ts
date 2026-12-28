import { expect, test } from "bun:test";

import {
  runAutoplayAdvanceCountdown,
  runVisibleAdvanceCountdown,
} from "@/app/post-play/autoplay-advance-countdown";
import { SessionStateManagerImpl } from "@/domain/session/SessionStateManager";
import type { Logger } from "@/infra/logger/Logger";

test("runAutoplayAdvanceCountdown ticks down and continues by default", async () => {
  const ticks: number[] = [];

  const result = await runAutoplayAdvanceCountdown({
    seconds: 3,
    sleep: async () => {},
    onTick: (remaining) => ticks.push(remaining),
    isCancelled: () => false,
  });

  expect(result).toBe("continue");
  expect(ticks).toEqual([3, 2, 1]);
});

test("runAutoplayAdvanceCountdown cancels when autoplay is paused during the countdown", async () => {
  const ticks: number[] = [];

  const result = await runAutoplayAdvanceCountdown({
    seconds: 5,
    sleep: async () => {},
    onTick: (remaining) => ticks.push(remaining),
    isCancelled: () => remainingCancelledAfterFirstTick(ticks),
  });

  expect(result).toBe("cancelled");
  expect(ticks).toEqual([5]);
});

test("runAutoplayAdvanceCountdown can be skipped by an explicit user action", async () => {
  const ticks: number[] = [];

  const result = await runAutoplayAdvanceCountdown({
    seconds: 5,
    sleep: async () => {},
    onTick: (remaining) => ticks.push(remaining),
    isCancelled: () => false,
    shouldSkip: () => ticks.length >= 2,
  });

  expect(result).toBe("skipped");
  expect(ticks).toEqual([5, 4]);
});

function remainingCancelledAfterFirstTick(ticks: readonly number[]): boolean {
  return ticks.length > 0;
}

const logger: Logger = {
  debug: () => {},
  info: () => {},
  warn: () => {},
  error: () => {},
  fatal: () => {},
  child: () => logger,
};

function countdownSession() {
  const manager = new SessionStateManagerImpl({ logger });
  const run = (onTick: (remaining: number) => void, isCancelled = () => false) =>
    runVisibleAdvanceCountdown(manager, {
      next: { kind: "episode", label: "S01 E02 — Next One" },
      seconds: 3,
      sleep: async () => {},
      onTick,
      isCancelled,
    });
  const answer = (value: "start" | "stop") => {
    const notice = manager.getState().autoNext;
    if (notice) manager.dispatch({ type: "SET_AUTO_NEXT", notice: { ...notice, answer: value } });
  };
  return { manager, run, answer };
}

test("a visible countdown shows every second, then holds until the next thing takes over", async () => {
  const { manager, run } = countdownSession();
  const shown: number[] = [];

  const result = await run(() => shown.push(manager.getState().autoNext?.secondsLeft ?? -1));

  expect(result).toBe("continue");
  expect(shown).toEqual([3, 2, 1]);
  expect(manager.getState().autoNext).toMatchObject({ secondsLeft: 0, secondsTotal: 3 });
  manager.dispatch({ type: "SELECT_EPISODE", episode: { season: 1, episode: 2 } });
  expect(manager.getState().autoNext).toBeNull();
});

test("Play now ends a visible countdown early", async () => {
  const { run, answer } = countdownSession();
  const shown: number[] = [];

  const result = await run((remaining) => {
    shown.push(remaining);
    answer("start");
  });

  expect(result).toBe("skipped");
  expect(shown).toEqual([3]);
});

test("stopping a visible countdown takes it off the screen", async () => {
  const { manager, run, answer } = countdownSession();

  expect(await run(() => answer("stop"))).toBe("cancelled");
  expect(manager.getState().autoNext).toBeNull();
});

test("pausing autoplay during a visible countdown takes it off the screen", async () => {
  const { manager, run } = countdownSession();
  let paused = false;

  const result = await run(
    () => {
      paused = true;
    },
    () => paused,
  );

  expect(result).toBe("cancelled");
  expect(manager.getState().autoNext).toBeNull();
});

test("an answer is taken the moment it is given, not on the next second", async () => {
  const { manager, answer } = countdownSession();
  const result = runVisibleAdvanceCountdown(manager, {
    next: { kind: "episode", label: "S01 E02 — Next One" },
    seconds: 3,
    // The second never ends by itself, so only the answer can finish this.
    sleep: () => new Promise(() => {}),
    onTick: () => {},
    isCancelled: () => false,
  });

  answer("stop");

  expect(await result).toBe("cancelled");
  expect(manager.getState().autoNext).toBeNull();
});

test("asking for the skipped episode ends the countdown at once and says so", async () => {
  const manager = new SessionStateManagerImpl({ logger });
  const skipped = {
    first: { season: 1, episode: 26 },
    firstLabel: "S1 E26",
    note: "Skipped 3 filler episodes",
    landsOn: { season: 1, episode: 29 },
  };
  const ticks: number[] = [];
  const result = await runVisibleAdvanceCountdown(manager, {
    next: { kind: "episode", label: "S1 E29", skipped },
    isCancelled: () => false,
    onTick: (left) => {
      ticks.push(left);
      const notice = manager.getState().autoNext;
      if (notice) {
        manager.dispatch({ type: "SET_AUTO_NEXT", notice: { ...notice, answer: "skipped" } });
      }
    },
    sleep: async () => {},
  });
  expect(result).toBe("instead");
  expect(ticks).toHaveLength(1);
});
