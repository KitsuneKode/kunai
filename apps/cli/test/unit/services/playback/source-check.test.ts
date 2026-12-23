import { describe, expect, test } from "bun:test";

import { checkSources, type SourceCheck } from "@/services/playback/source-check";
import type { ProviderEngine } from "@kunai/core";
import type { ProviderHealthDelta } from "@kunai/types";

type Resolve = ProviderEngine["resolve"];
type Result = Awaited<ReturnType<Resolve>>;

// SAFETY: the check reads `streams.length` and nothing else.
const EMPTY = { streams: [] as Result["streams"] } as Result;
// SAFETY: as above, so one stream needs no fields.
const PLAYS = { ...EMPTY, streams: [{} as Result["streams"][number]] };

function harness(resolve: Resolve) {
  const seen: [string, SourceCheck][] = [];
  const recorded: ProviderHealthDelta[] = [];
  let clock = 0;
  const run = (ids: readonly string[], signal = new AbortController().signal) =>
    checkSources(
      {
        engine: { resolve },
        record: (delta) => recorded.push(delta),
        now: () => (clock += 250),
        deadline: () => new AbortController().signal,
      },
      ids.map((id) => ({ id, lane: "series" as const })),
      signal,
      (id, check) => seen.push([id, check]),
    );
  return { run, seen, recorded };
}

describe("trying sources", () => {
  test("an answer with a stream works; an empty one or an error does not", async () => {
    const { run, seen, recorded } = harness(async (_title, id) => {
      if (id === "throws") throw new Error("HTTP 502");
      return id === "plays" ? PLAYS : EMPTY;
    });
    await run(["plays", "empty", "throws"]);

    const final = new Map(seen);
    expect(final.get("plays")?.state).toBe("works");
    expect(final.get("empty")).toEqual({ state: "failed" });
    expect(final.get("throws")).toEqual({ state: "failed" });
    expect(seen.slice(0, 3).every(([, check]) => check.state === "checking")).toBe(true);

    const outcomes = new Map(recorded.map((delta) => [delta.providerId, delta]));
    expect(outcomes.get("plays")?.outcome).toBe("success");
    expect(outcomes.get("plays")?.resolveMs).toBeGreaterThan(0);
    expect(outcomes.get("throws")?.outcome).toBe("failure");
    expect(outcomes.get("throws")?.resolveMs).toBeUndefined();
  });

  test("no more than four are asked at once", async () => {
    let open = 0;
    let most = 0;
    const { run, seen } = harness(async () => {
      open += 1;
      most = Math.max(most, open);
      await Promise.resolve();
      open -= 1;
      return PLAYS;
    });
    await run(Array.from({ length: 9 }, (_, n) => `source-${n}`));
    expect(most).toBe(4);
    expect(seen.filter(([, check]) => check.state === "works")).toHaveLength(9);
  });

  test("leaving the page stops it and holds nothing against a source", async () => {
    const leaving = new AbortController();
    const asked: string[] = [];
    const { run, seen, recorded } = harness(async (_title, id, signal) => {
      asked.push(id);
      leaving.abort();
      expect(signal?.aborted).toBe(true);
      throw new Error("aborted");
    });
    await run(["one", "two", "three", "four", "five", "six"], leaving.signal);
    expect(asked).toEqual(["one"]);
    expect(recorded).toEqual([]);
    expect(seen.every(([, check]) => check.state === "checking")).toBe(true);
  });
});
