import { expect, test } from "bun:test";

import { fileBlocks, type RangeFetch } from "../src/page/file-blocks";

test("seeking cancels only the old read and limits the speculative requests", async () => {
  const video = new AbortController();
  const signals: AbortSignal[] = [];
  const get: RangeFetch = async (_, __, signal) => {
    signals.push(signal);
    return new Promise<Response>((_resolve, reject) =>
      signal.addEventListener("abort", () => reject(signal.reason)),
    );
  };
  const old = fileBlocks(get, 0, 10_000_000, video.signal).getReader();
  const waiting = old.read();
  await Promise.resolve();
  expect(signals.length).toBe(6);
  const current = fileBlocks(get, 0, 4, video.signal).getReader();
  const next = current.read();
  await old.cancel();
  expect((await waiting).done).toBe(true);
  expect(signals.slice(0, 6).every((signal) => signal.aborted)).toBe(true);
  expect(signals[6]?.aborted).toBe(false);
  video.abort(new Error("Stopped"));
  await expect(next).rejects.toThrow("Stopped");
  expect(signals[6]?.aborted).toBe(true);
});

test("a short block aborts outstanding reads before delivering partial video", async () => {
  const video = new AbortController();
  const signals: AbortSignal[] = [];
  const reader = fileBlocks(
    async (_, __, signal) => {
      signals.push(signal);
      return new Response(new Uint8Array([1]));
    },
    0,
    600_000,
    video.signal,
  ).getReader();
  await expect(reader.read()).rejects.toThrow("Incomplete video range");
  expect(signals.length).toBe(2);
  expect(signals.every((signal) => signal.aborted)).toBe(true);
});

test("range boundaries and playback order survive out-of-order replies", async () => {
  const video = new AbortController();
  const first = Promise.withResolvers<Response>();
  const reader = fileBlocks(
    async (from, to) => {
      if (from === 3) return first.promise;
      expect([from, to]).toEqual([512003, 512004]);
      return new Response(new Uint8Array([9]));
    },
    3,
    512004,
    video.signal,
  ).getReader();
  const read = reader.read();
  first.resolve(new Response(new Uint8Array(512000)));
  expect((await read).value?.byteLength).toBe(512000);
  expect((await reader.read()).value?.[0]).toBe(9);
  expect((await reader.read()).done).toBe(true);
});
