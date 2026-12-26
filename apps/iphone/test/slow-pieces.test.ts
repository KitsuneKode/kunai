import { afterAll, expect, test } from "bun:test";

const before = Object.getOwnPropertyDescriptor(globalThis, "location");
Object.defineProperty(globalThis, "location", {
  configurable: true,
  value: new URL("https://kunai.invalid/"),
});
afterAll(() => {
  if (before) Object.defineProperty(globalThis, "location", before);
  else Reflect.deleteProperty(globalThis, "location");
});

test("a slow piece of video is waited for, not thrown away and asked for again", async () => {
  const page: string = "../../cli/src/app/serve/web/stream.js";
  const { patient } = await import(page);
  const usual = { default: { maxTimeToFirstByteMs: 10_000, maxLoadTimeMs: 20_000, errorRetry: 1 } };
  const long = { default: { ...usual.default, maxLoadTimeMs: 120_000 } };
  const waits = patient({
    fragLoadPolicy: long,
    playlistLoadPolicy: usual,
    manifestLoadPolicy: usual,
  });
  // The script answers with everything at once, so the first byte may take as long as the rest.
  expect(waits.fragLoadPolicy.default).toEqual({
    maxTimeToFirstByteMs: 60_000,
    maxLoadTimeMs: 120_000,
    errorRetry: 1,
  });
  expect(waits.manifestLoadPolicy.default.maxLoadTimeMs).toBe(60_000);
});
