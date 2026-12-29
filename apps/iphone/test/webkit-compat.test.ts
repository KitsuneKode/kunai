import { expect, test } from "bun:test";

import { installWebKit171Polyfills } from "../src/page/webkit-compat";

test("installWebKit171Polyfills provides AbortSignal.any and Promise.withResolvers when missing", async () => {
  const fakeAbortSignal = Object.assign(function AbortSignal() {}, {
    any: undefined,
  }) as unknown as typeof AbortSignal;
  const FakePromise = class extends Promise<unknown> {} as unknown as typeof Promise & {
    withResolvers?: typeof Promise.withResolvers;
  };
  FakePromise.withResolvers = undefined;

  installWebKit171Polyfills({ AbortSignal: fakeAbortSignal, Promise: FakePromise });

  expect(typeof fakeAbortSignal.any).toBe("function");
  expect(typeof FakePromise.withResolvers).toBe("function");

  const a = new AbortController();
  const b = new AbortController();
  const combined = fakeAbortSignal.any([a.signal, b.signal]);
  expect(combined.aborted).toBe(false);
  b.abort("timeout");
  expect(combined.aborted).toBe(true);
  expect(combined.reason).toBe("timeout");

  const already = fakeAbortSignal.any([b.signal, a.signal]);
  expect(already.aborted).toBe(true);
  expect(already.reason).toBe("timeout");

  const deferred = FakePromise.withResolvers<string>();
  deferred.resolve("ok");
  expect(await deferred.promise).toBe("ok");
});
