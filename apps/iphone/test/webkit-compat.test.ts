import { expect, test } from "bun:test";

import { anySignal, installWebKit171Polyfills, withResolvers } from "../src/page/webkit-compat";

test("fills in only what the phone's browser lacks", () => {
  const old = { AbortSignal: {}, Promise: {} };
  installWebKit171Polyfills(old);
  expect(old).toEqual({ AbortSignal: { any: anySignal }, Promise: { withResolvers } });
  const own = () => new AbortController().signal;
  const newer = { AbortSignal: { any: own }, Promise: {} };
  installWebKit171Polyfills(newer);
  expect(newer.AbortSignal.any).toBe(own);
});

test("the joined signal stops with the first one and keeps its reason", () => {
  const a = new AbortController();
  const b = new AbortController();
  const both = anySignal([a.signal, b.signal]);
  expect(both.aborted).toBe(false);
  b.abort("timeout");
  a.abort("later");
  expect(both.reason).toBe("timeout");
  expect(anySignal([b.signal]).aborted).toBe(true);
});

test("a promise can be answered from outside", async () => {
  const later = withResolvers<string>();
  later.resolve("ok");
  expect(await later.promise).toBe("ok");
});
