import { afterEach, describe, expect, test } from "bun:test";

import { setTerminalCellPixels, whenCellAnswered } from "@/image/cell-size";

afterEach(() => setTerminalCellPixels(null));

/** A clock that only moves when it is told to. */
function start() {
  let settled = 0;
  let late = () => {};
  const stop = whenCellAnswered(
    () => {
      settled += 1;
    },
    (run) => {
      late = run;
      return () => {
        late = () => {};
      };
    },
  );
  return { stop, late: () => late(), settled: () => settled };
}

describe("waiting for the terminal to say how big its cells are", () => {
  test("goes on as soon as it answers, and only once", () => {
    const waiting = start();
    expect(waiting.settled()).toBe(0);
    setTerminalCellPixels({ width: 10, height: 20 });
    expect(waiting.settled()).toBe(1);
    waiting.late();
    setTerminalCellPixels({ width: 12, height: 24 });
    expect(waiting.settled()).toBe(1);
  });

  test("goes on without an answer when the time is up", () => {
    const waiting = start();
    waiting.late();
    expect(waiting.settled()).toBe(1);
  });

  test("does not wait for what is already known, and stops when told", () => {
    const stopped = start();
    stopped.stop();
    setTerminalCellPixels({ width: 10, height: 20 });
    expect(stopped.settled()).toBe(0);
    expect(start().settled()).toBe(1);
  });
});
