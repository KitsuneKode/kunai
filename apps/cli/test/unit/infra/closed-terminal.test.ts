import { expect, test } from "bun:test";

import { isClosedTerminal } from "@/infra/closed-terminal";

test("a write to a closed window is told apart from a crash", () => {
  const ioError = Object.assign(new Error("i/o error"), { code: "EIO" });
  const gone = () => true;
  expect(isClosedTerminal(ioError, gone)).toBe(true);
  // A failing disk says the same while the window is still there.
  expect(isClosedTerminal(ioError, () => false)).toBe(false);
  // A player that went away breaks a pipe, and that is worth a report.
  expect(isClosedTerminal(Object.assign(new Error("broken pipe"), { code: "EPIPE" }), gone)).toBe(
    false,
  );
  expect(isClosedTerminal(new TypeError("x is not a function"), gone)).toBe(false);
  expect(isClosedTerminal("EIO", gone)).toBe(false);
});
