import { describe, expect, test } from "bun:test";

import type { Watching } from "@/domain/together/watched-file";
import { joinSyncplayRoom } from "@/infra/syncplay/syncplay-client";
import type { SyncMove } from "@/services/together/room-sync";
import { createWatchTogether, type EpisodeRef } from "@/services/together/watch-together";

import { createFakeClock, createFakeSyncplayServer } from "../../../support/syncplay-room";

const ROOM = { name: "kunai-test", server: "example.test:8999", wait: true };
const EPISODE: Watching = { title: "Severance", episode: { season: 2, episode: 3 } };
const NEXT = { season: 2, episode: 4 };

function cinema() {
  const clock = createFakeClock();
  const server = createFakeSyncplayServer(clock);

  const seat = (
    name: string,
    options: { drift?: number; length?: number; wait?: boolean } = {},
  ) => {
    const film = { file: {}, position: 0, paused: false, rate: 1, loading: false, at: clock.now() };
    let open = false;
    let opening = false;
    let watching: Watching | null = null;
    const did: SyncMove[] = [];
    const said: string[] = [];
    const wentTo: EpisodeRef[] = [];
    /** Bring the film to now. */
    const roll = () => {
      const passed = (clock.now() - film.at) / 1_000;
      film.at = clock.now();
      if (!film.paused && !film.loading) film.position += passed * film.rate * (options.drift ?? 1);
    };
    const play = (what: Watching, at = 0) => {
      watching = what;
      opening = false;
      open = true;
      Object.assign(film, {
        file: {},
        position: at,
        paused: false,
        rate: 1,
        loading: false,
        at: clock.now(),
      });
    };
    const start = (what: Watching) => {
      watching = what;
      open = false;
      opening = true;
    };
    const together = createWatchTogether({
      connect: (join) => joinSyncplayRoom({ ...join, open: server.open }),
      now: clock.now,
      later: clock.later,
      watching: () => watching,
      opening: () => opening,
      say: (words) => said.push(words),
      goTo: (episode) => {
        wentTo.push(episode);
        start({ title: watching?.title ?? "", episode });
      },
      player: () =>
        open
          ? {
              file: film.file,
              read: () => {
                roll();
                const { position, paused, loading } = film;
                return {
                  position,
                  paused,
                  loading,
                  at: clock.now() / 1_000,
                  duration: options.length ?? 3_000,
                };
              },
              move: (move) => {
                roll();
                did.push(move);
                if (move.kind === "hold") film.paused = move.paused;
                if (move.kind === "rate") film.rate = move.rate;
                if (move.kind === "go") film.position = move.to;
              },
            }
          : null,
    });
    return {
      together,
      did,
      said,
      wentTo,
      play,
      start,
      join: () =>
        together.join({ room: { ...ROOM, wait: options.wait ?? true }, name, hideTitle: false }),
      stop: () => {
        open = false;
      },
      at: () => {
        roll();
        return film.position;
      },
      paused: () => film.paused,
      rate: () => film.rate,
      pause: (paused: boolean) => {
        roll();
        film.paused = paused;
      },
      jump: (to: number) => {
        roll();
        film.position = to;
      },
      load: (loading: boolean) => {
        roll();
        film.loading = loading;
      },
      people: () => together.getState()?.people.map(({ name: who, doing }) => `${who} ${doing}`),
    };
  };
  /** Changes sent to the room, by person. */
  const changes = (from: string) =>
    server.heard.filter(
      (one) => one.from === from && JSON.stringify(one.message).includes('"client":'),
    ).length;
  return { clock, server, seat, changes };
}

/** Sam has been watching for a while when Ana joins. */
function two(options: Parameters<ReturnType<typeof cinema>["seat"]>[1] = {}) {
  const room = cinema();
  const sam = room.seat("Sam");
  const ana = room.seat("Ana", options);
  sam.play(EPISODE, 600);
  sam.join();
  room.clock.pass(3);
  ana.play(EPISODE);
  ana.join();
  room.clock.pass(3);
  return { ...room, sam, ana };
}
type Seat = ReturnType<typeof two>["sam"];
const apart = (one: Seat, other: Seat) => Math.abs(one.at() - other.at());

