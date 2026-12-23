import { afterEach, beforeEach, expect, spyOn, test } from "bun:test";

import { DownloadRetryWake } from "@/services/download/download-retry-wake";

const NOW = Date.parse("2026-01-01T00:00:00.000Z");
const at = (ms: number) => new Date(NOW + ms).toISOString();

let waits: { readonly ms: number; readonly end: () => void; cleared: boolean }[] = [];
let spies: { mockRestore(): void }[] = [];

beforeEach(() => {
  waits = [];
  const later = spyOn(globalThis, "setTimeout");
  // SAFETY: the wake only ever calls unref on what it gets back.
  later.mockImplementation(((end: () => void, ms: number) => {
    const wait = { ms, end, cleared: false, unref() {} };
    waits.push(wait);
    return wait;
  }) as never);
  const clear = spyOn(globalThis, "clearTimeout");
  // SAFETY: only handles made above reach it.
  clear.mockImplementation(((wait: { cleared: boolean }) => {
    wait.cleared = true;
  }) as never);
  const now = spyOn(Date, "now").mockReturnValue(NOW);
  spies = [later, clear, now];
});

afterEach(() => {
  for (const spy of spies) spy.mockRestore();
});

test("the queue is woken when the earliest postponed download is due", () => {
  let woken = 0;
  const wake = new DownloadRetryWake(() => (woken += 1));
  wake.schedule(at(5 * 60_000));
  expect(waits[0]?.ms).toBe(5 * 60_000);
  waits[0]?.end();
  expect(woken).toBe(1);
});

test("a wait is never a busy loop, and never longer than an hour", () => {
  const wake = new DownloadRetryWake(() => {});
  // Due already and the pass could not take it.
  wake.schedule(at(-10_000));
  wake.schedule(at(5));
  wake.schedule(at(48 * 60 * 60_000));
  expect(waits.map((wait) => wait.ms)).toEqual([60_000, 1_000, 60 * 60_000]);
});

test("nothing waiting, or shutting down, leaves no timer behind", () => {
  const wake = new DownloadRetryWake(() => {});
  wake.schedule(null);
  wake.schedule("not-a-date");
  expect(waits).toEqual([]);
  wake.schedule(at(5_000));
  wake.clear();
  expect(waits[0]?.cleared).toBe(true);
});
