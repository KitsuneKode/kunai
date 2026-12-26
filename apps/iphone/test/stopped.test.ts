import { afterEach, beforeEach, expect, jest, test } from "bun:test";

import { ask, scriptSide, scriptStopped } from "../src/page/bridge";
import { phoneScript } from "./phone-script";

const site = { url: "https://site.test/a", method: "GET", headers: {}, follow: true } as const;
const second = () => jest.advanceTimersByTime(1_000);

beforeEach(() => void jest.useFakeTimers());
afterEach(() => {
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
