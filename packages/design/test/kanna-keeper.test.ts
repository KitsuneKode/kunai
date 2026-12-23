import { describe, expect, test } from "bun:test";

import frames from "../../../apps/docs/lib/kanna-frames.json";
import { keepKanna, type KannaKeeper, type KannaView } from "../src/kanna";

const LEDGES = [{ id: "floor", left: 0, right: 2000, y: 500 }];
const START = 1_000_000;

/** A host with a hand-cranked clock that counts what is waiting to run. */
class Host {
  now = START;
  drawn: KannaView[] = [];
  readonly waiting = new Set<{ at: number; run: () => void }>();
  most = 0;

  keep(byItself = true): KannaKeeper {
    const wait = (at: number, run: () => void) => {
      const entry = { at, run };
      this.waiting.add(entry);
      this.most = Math.max(this.most, this.waiting.size);
      return () => void this.waiting.delete(entry);
    };
    return keepKanna(
      {
        now: () => this.now,
        hour: () => 14,
        random: () => 0.4,
        frame: (run) => wait(this.now + 16, run),
        after: (ms, run) => wait(this.now + ms, run),
        plays: () => byItself,
        draw: (view) => void this.drawn.push(view),
      },
      { clips: frames.actions, size: 100 },
    );
  }

  /** Run whatever comes due, the way a browser or an event loop would. */
  run(ms: number): number {
    const end = this.now + ms;
    let calls = 0;
    for (;;) {
      const next = [...this.waiting].toSorted((a, b) => a.at - b.at)[0];
      if (!next || next.at > end) break;
      this.waiting.delete(next);
      this.now = Math.max(this.now, next.at);
      next.run();
      calls++;
    }
    this.now = end;
    return calls;
  }
}

function moveIn(host: Host, byItself = true): KannaKeeper {
  const keeper = host.keep(byItself);
  keeper.send({ type: "world", ledges: LEDGES });
  keeper.send({ type: "arrive", ledge: "floor", x: 900 });
  return keeper;
}

describe("the loop", () => {
  test("never has more than one thing waiting, however hard she is pestered", () => {
    const host = new Host();
    const keeper = moveIn(host);
    for (let step = 0; step < 5000; step++) {
      host.run(37);
      keeper.send({ type: "pointer", x: (step * 131) % 2000, y: 400 });
      if (step % 50 === 0) keeper.send({ type: "pet" });
      if (step % 90 === 0) keeper.send({ type: "world", ledges: [...LEDGES] });
      expect(host.waiting.size).toBeLessThanOrEqual(1);
    }
    expect(host.most).toBe(1);
    keeper.stop();
    expect(host.waiting.size).toBe(0);
  });

  test("asleep, it has nothing waiting at all", () => {
    const host = new Host();
    const keeper = moveIn(host);
    host.run(10 * 60_000);
    expect(keeper.state().action).toBe("sleep");
    expect(host.waiting.size).toBe(0);
    const drawn = host.drawn.length;
    expect(host.run(60 * 60_000)).toBe(0);
    expect(host.drawn.length).toBe(drawn);
    keeper.send({ type: "input" });
    expect(host.waiting.size).toBe(1);
    keeper.stop();
  });

  test("a stage that plays strips itself is only drawn on when something changes", () => {
    const host = new Host();
    const keeper = moveIn(host);
    host.run(8000);
    for (const [index, view] of host.drawn.entries()) {
      const before = host.drawn[index - 1];
      if (before && !view.moving && !before.moving) expect(view).not.toEqual(before);
    }
    keeper.stop();
  });

  test("paused it holds still, and carries on when it is seen again", () => {
    const host = new Host();
    const keeper = moveIn(host);
    host.run(3000);
    keeper.pause();
    expect(host.waiting.size).toBe(0);
    keeper.send({ type: "scene", scene: "searching" });
    expect(host.waiting.size).toBe(0);
    keeper.resume();
    host.run(12_000);
    expect(host.drawn.some((view) => view.action === "sniff")).toBe(true);
    keeper.stop();
  });

  test("ten thousand visits leave nothing behind", () => {
    const host = new Host();
    for (let visit = 0; visit < 10_000; visit++) {
      const keeper = moveIn(host);
      host.run(50);
      keeper.stop();
      // Late events from a host that is still tidying up do not wake her.
      keeper.send({ type: "pet" });
      keeper.resume();
    }
    expect(host.waiting.size).toBe(0);
    expect(host.most).toBe(1);
  });
});
