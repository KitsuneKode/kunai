import { describe, expect, test } from "bun:test";

import type { PlayerMove } from "@/domain/playback/player-move";
import { createSleepTimer, sleepWords } from "@/services/playback/sleep-timer";

const MINUTE = 60_000;

/** A clock the test turns, with a player that remembers what it was told. */
function bedroom({ playing = true, volume = 80 } = {}) {
  let time = 0;
  let waiting: { at: number; run: () => void }[] = [];
  const player = { volume, playing };
  const said: string[] = [];
  const move = async (next: PlayerMove) => {
    if (next.kind !== "level") throw new Error(`Unexpected ${next.kind}`);
    if (next.volume !== undefined) player.volume = next.volume;
    return player.playing ? { volume: player.volume } : null;
  };
  const timer = createSleepTimer({
    player: () => (player.playing ? move : null),
    stop: async () => {
      said.push(`stopped at volume ${player.volume}`);
    },
    now: () => time,
    later: (run, ms) => {
      const entry = { at: time + ms, run };
      waiting.push(entry);
      return () => {
        waiting = waiting.filter((other) => other !== entry);
      };
    },
  });
  const settle = async () => {
    for (let turn = 0; turn < 20; turn += 1) await Promise.resolve();
  };
  const pass = async (ms: number) => {
    const until = time + ms;
    for (;;) {
      await settle();
      const next = waiting.filter((entry) => entry.at <= until).sort((a, b) => a.at - b.at)[0];
      if (!next) break;
      waiting = waiting.filter((entry) => entry !== next);
      time = next.at;
      next.run();
    }
    time = until;
    await settle();
  };
  return { timer, player, said, pass, waiting: () => waiting.length };
}

describe("sleep timer", () => {
  test("counts down, fades, stops, and gives the sound back", async () => {
    const { timer, player, said, pass, waiting } = bedroom();
    timer.set(15);
    expect(sleepWords(timer.getState())).toBe("In 15 min");
    await pass(5 * MINUTE);
    expect(sleepWords(timer.getState())).toBe("In 10 min");
    await pass(10 * MINUTE + 10_000);
    expect(timer.getState().kind).toBe("fading");
    expect(player.volume).toBe(40);
    expect(said).toEqual([]);
    await pass(10_000);
    expect(said).toEqual(["stopped at volume 0"]);
    expect(player.volume).toBe(80);
    expect(timer.getState().kind).toBe("off");
    expect(waiting()).toBe(0);
  });

  test("turning the sound up while it fades keeps the episode playing", async () => {
    const { timer, player, said, pass } = bedroom();
    timer.set(15);
    await pass(15 * MINUTE + 10_000);
    player.volume += 10;
    await pass(1_000);
    expect(player.volume).toBe(80);
    expect(said).toEqual([]);
    expect(sleepWords(timer.getState())).toBe("In 15 min");
  });

  test("turning it off while it fades gives the sound back at once", async () => {
    const { timer, player, said, pass } = bedroom();
    timer.set(15);
    await pass(15 * MINUTE + 10_000);
    timer.set(null);
    await pass(30 * MINUTE);
    expect(player.volume).toBe(80);
    expect(said).toEqual([]);
    expect(timer.getState().kind).toBe("off");
  });

  test("a new choice replaces the old one", async () => {
    const { timer, said, pass } = bedroom();
    timer.set(15);
    await pass(10 * MINUTE);
    timer.set(30);
    await pass(20 * MINUTE);
    expect(sleepWords(timer.getState())).toBe("In 10 min");
    expect(said).toEqual([]);
  });

  test("between episodes there is nothing to fade, so it only stops", async () => {
    const { timer, said, pass } = bedroom({ playing: false });
    timer.set(15);
    await pass(15 * MINUTE);
    expect(said).toHaveLength(1);
    expect(timer.getState().kind).toBe("off");
  });

  test("a muted or silent player is stopped without being turned up", async () => {
    const { timer, player, said, pass } = bedroom({ volume: 0 });
    timer.set(15);
    await pass(15 * MINUTE);
    expect(said).toHaveLength(1);
    expect(player.volume).toBe(0);
  });

  test("a player that closes during the fade does not leave it stuck", async () => {
    const { timer, player, said, pass } = bedroom();
    timer.set(15);
    await pass(15 * MINUTE + 5_000);
    player.playing = false;
    await pass(5_000);
    expect(said).toHaveLength(1);
    expect(timer.getState().kind).toBe("off");
  });

  test("tells its listeners once a minute", async () => {
    const { timer, pass } = bedroom();
    const seen: (string | null)[] = [];
    const leave = timer.subscribe(() => seen.push(sleepWords(timer.getState())));
    timer.set(15);
    await pass(2 * MINUTE);
    leave();
    await pass(MINUTE);
    expect(seen).toEqual(["In 15 min", "In 14 min", "In 13 min"]);
  });
});
