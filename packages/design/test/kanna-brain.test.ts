import { describe, expect, test } from "bun:test";

import frames from "../../../apps/docs/lib/kanna-frames.json";
import {
  createKanna,
  kannaRestMs,
  kannaStep,
  kannaView,
  type KannaAction,
  type KannaClips,
  type KannaEvent,
  type KannaLedge,
  type KannaMemory,
  type KannaState,
} from "../src/kanna";

const CLIPS: KannaClips = frames.actions;

const FLOOR: KannaLedge = { id: "floor", left: 50, right: 1950, y: 1000 };
const SHELF: KannaLedge = { id: "shelf", left: 400, right: 900, y: 800 };
const SIZE = 100;
const FRAME_MS = 16;
const DAY = 86_400_000;
const START = 100 * DAY;

/** A repeatable die. */
function dice(seed: number): () => number {
  let value = seed;
  return () => {
    value = (value * 1_664_525 + 1_013_904_223) % 4_294_967_296;
    return value / 4_294_967_296;
  };
}

/** Kanna on a fixed clock, with everything she did written down. */
class Room {
  now = START;
  hour = 14;
  state: KannaState;
  readonly seen: KannaAction[] = [];
  private readonly random: () => number;

  constructor(options: { seed?: number; memory?: KannaMemory; ledges?: KannaLedge[] } = {}) {
    this.random = dice(options.seed ?? 7);
    this.state = createKanna({ now: this.now, size: SIZE, memory: options.memory });
    this.send({ type: "world", ledges: options.ledges ?? [FLOOR, SHELF] });
    this.send({ type: "arrive", ledge: "floor", x: 1000 });
  }

  get env() {
    return { now: this.now, hour: this.hour, random: this.random, clips: CLIPS };
  }

  get view() {
    return kannaView(this.state, this.env);
  }

  send(event: KannaEvent): this {
    this.state = kannaStep(this.state, event, this.env);
    return this;
  }

  run(ms: number, each?: () => void): this {
    for (const end = this.now + ms; this.now < end;) {
      this.now += FRAME_MS;
      this.send({ type: "tick" });
      if (this.seen.at(-1) !== this.state.action) this.seen.push(this.state.action);
      each?.();
    }
    return this;
  }

  /** Ticks only when she asks for it, the way a sleeping host does. */
  doze(ms: number): number {
    let ticks = 0;
    for (const end = this.now + ms; this.now < end; ticks++) {
      const rest = kannaRestMs(this.state, this.env);
      this.now = Math.min(end, this.now + Math.max(FRAME_MS, rest));
      this.send({ type: "tick" });
    }
    return ticks;
  }

  /** Past the entrance, sitting about. */
  settled(): this {
    do this.run(6000);
    while (this.state.action !== "idle" || this.state.rank !== 0);
    this.seen.length = 0;
    return this;
  }
}

describe("arriving", () => {
  test("looks over the edge before she shows herself", () => {
    const room = new Room();
    room.run(FRAME_MS);
    expect(room.view.action).toBe("peek");
  });

  test("a few days away earns a run and a celebration", () => {
    const lastSeen = START - 3 * DAY;
    const room = new Room({ memory: { pets: 0, lastSeen, spot: null } });
    room.run(6000);
    expect(room.seen).toContain("celebrate");
    expect(new Room().run(6000).seen).not.toContain("celebrate");
  });
});

describe("her body", () => {
  test("never swaps standing, sitting and lying down without moving between them", () => {
    const seated = new Set<KannaAction>(["idle", "happy", "bat", "yawn", "tilt", "sad"]);
    const upright = new Set<KannaAction>(["walk", "run", "carry", "sniff"]);
    for (const seed of [3, 11, 29]) {
      const room = new Room({ seed }).settled();
      let previous = room.state.action;
      room.run(400_000, () => {
        const { action } = room.state;
        if (room.now % 45_000 < FRAME_MS) room.send({ type: "input" });
        const pair = `${previous} to ${action}`;
        if (seated.has(previous)) expect(upright.has(action), pair).toBe(false);
        if (upright.has(previous)) expect(seated.has(action), pair).toBe(false);
        if (action === "sleep" && previous !== "sleep") expect(previous).toBe("wake");
        previous = action;
      });
    }
  });
});

