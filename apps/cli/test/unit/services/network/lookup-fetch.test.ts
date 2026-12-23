import { describe, expect, test } from "bun:test";

import { createLookupFetch, type LookupFetch } from "@/services/network/lookup-fetch";

const POSTER = "https://image.example/a.jpg";

/** Never answers, as a blocked name does, until the request is dropped. */
const silent: LookupFetch = (_input, init) =>
  new Promise((_resolve, reject) => {
    init?.signal?.addEventListener("abort", () => reject(new Error("dropped")));
  });

function setup(routes: { system: LookupFetch; private: LookupFetch | null }) {
  const asked: string[] = [];
  const timers: (() => void)[] = [];
  let clock = 0;
  const named =
    (name: string, route: () => LookupFetch): LookupFetch =>
    (input, init) => {
      asked.push(name);
      return route()(input, init);
    };
  const lookup = createLookupFetch({
    system: named("system", () => routes.system),
    privateRoute: () => (routes.private ? named("private", () => routes.private ?? silent) : null),
    now: () => clock,
    setTimer: (run) => {
      timers.push(run);
      return () => timers.splice(timers.indexOf(run), 1);
    },
  });
  return {
    asked,
    routes,
    timers,
    wait: (ms: number) => (clock += ms),
    text: async () => (await lookup(POSTER)).text(),
    lookup,
  };
}

const says =
  (text: string): LookupFetch =>
  async () =>
    new Response(text);
const fails =
  (text: string): LookupFetch =>
  async () => {
    throw new Error(text);
  };

describe("lookups on a network that blocks names", () => {
  test("the normal route is the only one while it works", async () => {
    const at = setup({ system: says("system"), private: says("private") });
    expect(await at.text()).toBe("system");
    expect(at.asked).toEqual(["system"]);
    expect(at.timers).toEqual([]);
  });

  test("a failed normal route is replaced at once, and stays second for a while", async () => {
    const at = setup({ system: fails("no route"), private: says("private") });
    expect(await at.text()).toBe("private");
    expect(await at.text()).toBe("private");
    expect(at.asked).toEqual(["system", "private", "private"]);

    at.wait(11 * 60_000);
    at.routes.system = says("system");
    expect(await at.text()).toBe("system");
  });

  test("a host that says nothing gets the second route after a moment", async () => {
    const at = setup({ system: silent, private: says("private") });
    const answer = at.text();
    expect(at.asked).toEqual(["system"]);
    at.timers[0]?.();
    expect(await answer).toBe("private");
  });

  test("a host that answered before is slow, so it is not asked twice", async () => {
    const at = setup({ system: says("system"), private: says("private") });
    await at.text();
    at.routes.system = silent;
    const quit = new AbortController();
    const slow = at.lookup(POSTER, { signal: quit.signal }).catch(String);
    expect(at.timers).toEqual([]);
    quit.abort();
    expect(await slow).toContain("dropped");
    expect(at.asked).toEqual(["system", "system"]);
  });

  test("the private route failing brings the normal one back", async () => {
    const at = setup({ system: fails("no route"), private: says("private") });
    await at.text();
    at.routes.system = says("system");
    at.routes.private = fails("blocked");
    expect(await at.text()).toBe("system");
    expect(await at.text()).toBe("system");
    expect(at.asked).toEqual(["system", "private", "private", "system", "system"]);
  });

  test("reports the normal route's error when both fail", async () => {
    const at = setup({ system: fails("no route"), private: fails("no private address") });
    expect(await at.text().catch(String)).toContain("no route");
  });

  test("private DNS turned off means one plain request", async () => {
    const at = setup({ system: fails("no route"), private: null });
    expect(await at.text().catch(String)).toContain("no route");
    expect(at.asked).toEqual(["system"]);
  });
});