describe("in a room", () => {
  test("the first person brings the room to their place", () => {
    const { clock, server, seat } = cinema();
    const sam = seat("Sam");
    sam.play(EPISODE, 600);
    sam.join();
    clock.pass(5);
    expect(server.room().paused).toBe(false);
    expect(server.room().position).toBeCloseTo(605, 0);
    expect(sam.at()).toBeCloseTo(605, 1);
  });

  test("whoever comes later starts where the others are, and moves nobody", () => {
    const { sam, ana, changes } = two();
    expect(sam.at()).toBeCloseTo(606, 1);
    expect(apart(sam, ana)).toBeLessThan(1);
    expect(changes("Ana")).toBe(0);
    expect(sam.people()).toEqual(["Sam watching", "Ana watching"]);
  });

  test("a pause and a resume reach everyone once, by name", () => {
    const { clock, sam, ana, changes } = two();
    const before = changes("Ana");
    sam.pause(true);
    clock.pass(3);
    expect(ana.paused()).toBe(true);
    expect(apart(sam, ana)).toBeLessThan(1);
    expect(ana.said.at(-1)).toBe("Sam paused");
    sam.pause(false);
    clock.pass(3);
    expect(ana.paused()).toBe(false);
    expect(ana.said.at(-1)).toBe("Sam pressed play");
    // The answer to someone else's pause is never sent back as a pause.
    expect(changes("Ana")).toBe(before);
  });

  test("a jump brings everyone along, and does not echo", () => {
    const { clock, sam, ana, changes } = two();
    const before = changes("Sam");
    ana.jump(1_500);
    clock.pass(3);
    expect(sam.at()).toBeGreaterThan(1_500);
    expect(apart(sam, ana)).toBeLessThan(1);
    expect(sam.said.at(-1)).toBe("Ana jumped to 25:00");
    expect(changes("Sam")).toBe(before);
  });

  test("quick jumps one after another end at the last one", () => {
    const { clock, sam, ana } = two();
    for (const to of [900, 1_000, 1_100]) {
      ana.jump(to);
      clock.pass(0.25);
    }
    clock.pass(3);
    expect(sam.at()).toBeGreaterThan(1_100);
    expect(apart(sam, ana)).toBeLessThan(1);
  });

  test("two people pausing at once end up paused together", () => {
    const { clock, sam, ana } = two();
    sam.pause(true);
    ana.pause(true);
    clock.pass(4);
    expect([sam.paused(), ana.paused()]).toEqual([true, true]);
    ana.pause(false);
    clock.pass(3);
    expect([sam.paused(), ana.paused()]).toEqual([false, false]);
  });

  test("someone running a little ahead slows down until they are level again", () => {
    const { clock, sam, ana } = two({ drift: 1.02 });
    const speeds = () => ana.did.filter(({ kind }) => kind === "rate").slice(1);
    clock.pass(60);
    expect(speeds()).toEqual([{ kind: "rate", rate: 0.95 }]);
    clock.pass(60);
    expect(speeds()[1]).toEqual({ kind: "rate", rate: 1 });
    expect(apart(sam, ana)).toBeLessThan(1.2);
    expect(ana.did.filter(({ kind }) => kind === "go")).toHaveLength(1);
  });

  test("someone far ahead goes back", () => {
    const { clock, sam, ana } = two({ drift: 1.3 });
    clock.pass(60);
    expect(apart(sam, ana)).toBeLessThan(6);
    expect(ana.did.filter(({ kind }) => kind === "go").length).toBeGreaterThan(1);
    expect(sam.did.filter(({ kind }) => kind === "go")).toEqual([]);
  });

  test("copies of another length are pointed out", () => {
    const { sam, ana } = two({ length: 3_012 });
    expect(sam.said).toContain("Ana's copy is 12 s longer, so scenes may not line up");
    expect(ana.said).toContain("Sam's copy is 12 s shorter, so scenes may not line up");
  });
});

