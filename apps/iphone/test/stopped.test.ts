import { afterEach, beforeEach, expect, jest, test } from "bun:test";

import { ask, scriptSide, scriptStopped } from "../src/page/bridge";
import { files, HOME, put, written } from "../src/page/disk";
import { phoneScript } from "./phone-script";

const site = { url: "https://site.test/a", method: "GET", headers: {}, follow: true } as const;
const second = () => jest.advanceTimersByTime(1_000);

beforeEach(() => void jest.useFakeTimers());
afterEach(async () => {
  // Nothing may wait on into the next test.
  scriptThatStops();
  const last = Promise.allSettled([ask({ fetch: site })]);
  for (let at = 0; at < 8; at += 1) second();
  await last;
  phoneScript();
  jest.useRealTimers();
});

/** Takes the next question and is never heard of again. */
const scriptThatStops = () => scriptSide.next(() => {});

test("a script that iOS stopped ends every question instead of leaving them waiting", async () => {
  scriptThatStops();
  const taken = ask({ fetch: site });
  const queued = ask({ read: "settings.json" });
  const outcome = Promise.allSettled([taken, queued]);
  for (let at = 0; at < 8; at += 1) second();
  expect((await outcome).map(({ status }) => status)).toEqual(["rejected", "rejected"]);
  expect(scriptStopped().aborted).toBe(true);
  await expect(ask({ fetch: site })).rejects.toThrow("stopped");
});

test("a slow site is not a stopped script", () => {
  phoneScript(() => ({ never: true }));
  ask({ fetch: site }).catch(() => {});
  for (let at = 0; at < 30; at += 1) second();
  expect(scriptStopped().aborted).toBe(false);
});

test("a script that comes back is asked again", async () => {
  scriptThatStops();
  const lost = Promise.allSettled([ask({ fetch: site })]);
  for (let at = 0; at < 8; at += 1) second();
  await lost;
  phoneScript(() => ({ status: 204 }));
  expect(scriptStopped().aborted).toBe(false);
  expect((await ask({ fetch: site })).status).toBe(204);
});

test("a script that stops while a site is still answering is noticed too", async () => {
  let listening = true;
  const listen = () => scriptSide.next(() => void (listening && listen()));
  listen();
  const answer = Promise.allSettled([ask({ fetch: site })]);
  for (let at = 0; at < 30; at += 1) second();
  expect(scriptStopped().aborted).toBe(false);
  listening = false;
  for (let at = 0; at < 14; at += 1) second();
  expect(scriptStopped().aborted).toBe(true);
  expect((await answer)[0]?.status).toBe("rejected");
});

test("what could not be saved is saved when the script is back", async () => {
  const path = `${HOME}/.local/share/kunai/kunai-data.sqlite`;
  scriptThatStops();
  put(path, new Uint8Array([1]));
  put(path, new Uint8Array([1, 2]));
  await Promise.resolve();
  for (let at = 0; at < 8; at += 1) second();
  await written();
  // One more change while nobody is there to keep it.
  put(path, new Uint8Array([1, 2, 3]));
  await written();
  const { kept } = phoneScript();
  await written();
  expect(kept.get("library.sqlite")).toBe(btoa("\u0001\u0002\u0003"));
  files.delete(path);
});

test("a burst saves only the latest snapshot per file, including changes during a write", async () => {
  const library = HOME + "/.local/share/kunai/kunai-data.sqlite";
  const settings = HOME + "/.config/kunai/config.json";
  let first = 0;
  scriptSide.next((q) => {
    first = JSON.parse(q).id;
  });
  put(library, Uint8Array.of(0));
  await Promise.resolve();
  expect(first).toBeGreaterThan(0);
  for (let n = 1; n <= 100; n++) {
    put(library, Uint8Array.of(n));
    put(settings, Uint8Array.of(n));
  }
  const { kept, asked } = phoneScript();
  scriptSide.reply(first, 200, "", {}, "");
  await written();
  expect(asked.filter((q) => q.write)).toHaveLength(2);
  expect(kept.get("library.sqlite")).toBe(btoa("d"));
  expect(kept.get("settings.json")).toBe(btoa("d"));
  files.delete(library);
  files.delete(settings);
});

test("a cache that grows beyond the cap cannot slip through an earlier queued save", async () => {
  const cache = HOME + "/.cache/kunai/kunai-cache.sqlite";
  const { asked } = phoneScript();
  put(cache, Uint8Array.of(1));
  put(cache, new Uint8Array(6_000_001));
  await written();
  files.delete(cache);
  expect(asked.filter((q) => q.write).length).toBe(0);
});
