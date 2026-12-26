import { expect, test } from "bun:test";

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
