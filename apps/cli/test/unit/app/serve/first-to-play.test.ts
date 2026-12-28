import { expect, jest, test } from "bun:test";

import { firstToPlay, type Look } from "@/app/serve/first-to-play";

const pace = { nextAfterMs: 1, patienceMs: 5, atOnce: 3 };
const slow = { found: "slow", best: false, poor: true };

function search(...looks: readonly (Look<string> | null)[]) {
  const dropped: string[] = [];
  const found = firstToPlay(
    looks,
    async (look) => look,
    (unused) => dropped.push(unused),
    new AbortController().signal,
    pace,
  );
  return { dropped, found };
}

test("a slow server gives way to one that keeps up", async () => {
  const { dropped, found } = search(slow, { found: "through Kunai", best: false }, null);
  expect(await found).toBe("through Kunai");
  expect(dropped).toEqual(["slow"]);
});

test("a slow server never takes the place of one that would do", async () => {
  const { dropped, found } = search({ found: "through Kunai", best: false }, slow);
  expect(await found).toBe("through Kunai");
  expect(dropped).toEqual(["slow"]);
});

test("a slow server still plays when there is nothing else", async () => {
  expect(await search(null, slow, null).found).toBe("slow");
});

test("places that hang do not hold up the ones behind them", async () => {
  const found = firstToPlay(
    ["hangs", "hangs too", "hangs as well", "answers"],
    (place) =>
      place === "answers"
        ? Promise.resolve({ found: place, best: true })
        : new Promise<null>(() => {}),
    () => {},
    new AbortController().signal,
    pace,
  );
  expect(await found).toBe("answers");
});

test("a full set of stalled lookups cannot starve the next source or keep late streams", async () => {
  const late = Promise.withResolvers<Look<string>>();
  const dropped: string[] = [];
  const signals: AbortSignal[] = [];
  const found = firstToPlay(
    ["first", "second", "third"],
    async (place, signal) => {
      signals.push(signal);
      return place === "third" ? { found: place, best: true } : late.promise;
    },
    (value) => dropped.push(value),
    AbortSignal.timeout(1000),
    { ...pace, atOnce: 1, attemptMs: 20 },
  );
  expect(await found).toBe("third");
  expect(signals[0]?.aborted).toBe(true);
  late.resolve({ found: "late", best: true });
  await Bun.sleep(0);
  expect(dropped).toEqual(["late", "late"]);
});

test("cancelling a lookup releases its spare and never starts a queued provider", async () => {
  const cancel = new AbortController();
  const asked: string[] = [];
  const dropped: string[] = [];
  const found = firstToPlay(
    ["spare", "hang", "never"],
    async (place) => {
      asked.push(place);
      if (place === "spare") return slow;
      queueMicrotask(() => cancel.abort(new Error("closed")));
      return new Promise<null>(() => {});
    },
    (value) => dropped.push(value),
    cancel.signal,
    { ...pace, attemptMs: 5 },
  );
  await expect(found).rejects.toThrow("closed");
  expect(asked).toEqual(["spare", "hang"]);
  expect(dropped).toEqual(["slow"]);
});

test("the final stalled source expires without waiting for the whole player deadline", async () => {
  jest.useFakeTimers();
  const outer = new AbortController();
  let ended = false;
  const late = Promise.withResolvers<Look<string>>();
  const dropped: string[] = [];
  const result = firstToPlay(
    ["last"],
    () => late.promise,
    (stream) => dropped.push(stream),
    outer.signal,
    {
      ...pace,
      attemptMs: 8000,
    },
  );
  const settled = result.finally(() => {
    ended = true;
  });
  try {
    jest.advanceTimersByTime(8000);
    await Promise.resolve();
    expect(ended).toBe(true);
    expect(await settled).toBeNull();
  } finally {
    late.resolve({ found: "late", best: true });
    jest.useRealTimers();
    await settled;
  }
  expect(dropped).toEqual(["late"]);
});
