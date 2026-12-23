import { describe, expect, test } from "bun:test";

import { type Grade, type Raster } from "@/app-shell/opening/light";
import { createShow } from "@/app-shell/opening/show";
import { OPENING } from "@kunai/design/opening";

const GRADE: Grade = {
  ground: [12, 12, 11],
  shadow: [12, 12, 11],
  accent: [255, 143, 177],
  text: [240, 235, 225],
  strength: 0.6,
};
const SIZE = { width: 48, height: 27 };
const PAINTING: Raster = {
  width: 96,
  height: 54,
  rgb: Uint8Array.from({ length: 96 * 54 * 3 }, (_, at) => (at * 7) % 256),
};

/** A clock that only moves when it is told to, and a screen that counts. */
function stage(options: { still?: boolean; broken?: boolean } = {}) {
  let now = 0;
  const waiting = new Set<{ at: number; run: () => void }>();
  const shown: number[] = [];
  let settled = 0;
  let closed = 0;
  const show = createShow({
    screen: {
      moving: SIZE,
      still: SIZE,
      show: async (_frame, done) => {
        shown.push(now);
        if (done) settled += 1;
      },
      makeRoom: () => {},
      again: () => {},
      close: () => void (closed += 1),
    },
    words: "left",
    load: async () => (options.broken ? null : PAINTING),
    now: () => now,
    after: (ms, run) => {
      const entry = { at: now + ms, run };
      waiting.add(entry);
      return () => void waiting.delete(entry);
    },
    random: () => 0.5,
    still: options.still ?? false,
  });
  const turnOver = async () => {
    for (let turn = 0; turn < 12; turn += 1) await Promise.resolve();
  };
  return {
    show,
    shown,
    waiting,
    settled: () => settled,
    closed: () => closed,
    async run(ms: number) {
      const end = now + ms;
      await turnOver();
      for (;;) {
        const next = [...waiting].toSorted((a, b) => a.at - b.at)[0];
        if (!next || next.at > end) break;
        waiting.delete(next);
        now = Math.max(now, next.at);
        next.run();
        await turnOver();
      }
      now = end;
    },
  };
}

describe("the opening as a show", () => {
  test("the words come up on time, and the film ends once", async () => {
    const it = stage();
    let words = 0;
    const film = it.show.film(GRADE, () => void (words += 1));
    await it.run(OPENING.words * 1000 - 100);
    expect(words).toBe(0);
    await it.run(200);
    expect(words).toBe(1);
    await it.run(1500);
    await film;
    expect(words).toBe(1);
    expect(it.settled()).toBe(1);
  });

  test("a key jumps to the end of the film", async () => {
    const it = stage();
    let words = 0;
    void it.show.film(GRADE, () => void (words += 1));
    await it.run(700);
    it.show.skip();
    await it.run(50);
    expect(words).toBe(1);
    expect(it.settled()).toBe(1);
  });

  test("a key pressed while the picture loads counts too", async () => {
    const it = stage();
    let words = 0;
    it.show.skip();
    void it.show.film(GRADE, () => void (words += 1));
    await it.run(50);
    expect(words).toBe(1);
    expect(it.settled()).toBe(1);
  });

  test("a second choice takes over from the first in the middle", async () => {
    const it = stage();
    void it.show.turnTo("bus", GRADE);
    await it.run(200);
    void it.show.turnTo("moth", GRADE);
    await it.run(1_000);
    expect(it.settled()).toBe(1);
    expect(it.waiting.size).toBe(0);
  });

  test("nothing moves for someone who asked for that", async () => {
    const it = stage({ still: true });
    let words = 0;
    void it.show.film(GRADE, () => void (words += 1));
    await it.run(0);
    expect(words).toBe(1);
    const drawn = it.shown.length;
    expect(drawn).toBeLessThanOrEqual(2);
    // Not even a blink.
    await it.run(60_000);
    expect(it.shown.length).toBe(drawn);
  });

  test("the words still come up when the painting cannot be read", async () => {
    const it = stage({ broken: true });
    let words = 0;
    void it.show.film(GRADE, () => void (words += 1));
    await it.run(10);
    expect(words).toBe(1);
  });

  test("leaves nothing running", async () => {
    const it = stage();
    void it.show.film(GRADE, () => {});
    await it.run(12_000);
    expect(it.waiting.size).toBe(1);
    it.show.stop();
    await it.run(0);
    const drawn = it.shown.length;
    await it.run(30_000);
    expect(it.waiting.size).toBe(0);
    expect(it.shown.length).toBe(drawn);
    expect(it.closed()).toBe(1);
  });
});
