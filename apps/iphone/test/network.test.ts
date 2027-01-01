import { expect, test } from "bun:test";

import { fetchOutside } from "../src/page/network";
import { phoneScript } from "./phone-script";

const get = (url: string, headers: Record<string, string> = {}) =>
  fetchOutside(new Request(url), new Headers(headers), false);

test("headers a page may not set reach the site", async () => {
  const { asked } = phoneScript();
  await get("https://site.test/a", { referer: "https://player.test/", cookie: "a=1" });
  expect(asked[0]?.fetch?.headers).toEqual({ referer: "https://player.test/", cookie: "a=1" });
});

test("an address that was looked up goes back to its name", async () => {
  const { asked } = phoneScript();
  await get("https://1.1.1.1/list.m3u8?x=1", { host: "cdn.test" });
  expect(asked[0]?.fetch).toMatchObject({ url: "https://cdn.test/list.m3u8?x=1", headers: {} });
});

test("the answer is whole: body, status, cookies, and its real length", async () => {
  phoneScript(() => ({
    status: 206,
    body: "köln",
    headers: { "Set-Cookie": "a=1", "Content-Encoding": "gzip", "Content-Length": "999" },
  }));
  const answer = await get("https://site.test/a");
  expect(answer.status).toBe(206);
  expect(answer.headers.get("set-cookie")).toBe("a=1");
  expect(answer.headers.get("content-encoding")).toBeNull();
  expect(answer.headers.get("content-length")).toBe("5");
  expect(await answer.text()).toBe("köln");
});

test("giving up does not wait for the site", async () => {
  phoneScript(() => ({ never: true }));
  const stop = new AbortController();
  const waiting = fetchOutside(
    new Request("https://site.test/a", { signal: stop.signal }),
    new Headers(),
    false,
  );
  stop.abort();
  await expect(waiting).rejects.toThrow();
});

test("cancelling drops queued fetches and ignores late bodies after handoff", async () => {
  const { scriptSide } = await import("../src/page/bridge");
  let first = 0;
  scriptSide.next((q) => {
    first = JSON.parse(q).id;
  });
  const control = new AbortController();
  const pending = Array.from({ length: 10 }, () =>
    fetchOutside(
      new Request("https://site.test/a", { signal: control.signal }),
      new Headers(),
      false,
    ),
  );
  const settled = Promise.allSettled(pending);
  control.abort();
  const { asked } = phoneScript();
  expect((await settled).every((r) => r.status === "rejected")).toBe(true);
  expect(asked).toHaveLength(0);
  expect(() => scriptSide.reply(first, 200, "invalid!", {}, "")).not.toThrow();
});
