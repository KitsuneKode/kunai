import { describe, expect, test } from "bun:test";

import { firstAnswer } from "../src/first-answer";

/** Hangs until told to stop, the way a dead connection does. */
function hang(stopped: string[], name: string) {
  return (signal: AbortSignal) =>
    new Promise<string>((_, reject) => {
      signal.addEventListener("abort", () => {
        stopped.push(name);
        reject(new Error(`${name} stopped`));
      });
    });
}

const answer = (text: string) => async () => text;
const fail = (text: string) => async () => {
  throw new Error(text);
};

describe("firstAnswer", () => {
  test("a quiet connection gets company, and is dropped once the other answers", async () => {
    const stopped: string[] = [];
    expect(await firstAnswer([hang(stopped, "first"), answer("second")], { quietMs: 0 })).toBe(
      "second",
    );
    expect(stopped).toEqual(["first"]);
  });

  test("an answer in time means nothing else is tried", async () => {
    let tried = 0;
    const second = async () => {
      tried += 1;
      return "second";
    };
    expect(await firstAnswer([answer("first"), second], { quietMs: 60_000 })).toBe("first");
    expect(tried).toBe(0);
  });

  test("a failure moves on at once; when all fail, the last reason is given", async () => {
    expect(await firstAnswer([fail("refused"), answer("second")], { quietMs: 60_000 })).toBe(
      "second",
    );
    expect(firstAnswer([fail("one"), fail("two")], { quietMs: 60_000 })).rejects.toThrow("two");
  });

  test("a caller who gives up stops everything", async () => {
    const stopped: string[] = [];
    const caller = new AbortController();
    const waiting = firstAnswer([hang(stopped, "first"), answer("second")], {
      quietMs: 60_000,
      signal: caller.signal,
    });
    caller.abort();
    expect(waiting).rejects.toThrow("first stopped");
    expect(stopped).toEqual(["first"]);
  });

  test("a second answer is let go of", async () => {
    const late = Promise.withResolvers<string>();
    const discarded: string[] = [];
    const first = await firstAnswer([() => late.promise, answer("second")], {
      quietMs: 0,
      discard: (text) => discarded.push(text),
    });
    late.resolve("late");
    await late.promise;
    await Promise.resolve();
    expect([first, discarded]).toEqual(["second", ["late"]]);
  });
});
