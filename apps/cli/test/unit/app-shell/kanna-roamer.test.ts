import { describe, expect, test } from "bun:test";

import { letKannaRoam, type KannaRoamer } from "@/app-shell/kanna/roamer";
import type { ScreenCells } from "@/app-shell/kanna/screen";
import type { MouseEvent } from "@/app-shell/mouse/terminal-mouse";
import type { KannaMemory } from "@kunai/design/kanna";

const COLUMNS = 120;
const ROWS = 34;
const CELL = { width: 10, height: 20 };
const SIZE = 80;
const ESC = String.fromCharCode(27);
/** One picture command, and the keys inside it. */
const COMMAND = new RegExp(`${ESC}_G([^;]*);[^${ESC}]*${ESC}\\\\`, "gu");

/** A screen with a header, some rows of text at the top left, and a footer. */
function screenWith(rows: readonly number[], selectedRow: number | null = null): ScreenCells {
  const taken = new Uint8Array(COLUMNS * ROWS);
  for (const row of rows) taken.fill(1, row * COLUMNS + 2, row * COLUMNS + 60);
  const selected = selectedRow === null ? null : { column: 60, row: selectedRow };
  return { columns: COLUMNS, rows: ROWS, taken, selected };
}
const HOME = screenWith([1, 3, 4, ROWS - 1]);

/**
 * A terminal that keeps count: which pictures it was given, which it was told to
 * drop, where she is, and everything still waiting to run.
 */
class Terminal {
  now = 1_000_000_000;
  screen: ScreenCells | null = HOME;
  readonly images = new Set<number>();
  readonly placed = new Map<number, string>();
  readonly waiting = new Set<{ at: number; run: () => void }>();
  bytes = 0;
  writes = 0;
  mostImages = 0;
  mostWaiting = 0;
  remembered: KannaMemory | null = null;
  purrs = 0;
  private nextId = 1;
  private seed = 7;

  private read(text: string): void {
    this.bytes += text.length;
    this.writes++;
    for (const [, keys = ""] of text.matchAll(COMMAND)) {
      const field = (name: string) => new RegExp(`(?:^|,)${name}=([^,]*)`, "u").exec(keys)?.[1];
      const id = Number(field("i"));
      if (field("a") === "p") {
        expect(this.images.has(id), "placed a picture the terminal does not have").toBe(true);
        this.placed.set(id, keys);
      } else if (field("a") === "d") {
        this.placed.delete(id);
        if (field("d") === "I") this.images.delete(id);
      }
    }
  }

  roam(still = false, memory?: KannaMemory): KannaRoamer {
    return letKannaRoam({
      cell: CELL,
      size: SIZE,
      still,
      allocateId: () => this.nextId++,
      load: async (_action, _facing, size) => ({ frames: 1, size, rgba: new Uint8Array(4) }),
      send: async (commands) => {
        for (const { keys } of commands) {
          if (keys.startsWith("a=t")) this.images.add(Number(/i=(\d+)/u.exec(keys)?.[1]));
        }
        this.mostImages = Math.max(this.mostImages, this.images.size);
        return 0;
      },
      write: (text) => this.read(text),
      look: () => this.screen,
      now: () => this.now,
      hour: () => 14,
      random: () => {
        this.seed = (this.seed * 1_664_525 + 1_013_904_223) % 4_294_967_296;
        return this.seed / 4_294_967_296;
      },
      after: (ms, run) => {
        const entry = { at: this.now + ms, run };
        this.waiting.add(entry);
        this.mostWaiting = Math.max(this.mostWaiting, this.waiting.size);
        return () => void this.waiting.delete(entry);
      },
      memory,
      remember: (next) => {
        this.remembered = next;
      },
      petted: () => {
        this.purrs += 1;
      },
    });
  }

  async run(ms: number): Promise<void> {
    const end = this.now + ms;
    for (;;) {
      let next: { at: number; run: () => void } | undefined;
      for (const entry of this.waiting) if (!next || entry.at < next.at) next = entry;
      if (!next || next.at > end) break;
      this.waiting.delete(next);
      this.now = Math.max(this.now, next.at);
      next.run();
      // Strips arrive on their own time.
      for (let turn = 0; turn < 12; turn++) await Promise.resolve();
    }
    this.now = end;
  }

  /** The pixel her feet are at, from the placement the terminal was given. */
  get keys(): string {
    return [...this.placed.values()].join("|");
  }
}

const mouse = (kind: MouseEvent["kind"], x: number, y: number): MouseEvent => ({
  x,
  y,
  button: kind === "drag" ? "none" : "left",
  kind,
  ctrl: false,
  shift: false,
  alt: false,
});

async function arrived(terminal: Terminal, still = false): Promise<KannaRoamer> {
  const kanna = terminal.roam(still);
  kanna.drawn();
  await terminal.run(6000);
  return kanna;
}