describe("walking", () => {
  test("her legs turn with the ground she covers, and stop when she does", () => {
    const room = new Room().settled();
    let previous = room.state;
    room.run(120_000, () => {
      const { state } = room;
      const step = Math.abs(state.x - previous.x);
      const walking = state.beat?.kind === "go" && previous.beat === state.beat;
      if (walking) expect(state.travelled - previous.travelled).toBeCloseTo(step, 5);
      previous = state;
      if (room.state.action === "sleep") room.send({ type: "input" });
    });
  });

  test("never turns round at speed", () => {
    const room = new Room().settled();
    let previous = room.state;
    room.run(120_000, () => {
      if (room.state.facing !== previous.facing) expect(room.state.speed).toBeLessThan(SIZE * 0.6);
      previous = room.state;
    });
  });

  test("stays on her edges for ten minutes with someone about", () => {
    const room = new Room({ seed: 11 }).settled();
    room.run(600_000, () => {
      if (room.now % 20_000 < FRAME_MS) room.send({ type: "input" });
      const { state } = room;
      if (state.leap) return;
      const ledge = [FLOOR, SHELF].find((edge) => edge.id === state.ledge);
      expect(state.y).toBe(ledge?.y ?? Number.NaN);
      expect(state.x).toBeGreaterThanOrEqual(ledge?.left ?? Number.NaN);
      expect(state.x).toBeLessThanOrEqual(ledge?.right ?? Number.NaN);
    });
    // Ten minutes of the same two poses would be furniture.
    expect(new Set(room.seen).size).toBeGreaterThan(8);
    expect(room.seen).toContain("pounce");
  });
});

describe("attention", () => {
  test("takes a moment to notice the pointer, then looks at it", () => {
    const room = new Room().settled();
    room.send({ type: "pointer", x: room.state.x, y: 700 });
    room.run(60);
    expect(room.view.action).not.toBe("look-up");
    room.run(500);
    expect(room.view.action).toBe("look-up");
  });

  test("turns round for something that stays behind her", () => {
    const room = new Room().settled();
    const { facing, x } = room.state;
    const behind = { x: x - facing * 300, y: 950 };
    room.send({ type: "pointer", ...behind });
    room.run(500);
    expect(room.view.action).toBe("look-left");
    room.run(900);
    expect(room.state.facing).toBe(facing === 1 ? -1 : 1);
  });

  test("bored, with a pointer playing near her, she hunts it", () => {
    const room = new Room({ seed: 3, ledges: [FLOOR] }).settled();
    let angle = 0;
    room.run(90_000, () => {
      angle += 0.02;
      const x = 1000 + Math.sin(angle) * 260;
      if (room.now % 160 < FRAME_MS) room.send({ type: "pointer", x, y: 960 });
    });
    expect(room.seen).toContain("pounce");
    expect(room.seen).toContain("bat");
  });

  test("goes over to the row that was picked", () => {
    const room = new Room({ ledges: [FLOOR] }).settled();
    const x = room.state.x > 1000 ? 300 : 1700;
    room.send({ type: "focus", x, y: 700 });
    room.run(12_000);
    expect(Math.abs(room.state.x - x)).toBeLessThan(SIZE * 3);
  });

  test("a sweep right past her makes her jump, but not twice in a row", () => {
    const room = new Room().settled();
    const sweep = () => {
      room.send({ type: "pointer", x: room.state.x - 400, y: 960 });
      room.now += 20;
      room.send({ type: "pointer", x: room.state.x + 60, y: 960 });
      room.run(FRAME_MS * 2);
    };
    sweep();
    expect(room.view.action).toBe("startled");
    room.run(4000);
    sweep();
    expect(room.view.action).not.toBe("startled");
  });
});

describe("rest", () => {
  test("left alone she yawns and naps, and then asks for nothing at all", () => {
    const room = new Room().settled();
    room.run(120_000);
    expect(room.seen).toContain("yawn");
    expect(room.view.action).toBe("sleep");
    expect(kannaRestMs(room.state, room.env)).toBe(Number.POSITIVE_INFINITY);
    expect(room.doze(8 * 3_600_000)).toBe(1);
  });

  test("goes to bed sooner late at night", () => {
    const bedtime = (hour: number) => {
      const room = new Room({ seed: 5 }).settled();
      room.hour = hour;
      const start = room.now;
      while (room.view.action !== "sleep") room.run(1000);
      return room.now - start;
    };
    expect(bedtime(1)).toBeLessThan(bedtime(14));
  });

  test("wakes and stretches when you come back", () => {
    const room = new Room().settled().run(120_000);
    room.now += 600_000;
    room.send({ type: "input" }).run(FRAME_MS * 2);
    expect(room.view.action).toBe("wake");
    room.run(4000);
    expect(room.view.action).not.toBe("sleep");
  });

  test("a resting host wakes a few times a minute, not sixty times a second", () => {
    const room = new Room({ ledges: [{ ...FLOOR, right: 60 }] }).settled();
    let resting = 0;
    room.run(60_000, () => {
      if (kannaRestMs(room.state, room.env) > 200) resting += FRAME_MS;
    });
    expect(resting).toBeGreaterThan(40_000);
  });
});