test("a name another room has taken still reads as it was typed", () => {
  const { clock, server, seat } = cinema();
  const stranger = seat("Sam");
  stranger.together.join({ room: { ...ROOM, name: "elsewhere" }, name: "Sam", hideTitle: false });
  clock.pass(1);
  const sam = seat("Sam");
  sam.play(EPISODE);
  sam.join();
  clock.pass(2);
  expect(server.names()).toContain("Sam_");
  expect(sam.people()).toEqual(["Sam watching"]);
});

describe("waiting", () => {
  test("everyone stops while someone loads, and goes on when they are ready", () => {
    const { clock, sam, ana } = two();
    ana.load(true);
    clock.pass(2);
    expect(sam.paused()).toBe(false);
    clock.pass(3);
    expect(sam.paused()).toBe(true);
    expect(sam.said.at(-1)).toBe("Waiting for Ana");
    expect(sam.people()).toContain("Ana loading");
    ana.load(false);
    clock.pass(3);
    expect([sam.paused(), ana.paused()]).toEqual([false, false]);
    expect(sam.said.at(-1)).toBe("Ana is ready");
    expect(apart(sam, ana)).toBeLessThan(1);
  });

  test("two people who open it together both play, however close they are ready", () => {
    const standing: string[] = [];
    for (let gap = 0; gap <= 2; gap += 0.1) {
      for (const fills of [0, 0.5, 1, 1.5]) {
        const { clock, seat } = cinema();
        const [sam, ana] = [seat("Sam"), seat("Ana")];
        for (const one of [sam, ana]) {
          one.join();
          one.start(EPISODE);
        }
        clock.pass(8);
        // An open player still fills its cache before the picture moves.
        const open = (one: typeof sam) => {
          one.play(EPISODE);
          one.load(true);
          clock.later(() => one.load(false), fills * 1_000);
        };
        open(sam);
        clock.later(() => open(ana), gap * 1_000);
        clock.pass(12);
        if (sam.paused() || ana.paused() || apart(sam, ana) > 1) {
          standing.push(`${gap.toFixed(1)} ${fills}`);
        }
      }
    }
    expect(standing).toEqual([]);
  });

  test("the last one to be ready lets the room go on", () => {
    const { clock, sam, ana } = two();
    for (const one of [sam, ana]) one.load(true);
    clock.pass(6);
    ana.load(false);
    clock.pass(5);
    sam.load(false);
    clock.pass(4);
    expect([sam.paused(), ana.paused()]).toEqual([false, false]);
    expect(apart(sam, ana)).toBeLessThan(1);
  });

  test("when one is ready and the other never is, the ready one still gets to watch", () => {
    const { clock, sam, ana } = two();
    for (const one of [sam, ana]) one.load(true);
    clock.pass(6);
    ana.load(false);
    clock.pass(30);
    expect(ana.paused()).toBe(true);
    clock.pass(60);
    expect(ana.paused()).toBe(false);
  });

  test("not in a room that does not want it", () => {
    const { clock, sam, ana } = two({ wait: false });
    ana.load(true);
    clock.pass(6);
    expect(sam.paused()).toBe(false);
  });

  test("pressing play means nobody wants to wait any longer", () => {
    const { clock, sam, ana } = two();
    ana.load(true);
    clock.pass(5);
    sam.pause(false);
    clock.pass(10);
    expect(sam.paused()).toBe(false);
  });

  test("a source that never comes back does not stop the room for good", () => {
    const { clock, sam, ana } = two();
    ana.load(true);
    clock.pass(5);
    expect(sam.paused()).toBe(true);
    clock.pass(60);
    expect(sam.paused()).toBe(false);
  });
});