describe("Kanna in the terminal", () => {
  test("comes in by herself and is one picture behind the text", async () => {
    const terminal = new Terminal();
    const kanna = await arrived(terminal);
    expect(terminal.placed.size).toBe(1);
    expect(terminal.keys).toContain("z=-1");
    kanna.stop();
  });

  test("asleep, nothing runs and nothing is written", async () => {
    const terminal = new Terminal();
    const kanna = await arrived(terminal);
    await terminal.run(10 * 60_000);
    expect(terminal.waiting.size).toBe(0);
    const { writes } = terminal;
    await terminal.run(60 * 60_000);
    expect(terminal.writes).toBe(writes);
    // A screen that is drawn again without changing does not wake her either.
    for (let second = 0; second < 60; second++) {
      kanna.drawn();
      await terminal.run(1000);
    }
    expect(terminal.writes).toBe(writes);
    kanna.stop();
  });

  test("keeps still between keys, then notices the typing", async () => {
    const terminal = new Terminal();
    const kanna = await arrived(terminal);
    kanna.call();
    for (let key = 0; key < 20; key++) {
      kanna.typed();
      const { writes } = terminal;
      await terminal.run(35);
      if (key > 1) expect(terminal.writes).toBe(writes);
    }
    kanna.stop();
  });

  test("leaves a screen that has no room for her, and comes back when there is", async () => {
    const terminal = new Terminal();
    const kanna = await arrived(terminal);
    terminal.screen = screenWith(Array.from({ length: ROWS }, (_, row) => row));
    terminal.screen.taken.fill(1);
    kanna.drawn();
    await terminal.run(1000);
    expect(terminal.placed.size).toBe(0);
    expect(terminal.waiting.size).toBe(0);
    terminal.screen = HOME;
    kanna.drawn();
    await terminal.run(3000);
    expect(terminal.placed.size).toBe(1);
    kanna.stop();
  });

  test("a click on her is hers, and one beside her is not", async () => {
    const terminal = new Terminal();
    const kanna = await arrived(terminal);
    expect(terminal.keys).not.toContain(ESC);
    let hits = 0;
    for (let column = 1; column <= COLUMNS; column++) {
      if (!kanna.mouse(mouse("press", column, ROWS - 2))) continue;
      hits++;
      expect(kanna.mouse(mouse("release", column, ROWS - 2))).toBe(true);
    }
    expect(hits).toBeGreaterThan(2);
    expect(hits).toBeLessThan(SIZE / CELL.width);
    expect(terminal.remembered?.pets).toBe(hits);
    expect(terminal.purrs).toBe(hits);
    expect(kanna.mouse(mouse("release", 1, 1))).toBe(false);
    kanna.stop();
  });

  test("draws herself again after every picture was wiped", async () => {
    const terminal = new Terminal();
    const kanna = await arrived(terminal);
    terminal.images.clear();
    terminal.placed.clear();
    kanna.wiped();
    await terminal.run(3000);
    expect(terminal.placed.size).toBe(1);
    kanna.stop();
    expect(terminal.images.size).toBe(0);
  });

  test("a screen redrawn by hand leaves one of her, even if the terminal kept them", async () => {
    const terminal = new Terminal();
    const kanna = await arrived(terminal);
    const before = [...terminal.images];
    expect(before.length).toBeGreaterThan(0);
    kanna.wiped();
    await terminal.run(3000);
    expect(terminal.placed.size).toBe(1);
    expect(before.filter((id) => terminal.images.has(id))).toEqual([]);
    kanna.stop();
    expect(terminal.images.size).toBe(0);
  });

  test("with less motion she sits in one place and never moves", async () => {
    const terminal = new Terminal();
    const kanna = await arrived(terminal, true);
    expect(terminal.placed.size).toBe(1);
    const { writes } = terminal;
    kanna.scene("searching");
    kanna.typed();
    kanna.mouse(mouse("drag", 10, 10));
    await terminal.run(10 * 60_000);
    expect(terminal.writes).toBe(writes);
    expect(terminal.waiting.size).toBe(0);
    kanna.stop();
    expect(terminal.placed.size).toBe(0);
  });

  test("an hour of a busy session does not grow anything", async () => {
    const terminal = new Terminal();
    const kanna = await arrived(terminal);
    const scenes = ["searching", "found", "watching", "free", "searching", "failed"] as const;
    const screens = [HOME, screenWith([1, 5, 9, 20, ROWS - 1], 9), screenWith([2, ROWS - 2])];
    for (let step = 0; step < 3600; step++) {
      if (step % 40 === 0) kanna.scene(scenes[(step / 40) % scenes.length] ?? "free");
      if (step % 25 === 0) terminal.screen = screens[(step / 25) % screens.length] ?? HOME;
      if (step % 7 === 0) kanna.drawn();
      if (step % 11 === 0) kanna.typed();
      kanna.mouse(mouse("drag", (step * 13) % COLUMNS, (step * 5) % ROWS));
      await terminal.run(1000);
      expect(terminal.placed.size).toBeLessThanOrEqual(1);
    }
    expect(terminal.mostImages).toBeLessThanOrEqual(15);
    expect(terminal.mostWaiting).toBeLessThanOrEqual(5);
    kanna.stop();
    expect(terminal.images.size).toBe(0);
    expect(terminal.waiting.size).toBe(0);
  }, 20_000);

  test("two thousand comings and goings leave nothing in the terminal", async () => {
    const terminal = new Terminal();
    for (let visit = 0; visit < 2000; visit++) {
      const kanna = terminal.roam(visit % 5 === 0);
      kanna.drawn();
      // Some leave before the first strip has even arrived.
      await terminal.run((visit * 37) % 900);
      kanna.stop();
      kanna.drawn();
      kanna.typed();
      kanna.wiped();
    }
    for (let turn = 0; turn < 50; turn++) await Promise.resolve();
    expect(terminal.images.size).toBe(0);
    expect(terminal.placed.size).toBe(0);
    expect(terminal.waiting.size).toBe(0);
  }, 20_000);
});
