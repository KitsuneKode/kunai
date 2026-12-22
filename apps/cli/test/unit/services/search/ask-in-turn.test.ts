import { expect, test } from "bun:test";

import { askInTurn } from "@/services/search/ask-in-turn";

const now = async () => {};
const never = () => new Promise<void>(() => {});
/** Stays quiet until it is cancelled, like a source whose server hangs. */
const hang = (signal: AbortSignal) =>
  new Promise<readonly string[]>((_, reject) =>
    signal.addEventListener("abort", () => reject(signal.reason), { once: true }),
  );

test("a quick first source is the only one asked", async () => {
  const asked: string[] = [];
  const answer = await askInTurn(
    ["a", "b"],
    async (id) => {
      asked.push(id);
      return [`${id}-1`];
    },
    { delay: never },
  );

  expect(answer.won).toEqual({ candidate: "a", results: ["a-1"] });
  expect(asked).toEqual(["a"]);
});

test("a source that hangs does not hold up the next, and is cancelled", async () => {
  let cancelled = false;
  const answer = await askInTurn(
    ["slow", "ready"],
    async (id, signal) => {
      if (id === "ready") return ["found"];
      signal.addEventListener("abort", () => (cancelled = true), { once: true });
      return hang(signal);
    },
    { delay: now },
  );

  expect(answer.won?.candidate).toBe("ready");
  expect(cancelled).toBe(true);
});

test("a failure moves on at once and is reported", async () => {
  const answer = await askInTurn(
    ["down", "ready"],
    async (id) => {
      if (id === "down") throw new Error("503");
      return ["found"];
    },
    { delay: never },
  );

  expect(answer.won?.candidate).toBe("ready");
  expect(answer.failures.map(({ candidate }) => candidate)).toEqual(["down"]);
});

test("a backup that finds nothing does not answer for a preferred source still looking", async () => {
  const preferred = Promise.withResolvers<readonly string[]>();
  const answer = await askInTurn(
    ["preferred", "backup"],
    async (id) => {
      if (id === "preferred") return preferred.promise;
      preferred.resolve(["found late"]);
      return [];
    },
    { delay: now },
  );

  expect(answer.won).toEqual({ candidate: "preferred", results: ["found late"] });
});

test("an empty answer from the preferred source is final", async () => {
  const answer = await askInTurn(["a", "b"], async (id) => (id === "a" ? [] : ["other"]), {
    delay: never,
  });

  expect(answer.won).toEqual({ candidate: "a", results: [] });
});

test("nobody answering is reported as failures, and cancelling rejects", async () => {
  const down = async () => {
    throw new Error("down");
  };
  expect((await askInTurn(["a", "b"], down, { delay: never })).failures).toHaveLength(2);

  const leaving = new AbortController();
  const search = askInTurn(["a"], (_, signal) => hang(signal), {
    signal: leaving.signal,
    delay: never,
  });
  leaving.abort();
  expect(search).rejects.toThrow();
});
