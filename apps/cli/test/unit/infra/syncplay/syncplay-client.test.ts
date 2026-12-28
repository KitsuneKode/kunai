import { describe, expect, test } from "bun:test";

import { joinSyncplayRoom, type SyncplayStop } from "@/infra/syncplay/syncplay-client";
import type { SyncplayNews } from "@/infra/syncplay/syncplay-protocol";
import type { OpenLineSocket } from "@/infra/syncplay/syncplay-socket";

import { createFakeClock, createFakeSyncplayServer } from "../../../support/syncplay-room";

function visitor(set: (server: ReturnType<typeof createFakeSyncplayServer>) => void = () => {}) {
  const clock = createFakeClock();
  const server = createFakeSyncplayServer(clock);
  set(server);
  let attempts = 0;
  const open: OpenLineSocket = (...args) => {
    attempts += 1;
    return server.open(...args);
  };
  const join = (name: string, password?: string) => {
    const news: SyncplayNews[] = [];
    const up: boolean[] = [];
    const stopped: SyncplayStop[] = [];
    const seen = { news, up, stopped };
    const client = joinSyncplayRoom({
      server: { host: "example.test", port: 8999 },
      room: "room",
      name,
      password,
      open,
      now: clock.now,
      later: clock.later,
      events: {
        news: (word) => news.push(word),
        up: ({ encrypted }) => up.push(encrypted),
        down: () => {},
        stopped: (why) => stopped.push(why),
        local: () => null,
      },
    });
    return { client, seen };
  };
  return { clock, server, join, attempts: () => attempts };
}

describe("getting into a room", () => {
  test("encrypts when the server offers it", () => {
    const { clock, server, join } = visitor((to) => (to.tls = "true"));
    const { seen } = join("Sam");
    clock.pass(2);
    expect(seen.up).toEqual([true]);
    expect(server.names()).toEqual(["Sam"]);
  });

  test("says so when the server has no encryption", () => {
    const { clock, join } = visitor();
    const { seen } = join("Sam");
    clock.pass(2);
    expect(seen.up).toEqual([false]);
  });

  test("an old server that does not know the question is asked again without it", () => {
    const { clock, join, attempts } = visitor((to) => (to.tls = "error"));
    const { seen } = join("Sam");
    clock.pass(2);
    expect(seen.up).toEqual([false]);
    expect(seen.stopped).toEqual([]);
    expect(attempts()).toBe(2);
  });

  test("a name that is taken comes back changed", () => {
    const { clock, join } = visitor();
    join("Guest");
    clock.pass(1);
    const { seen } = join("Guest");
    clock.pass(1);
    expect(seen.news.find(({ kind }) => kind === "welcome")).toMatchObject({ name: "Guest_" });
  });

  for (const tls of ["false", "error"] as const) {
    test("a password never downgrades to plaintext when TLS reports " + tls, () => {
      const { clock, join, attempts, server } = visitor((to) => {
        to.tls = tls;
      });
      const { seen } = join("Sam", crypto.randomUUID());
      clock.pass(120);
      expect(seen.stopped).toEqual([
        { kind: "refused", message: "A password requires an encrypted connection" },
      ]);
      expect(server.names()).toEqual([]);
      expect(attempts()).toBe(1);
    });
  }

  test("a wrong password ends it instead of trying for ever", () => {
    const { clock, join, attempts } = visitor((to) => {
      to.tls = "true";
      to.password = Bun.CryptoHasher.hash("md5", crypto.randomUUID(), "hex");
    });
    const { seen } = join("Sam", crypto.randomUUID());
    clock.pass(120);
    expect(seen.stopped).toEqual([{ kind: "password" }]);
    expect(attempts()).toBe(1);
  });

  test("sends the password hashed, as servers compare it", () => {
    const input = crypto.randomUUID();
    const { clock, join } = visitor((to) => {
      to.tls = "true";
      to.password = Bun.CryptoHasher.hash("md5", input, "hex");
    });
    const { seen } = join("Sam", input);
    clock.pass(2);
    expect(seen.up).toEqual([true]);
  });
});

test("tries again less and less often, and gets back in", () => {
  const { clock, server, join, attempts } = visitor();
  const { seen } = join("Sam");
  clock.pass(2);
  server.vanish();
  clock.pass(8);
  const early = attempts();
  expect(early).toBeGreaterThan(2);
  clock.pass(60);
  expect(attempts() - early).toBeLessThan(5);
  server.back();
  clock.pass(31);
  expect(seen.up).toHaveLength(2);
  expect(server.names()).toEqual(["Sam"]);
});

test("a server that goes silent counts as gone", () => {
  const clock = createFakeClock();
  let down = 0;
  joinSyncplayRoom({
    server: { host: "example.test", port: 8999 },
    room: "room",
    name: "Sam",
    now: clock.now,
    later: clock.later,
    open: (_server, events) => {
      clock.later(events.open, 10);
      return { send: () => {}, secure: () => {}, close: () => {} };
    },
    events: {
      news: () => {},
      up: () => {},
      down: () => {
        down += 1;
      },
      stopped: () => {},
      local: () => null,
    },
  });
  clock.pass(12);
  expect(down).toBe(0);
  clock.pass(1);
  expect(down).toBe(1);
});

test("leaving stops everything", () => {
  const { clock, server, join, attempts } = visitor();
  const { client, seen } = join("Sam");
  clock.pass(2);
  client.leave();
  const news = seen.news.length;
  clock.pass(60);
  expect(server.names()).toEqual([]);
  expect(attempts()).toBe(1);
  expect(seen.news).toHaveLength(news);
});
