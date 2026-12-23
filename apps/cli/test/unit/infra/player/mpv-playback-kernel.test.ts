import { describe, expect, test } from "bun:test";

import {
  createPlaybackProgressThrottleState,
  shouldEmitPlaybackProgress,
} from "@/infra/player/mpv-playback-kernel";

describe("mpv playback progress kernel", () => {
  test("throttles frequent progress samples", () => {
    const state = createPlaybackProgressThrottleState();
    const sample = { positionSeconds: 30, durationSeconds: 1200 };
    expect(shouldEmitPlaybackProgress(state, sample, 1_000)).toBe(true);
    expect(shouldEmitPlaybackProgress(state, sample, 2_000)).toBe(false);
    expect(
      shouldEmitPlaybackProgress(state, { positionSeconds: 50, durationSeconds: 1200 }, 3_000),
    ).toBe(true);
  });

  test("says so at once when a held picture moves again", () => {
    const state = createPlaybackProgressThrottleState();
    const at = (positionSeconds: number) => ({ positionSeconds, durationSeconds: 1200 });
    expect(shouldEmitPlaybackProgress(state, at(30), 1_000)).toBe(true);
    expect(shouldEmitPlaybackProgress(state, { ...at(31), pausedForCache: true }, 2_000)).toBe(
      false,
    );
    expect(shouldEmitPlaybackProgress(state, at(31), 3_000)).toBe(true);
    expect(shouldEmitPlaybackProgress(state, at(32), 4_000)).toBe(false);
    expect(shouldEmitPlaybackProgress(state, { ...at(37), seeking: true }, 5_000)).toBe(false);
    expect(shouldEmitPlaybackProgress(state, at(37), 5_200)).toBe(true);
  });
});
