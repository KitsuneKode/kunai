// Drawing her: strips uploaded once, then moved about by a few dozen bytes.
//
// Each strip goes to the terminal once and stays there. A step is one placement
// command that names the strip, the frame to show from it and the pixel to put
// it at. While she sits or sleeps the terminal plays the frames by itself and
// nothing is written at all.
//
// She is placed below the text layer. If a word lands where she is standing, it
// is drawn over her, never under.

import type { CellPixels } from "@/image/cell-size";
import {
  animationCommands,
  deleteImageCommand,
  encodeCommand,
  transmitCommand,
  type KittyCommand,
  type RgbaFrame,
} from "@/image/kitty-animation";
import { createKeyedJoiner } from "@/infra/concurrency/keyed-joiner";
import type { KannaAction, KannaView } from "@kunai/design/kanna";

import { KANNA_FRAMES, type KannaStrip } from "./strips";

/** Above every painted cell, below every letter. */
const BEHIND_TEXT = -1;
const PLACEMENT = 1;
/** Strips the terminal holds at once. The least recently worn goes first. */
const KEEP = 14;
/** These hold for a long time, so the terminal gets their frames and plays them. */
const BY_ITSELF: ReadonlySet<KannaAction> = new Set<KannaAction>(["idle", "sleep"]);

export type KannaPainterHost = {
  readonly cell: CellPixels;
  /** Edge of her square, in pixels. */
  readonly size: number;
  /** She holds one drawing for as long as she is here. */
  readonly still: boolean;
  readonly allocateId: () => number;
  readonly load: (action: KannaAction, facing: 1 | -1, size: number) => Promise<KannaStrip | null>;
  readonly send: (commands: readonly KittyCommand[]) => Promise<number>;
  readonly write: (text: string) => void;
};

export type KannaPainter = {
  readonly plays: (action: KannaAction) => boolean;
  readonly draw: (view: KannaView) => void;
  /** Draw her again where she is: the screen was cleared under her. */
  readonly again: () => void;
  readonly hide: () => void;
  /** Load what she will need soon, one at a time. */
  readonly warm: (actions: readonly KannaAction[], facing: 1 | -1) => Promise<void>;
  /** The terminal has dropped every picture, or may have. */
  readonly forget: () => void;
  readonly release: () => void;
  readonly held: () => number;
};

function eachFrame(strip: KannaStrip): readonly RgbaFrame[] {
  const { frames, size, rgba } = strip;
  const line = size * 4;
  return Array.from({ length: frames }, (_, index) => {
    const frame = new Uint8Array(size * line);
    for (let y = 0; y < size; y++) {
      const from = (y * frames + index) * line;
      frame.set(rgba.subarray(from, from + line), y * line);
    }
    return { width: size, height: size, rgba: frame };
  });
}

export function createKannaPainter(host: KannaPainterHost): KannaPainter {
  const { cell, size } = host;
  const lift = Math.round((KANNA_FRAMES.baseline / KANNA_FRAMES.frameSize) * size);
  /** Newest last. */
  const strips = new Map<string, number>();
  const coming = createKeyedJoiner<void>();
  /** Strips that could not be read. Asking again would not help. */
  const missing = new Set<string>();
  let wanted: KannaView | null = null;
  let shown: number | null = null;
  let released = false;
  /** Goes up whenever every picture in the terminal died at once. */
  let round = 0;

  const byItself = (action: KannaAction) => !host.still && BY_ITSELF.has(action);
  const keyOf = (action: KannaAction, facing: 1 | -1) => `${action}${facing === 1 ? ">" : "<"}`;
  const drop = (id: number) => host.write(encodeCommand(deleteImageCommand(id)));

  function commandsFor(id: number, action: KannaAction, strip: KannaStrip): KittyCommand[] {
    if (!byItself(action)) {
      const sheet = { width: strip.frames * size, height: size, rgba: strip.rgba };
      return [transmitCommand(id, sheet)];
    }
    const drawings = eachFrame(strip);
    const [first] = drawings;
    if (!first) return [];
    const gapMs = Math.round(1000 / KANNA_FRAMES.actions[action].fps);
    const loop = drawings.map((_, frame) => ({ frame, gapMs }));
    return [transmitCommand(id, first), ...animationCommands(id, drawings, loop)];
  }

  function trim(): void {
    for (const [key, id] of strips) {
      if (strips.size <= KEEP) return;
      if (id === shown) continue;
      strips.delete(key);
      drop(id);
    }
  }

  async function fetchStrip(key: string, action: KannaAction, facing: 1 | -1): Promise<void> {
    const strip = await host.load(action, facing, size);
    if (released) return;
    if (!strip) {
      missing.add(key);
      return;
    }
    const started = round;
    const id = host.allocateId();
    await host.send(commandsFor(id, action, strip));
    if (released || started !== round) {
      drop(id);
      if (!released) await fetchStrip(key, action, facing);
      return;
    }
    strips.set(key, id);
    trim();
    if (wanted && keyOf(wanted.action, wanted.facing) === key) paint();
  }

  function bring(action: KannaAction, facing: 1 | -1): Promise<void> {
    const key = keyOf(action, facing);
    if (strips.has(key) || missing.has(key) || released) return Promise.resolve();
    return coming.join(key, () =>
      fetchStrip(key, action, facing).catch(() => void missing.add(key)),
    );
  }

  function paint(): void {
    if (!wanted || released) return;
    const { action, facing, frame, x, y } = wanted;
    const key = keyOf(action, facing);
    const id = strips.get(key);
    if (id === undefined) {
      // She keeps wearing the last one until this one has arrived.
      void bring(action, facing);
      return;
    }
    strips.delete(key);
    strips.set(key, id);

    const left = Math.max(0, Math.round(x - size / 2));
    const top = Math.round(y) - lift;
    const cut = Math.max(0, -top);
    if (cut >= size) return hide();
    const column = Math.floor(left / cell.width);
    const row = Math.floor((top + cut) / cell.height);
    const source = byItself(action) ? 0 : frame * size;
    const placement =
      `a=p,i=${id},p=${PLACEMENT},x=${source},y=${cut},w=${size},h=${size - cut}` +
      `,X=${left - column * cell.width},Y=${top + cut - row * cell.height}` +
      `,z=${BEHIND_TEXT},C=1,q=2`;
    // The new strip goes up before the old one comes down, in one write.
    const old = shown !== null && shown !== id ? `\x1b_Ga=d,d=i,i=${shown},q=2;\x1b\\` : "";
    host.write(`\x1b7\x1b[${row + 1};${column + 1}H\x1b_G${placement};\x1b\\${old}\x1b8`);
    shown = id;
  }

  function hide(): void {
    if (shown !== null) host.write(`\x1b_Ga=d,d=i,i=${shown},q=2;\x1b\\`);
    shown = null;
  }

  return {
    plays: byItself,
    draw(view) {
      wanted = view;
      paint();
    },
    again: paint,
    hide() {
      wanted = null;
      hide();
    },
    async warm(actions, facing) {
      for (const action of actions) await bring(action, facing);
    },
    forget() {
      round++;
      // A cleared screen keeps them in some terminals, and the old one would stay up.
      for (const id of strips.values()) drop(id);
      strips.clear();
      shown = null;
      paint();
    },
    release() {
      released = true;
      wanted = null;
      shown = null;
      for (const id of strips.values()) drop(id);
      strips.clear();
    },
    held: () => strips.size,
  };
}
