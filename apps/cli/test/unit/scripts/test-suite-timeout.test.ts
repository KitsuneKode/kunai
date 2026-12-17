import { expect, test } from "bun:test";

import {
  DEFAULT_TEST_TIMEOUT_MS,
  resolveTestTimeoutMs,
  timeoutFlagFor,
} from "../../../scripts/test-suite-timeout";

test("resolveTestTimeoutMs defaults to the local dev budget", () => {
  expect(resolveTestTimeoutMs({})).toBe(DEFAULT_TEST_TIMEOUT_MS);
  expect(resolveTestTimeoutMs({ KUNAI_TEST_TIMEOUT_MS: "" })).toBe(DEFAULT_TEST_TIMEOUT_MS);
});

test("resolveTestTimeoutMs honors CI and pre-push override", () => {
  expect(resolveTestTimeoutMs({ KUNAI_TEST_TIMEOUT_MS: "60000" })).toBe(60_000);
  expect(timeoutFlagFor({ KUNAI_TEST_TIMEOUT_MS: "45000" })).toBe("--timeout=45000");
});