describe("the hunt for a stream", () => {
  test("sniffs about, carries what she found to the end, and sits down to watch", () => {
    const room = new Room({ ledges: [FLOOR] }).settled();
    room.send({ type: "scene", scene: "searching" }).run(15_000);
    expect(room.seen).toContain("sniff");
    room.send({ type: "scene", scene: "found" }).run(1200);
    expect(room.view.action).toBe("carry");
    // The player is quick; she still finishes the trip.
    room.send({ type: "scene", scene: "watching" }).run(600);
    expect(room.view.action).toBe("carry");
    room.run(30_000);
    expect(room.view.action).toBe("idle");
    room.run(90_000);
    expect(room.view.action).toBe("sleep");
  });

  test("a source that fails gets a short sulk, then she tries again", () => {
    const room = new Room({ ledges: [FLOOR] }).settled();
    room.send({ type: "scene", scene: "searching" }).run(3000);
    room.send({ type: "scene", scene: "failed" }).run(200);
    room.send({ type: "scene", scene: "searching" }).run(1000);
    expect(room.view.action).toBe("sad");
    room.seen.length = 0;
    room.run(8000);
    expect(room.seen).toContain("sniff");
  });

  test("news that lands mid-leap is not lost", () => {
    const room = new Room({ seed: 11 }).settled();
    while (!room.state.leap) {
      room.run(FRAME_MS);
      if (room.view.action === "sleep") room.send({ type: "input" });
    }
    room.send({ type: "scene", scene: "found" });
    room.seen.length = 0;
    room.run(4000);
    expect(room.seen).toContain("carry");
  });
});

describe("hands", () => {
  test("petting makes her happy, and she remembers the place", () => {
    const room = new Room().settled();
    room.send({ type: "pet" }).run(100);
    expect(room.view.action).toBe("happy");
    expect(room.state.memory.pets).toBe(1);
    expect(room.state.memory.spot?.ledge).toBe(room.state.ledge ?? "");
  });

  test("picked up and let go, she lands on the nearest edge below", () => {
    const room = new Room().settled();
    room.send({ type: "grab" }).send({ type: "drag", x: 600, y: 500 }).run(200);
    expect(room.view).toMatchObject({ x: 600, y: 500, moving: true });
    room.send({ type: "drop" }).run(2000);
    expect(room.state).toMatchObject({ ledge: "shelf", y: SHELF.y, x: 600 });
    expect(room.state.landedAt).toBeGreaterThan(0);
  });

  test("falls to what is left when her edge goes away", () => {
    const room = new Room().settled();
    room.send({ type: "grab" }).send({ type: "drag", x: 600, y: 700 }).send({ type: "drop" });
    room.run(2000).send({ type: "world", ledges: [FLOOR] });
    room.run(2000);
    expect(room.state).toMatchObject({ ledge: "floor", y: FLOOR.y });
  });

  test("with nowhere to stand she is nowhere, and asks for nothing", () => {
    const room = new Room().settled();
    room.send({ type: "world", ledges: [] });
    expect(room.state.ledge).toBeNull();
    expect(kannaRestMs(room.state, room.env)).toBe(Number.POSITIVE_INFINITY);
  });
});

describe("over a long life", () => {
  test("the same dice and clock give the same afternoon", () => {
    const afternoon = () => new Room({ seed: 21 }).run(300_000).seen;
    expect(afternoon()).toEqual(afternoon());
  });

  test("a hundred thousand ticks leave nothing behind", () => {
    const room = new Room({ seed: 2 });
    const weigh = () => JSON.stringify(room.state).length;
    room.run(60_000);
    const before = weigh();
    const events: readonly KannaEvent[] = [
      { type: "pet" },
      { type: "input" },
      { type: "cheer" },
      { type: "call" },
      { type: "scene", scene: "searching" },
      { type: "scene", scene: "failed" },
      { type: "scene", scene: "found" },
      { type: "scene", scene: "watching" },
      { type: "scene", scene: "free" },
      { type: "focus", x: 200, y: 400 },
      { type: "pointer", x: 700, y: 900 },
    ];
    let index = 0;
    room.run(1_600_000, () => {
      if (room.now % 800 < FRAME_MS) room.send(events[index++ % events.length] ?? { type: "tick" });
    });
    expect(weigh()).toBeLessThan(before * 2);
    expect(room.state.plan.length).toBeLessThan(10);
  });
});
