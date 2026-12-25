import { describe, expect, test } from "bun:test";

import type { PlaybackTimingMetadata } from "@/domain/types";
import { createVlcSkipTracker, vlcSeekTarget } from "@/infra/player/vlc/vlc-auto-skip";

const TIMING: PlaybackTimingMetadata = {
  tmdbId: "1",
  type: "series",
  recap: [],
  intro: [{ startMs: 30_000, endMs: 120_400 }],
  credits: [{ startMs: 1_300_000, endMs: 1_380_000 }],
  preview: [],
};

/** Play on from `from`, one second a poll, until a part is skipped or `seconds` pass. */
function playUntilSkip(
  skips: ReturnType<typeof createVlcSkipTracker>,
  from: number,
  seconds = 6,
): { readonly kind: string; readonly at: number } | null {
  for (let at = from; at < from + seconds; at += 1) {
    const moment = skips.observe(at);
    if (moment.kind === "now") return { kind: moment.part.kind, at };
  }
  return null;
}

describe("createVlcSkipTracker", () => {
  test("counts down from three, then skips the intro once, at its end", () => {
    const skips = createVlcSkipTracker({ timing: TIMING });
    expect(skips.observe(10)).toEqual({ kind: "none" });
    expect(skips.observe(31)).toMatchObject({ kind: "soon", seconds: 3 });
    expect(skips.observe(32.5)).toMatchObject({ kind: "soon", seconds: 2 });
    expect(skips.observe(33.5)).toMatchObject({ kind: "soon", seconds: 1 });
    expect(skips.observe(34)).toMatchObject({
      kind: "now",
      part: { kind: "intro", endSeconds: 120.4 },
    });
    // Still inside the segment on the next poll: already done.
    expect(skips.observe(35)).toEqual({ kind: "none" });
  });

  test("the count waits while the picture is paused", () => {
    const skips = createVlcSkipTracker({ timing: TIMING });
    for (let poll = 0; poll < 20; poll += 1) {
      expect(skips.observe(31)).toMatchObject({ kind: "soon", seconds: 3 });
    }
  });

  test("a part shorter than the count still skips before it ends", () => {
    const skips = createVlcSkipTracker({
      timing: { ...TIMING, recap: [{ startMs: 5_000, endMs: 9_000 }] },
    });
    expect(playUntilSkip(skips, 5)).toEqual({ kind: "recap", at: 7 });
  });

  test("a backward seek before the intro re-arms it", () => {
    const skips = createVlcSkipTracker({ timing: TIMING });
    expect(playUntilSkip(skips, 31)?.kind).toBe("intro");
    skips.observe(121);
    skips.observe(5);
    expect(playUntilSkip(skips, 31)?.kind).toBe("intro");
  });

  test("the user's skip key does not wait for the count", () => {
    const skips = createVlcSkipTracker({ timing: TIMING });
    skips.observe(31);
    expect(skips.manual()?.kind).toBe("intro");
    expect(playUntilSkip(skips, 32)).toBeNull();
  });

  test("auto-skip off skips nothing; the user's skip key still works once", () => {
    const skips = createVlcSkipTracker({ timing: TIMING, autoSkipEnabled: false });
    expect(playUntilSkip(skips, 40)).toBeNull();
    expect(skips.manual()?.kind).toBe("intro");
    expect(skips.manual()).toBeNull();
  });

  test("turning auto-skip off during the count stops the skip", () => {
    const skips = createVlcSkipTracker({ timing: TIMING });
    expect(skips.observe(1_310).kind).toBe("soon");
    skips.setAutoSkipEnabled(false);
    expect(skips.autoSkipEnabled()).toBe(false);
    expect(playUntilSkip(skips, 1_311)).toBeNull();
    skips.setAutoSkipEnabled(true);
    expect(playUntilSkip(skips, 1_317)?.kind).toBe("credits");
  });

  test("timing that arrives late is used from then on", () => {
    const skips = createVlcSkipTracker({ timing: null });
    expect(playUntilSkip(skips, 40)).toBeNull();
    skips.setTiming(TIMING);
    expect(skips.timing()).toBe(TIMING);
    expect(playUntilSkip(skips, 46)?.kind).toBe("intro");
  });

  test("the intro toggle alone turns intro skipping off", () => {
    const skips = createVlcSkipTracker({ timing: TIMING, skipIntro: false });
    expect(playUntilSkip(skips, 40)).toBeNull();
  });
});

test("VLC seeks to the nearest whole second", () => {
  expect(vlcSeekTarget(120.4)).toBe(120);
  expect(vlcSeekTarget(120.5)).toBe(121);
  expect(vlcSeekTarget(-1)).toBe(0);
});
