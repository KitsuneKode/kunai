import { expect, test } from "bun:test";

import {
  isCancellationAbort,
  ProviderAttemptTimeoutError,
  ProviderResolveAbortError,
  ProviderResolveFailureError,
  recognizeAcrossCopies,
  sharedAcrossCopies,
} from "../src/index";

const failure = {
  providerId: "vidlink",
  code: "not-found",
  message: "gone",
  retryable: false,
  at: "2026-01-01T00:00:00.000Z",
} as const;

/** The same classes as another bundle would define them. */
class OtherFailure extends Error {
  readonly failure = failure;
}
recognizeAcrossCopies(OtherFailure, "resolve-failure");
class OtherAbort extends OtherFailure {}
recognizeAcrossCopies(OtherAbort, "resolve-abort");
class OtherTimeout extends Error {}
recognizeAcrossCopies(OtherTimeout, "attempt-timeout");

test("an error made by another copy of core is recognised, with its parent class", () => {
  expect(new OtherFailure()).toBeInstanceOf(ProviderResolveFailureError);
  expect(new OtherFailure()).not.toBeInstanceOf(ProviderResolveAbortError);
  expect(new OtherAbort()).toBeInstanceOf(ProviderResolveAbortError);
  expect(new OtherAbort()).toBeInstanceOf(ProviderResolveFailureError);
  expect(new ProviderResolveFailureError(failure)).toBeInstanceOf(OtherFailure);
});

test("unrelated values and unregistered subclasses keep normal instanceof rules", () => {
  class Special extends ProviderResolveFailureError {}
  expect(new Error("x")).not.toBeInstanceOf(ProviderResolveFailureError);
  expect({ name: "ProviderResolveFailureError" }).not.toBeInstanceOf(ProviderResolveFailureError);
  expect(null as unknown).not.toBeInstanceOf(ProviderResolveFailureError);
  expect(new ProviderResolveFailureError(failure)).not.toBeInstanceOf(Special);
  expect(new Special(failure)).toBeInstanceOf(Special);
});

test("a timeout raised by the app still counts against the endpoint inside a pack", () => {
  const abortedWith = (reason: unknown) => {
    const controller = new AbortController();
    controller.abort(reason);
    return controller.signal;
  };
  expect(isCancellationAbort(abortedWith(new OtherTimeout()))).toBe(false);
  expect(isCancellationAbort(abortedWith(new ProviderAttemptTimeoutError()))).toBe(false);
  expect(isCancellationAbort(abortedWith(new OtherAbort()))).toBe(true);
});

test("copies that ask for the same key share one object", () => {
  const first = sharedAcrossCopies("test-only", () => ({ value: 1 }));
  first.value = 2;
  expect(sharedAcrossCopies("test-only", () => ({ value: 9 }))).toBe(first);
  expect(first.value).toBe(2);
});
