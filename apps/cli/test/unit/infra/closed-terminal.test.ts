import { expect, test } from "bun:test";

import { isClosedTerminal } from "@/infra/closed-terminal";

test("a write to a closed window is told apart from a crash", () => {
  expect(isClosedTerminal(Object.assign(new Error("i/o error, write"), { code: "EIO" }))).toBe(
    true,
  );
  // A player that went away breaks a pipe, and that is worth a report.
  expect(isClosedTerminal(Object.assign(new Error("broken pipe"), { code: "EPIPE" }))).toBe(false);
  expect(isClosedTerminal(new TypeError("x is not a function"))).toBe(false);
  expect(isClosedTerminal("EIO")).toBe(false);
});