describe("the next episode", () => {
  test("takes the room along after a moment", () => {
    const { clock, sam, ana } = two();
    sam.start({ ...EPISODE, episode: NEXT });
    clock.pass(1);
    sam.play({ ...EPISODE, episode: NEXT });
    clock.pass(2);
    expect(ana.together.getState()?.offer).toMatchObject({ who: "Sam", ...NEXT });
    expect(ana.at()).toBeGreaterThan(600);
    clock.pass(10);
    expect(ana.wentTo).toEqual([NEXT]);
    ana.play({ ...EPISODE, episode: NEXT });
    clock.pass(3);
    expect(apart(sam, ana)).toBeLessThan(1);
    expect(sam.at()).toBeGreaterThan(5);
  });

  test("is offered as soon as someone opens it, before it plays", () => {
    const { clock, sam, ana } = two();
    sam.start({ ...EPISODE, episode: NEXT });
    clock.pass(1);
    expect(ana.together.getState()?.offer).toMatchObject(NEXT);
    clock.pass(12);
    expect(ana.together.getState()?.goingTo).toEqual(NEXT);
    ana.play({ ...EPISODE, episode: NEXT });
    sam.play({ ...EPISODE, episode: NEXT });
    clock.pass(4);
    expect(ana.together.getState()?.goingTo).toBeNull();
    expect(apart(sam, ana)).toBeLessThan(1);
    expect(sam.at()).toBeLessThan(10);
  });

  test("leaves whoever stays alone, both ways", () => {
    const { clock, sam, ana } = two();
    sam.play({ ...EPISODE, episode: NEXT });
    clock.pass(2);
    ana.together.answer("stay");
    sam.pause(true);
    clock.pass(15);
    expect(ana.wentTo).toEqual([]);
    expect(ana.paused()).toBe(false);
    ana.jump(100);
    clock.pass(3);
    expect(sam.at()).toBeLessThan(10);
  });

  test("two copies that go on by themselves meet again at the start", () => {
    const { clock, sam, ana } = two();
    sam.start({ ...EPISODE, episode: NEXT });
    ana.start({ ...EPISODE, episode: NEXT });
    clock.pass(1);
    sam.play({ ...EPISODE, episode: NEXT });
    clock.pass(4);
    expect(sam.paused()).toBe(true);
    ana.play({ ...EPISODE, episode: NEXT });
    clock.pass(4);
    expect([sam.paused(), ana.paused()]).toEqual([false, false]);
    expect(apart(sam, ana)).toBeLessThan(1);
    expect(ana.wentTo).toEqual([]);
  });

  test("someone who joins on another episode is taken to the room's", () => {
    const { clock, seat } = cinema();
    const sam = seat("Sam");
    const ana = seat("Ana");
    sam.play({ ...EPISODE, episode: NEXT }, 300);
    sam.join();
    clock.pass(3);
    ana.play(EPISODE);
    ana.join();
    clock.pass(3);
    expect(sam.at()).toBeCloseTo(306, 0);
    expect(sam.together.getState()?.offer).toBeNull();
    clock.pass(10);
    expect(ana.wentTo).toEqual([NEXT]);
  });
});

describe("a bad connection", () => {
  test("stops nobody's film, and the room comes back", () => {
    const { clock, server, sam, ana } = two();
    server.vanish();
    clock.pass(20);
    expect([sam.paused(), ana.paused()]).toEqual([false, false]);
    expect(sam.together.getState()?.connection).toBe("lost");
    server.back();
    clock.pass(40);
    expect(server.names().sort()).toEqual(["Ana", "Sam"]);
    expect(apart(sam, ana)).toBeLessThan(1);
    sam.pause(true);
    clock.pass(2);
    expect(ana.paused()).toBe(true);
  });

  test("leaving tells the others and lets the film play on", () => {
    const { clock, sam, ana } = two();
    ana.together.leave();
    clock.pass(2);
    expect(ana.together.getState()).toBeNull();
    expect(ana.paused()).toBe(false);
    expect(sam.said.at(-1)).toBe("Ana left");
    sam.pause(true);
    clock.pass(2);
    expect(ana.paused()).toBe(false);
  });
});
