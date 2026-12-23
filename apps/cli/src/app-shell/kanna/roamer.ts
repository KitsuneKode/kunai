// Kanna in the terminal: she lives in whatever room a screen leaves her.
//
// What she wants is decided in `@kunai/design/kanna`, the same as on the site.
// This tells her about the screen, the pointer and the session, and hands what
// comes back to the painter. It holds a few timers and nothing else: one for
// her next step, one to look at the screen after it changed, one to notice that
// someone typed. Asleep, only a keypress or a new screen starts any of them.

import {
  keepKanna,
  type KannaKeeper,
  type KannaLedge,
  type KannaMemory,
  type KannaScene,
} from "@kunai/design/kanna";

import type { MouseEvent } from "../mouse/terminal-mouse";
import { createKannaPainter, type KannaPainterHost } from "./painter";
import { screenLedges, type ScreenCells } from "./screen";
import { KANNA_FRAMES } from "./strips";

/** Twenty-five steps a second reads as walking and costs a few kilobytes. */
const STEP_MS = 40;
/** A key and the frame it causes go first. She can wait this long. */
const YIELD_MS = 60;
/** Look at the screen this long after Ink drew it, so a burst is one look. */
const LOOK_MS = 140;
/** Gone from one screen, this long until she peeks over an edge of the next. */
const MOVE_HOUSE_MS = 450;

export type KannaRoamerHost = Omit<KannaPainterHost, "still"> & {
  readonly still: boolean;
  readonly look: () => ScreenCells | null;
  readonly now: () => number;
  readonly hour: () => number;
  readonly random: () => number;
  readonly after: (ms: number, run: () => void) => () => void;
  readonly memory?: KannaMemory;
  readonly remember: (memory: KannaMemory) => void;
  readonly petted: () => void;
};

export type KannaRoamer = {
  /** Ink has drawn something. */
  readonly drawn: () => void;
  readonly typed: () => void;
  /** True when the click was hers. */
  readonly mouse: (event: MouseEvent) => boolean;
  readonly scene: (scene: KannaScene) => void;
  readonly cheer: () => void;
  readonly call: () => void;
  /** Every picture in the terminal is gone. */
  readonly wiped: () => void;
  readonly stop: () => void;
};

/** One named wait: starting it again replaces it. */
function createWait(after: KannaRoamerHost["after"]) {
  let cancel: (() => void) | null = null;
  return {
    pending: () => cancel !== null,
    start(ms: number, run: () => void) {
      cancel?.();
      cancel = after(ms, () => {
        cancel = null;
        run();
      });
    },
    stop() {
      cancel?.();
      cancel = null;
    },
  };
}

const sameLedges = (a: readonly KannaLedge[], b: readonly KannaLedge[]): boolean =>
  a.length === b.length &&
  a.every((ledge, index) => {
    const other = b[index];
    return (
      other !== undefined &&
      ledge.id === other.id &&
      ledge.left === other.left &&
      ledge.right === other.right &&
      ledge.y === other.y
    );
  });

export function letKannaRoam(host: KannaRoamerHost): KannaRoamer {
  const { cell, size } = host;
  const painter = createKannaPainter(host);
  const looking = createWait(host.after);
  const hearing = createWait(host.after);
  const moving = createWait(host.after);
  let ledges: readonly KannaLedge[] = [];
  let grid = "";
  let selected: ScreenCells["selected"] = null;
  let quietUntil = 0;
  let stopped = false;
  /** False until she is on a ledge of the screen that is up now. */
  let here = false;

  /** Her next step, put off again for as long as keys keep coming. */
  function step(run: () => void): () => void {
    let cancel = host.after(STEP_MS, take);
    function take(): void {
      const wait = quietUntil - host.now();
      if (wait > 0) cancel = host.after(wait, take);
      else run();
    }
    return () => cancel();
  }

  const keeper: KannaKeeper = keepKanna(
    {
      now: host.now,
      hour: host.hour,
      random: host.random,
      frame: step,
      after: (ms, run) => host.after(ms, run),
      plays: painter.plays,
      draw: painter.draw,
    },
    { clips: KANNA_FRAMES.actions, size, memory: host.memory },
  );
  keeper.pause();

  /** The lowest edge most of the time: it is where a screen has the most room. */
  function pickLedge(): KannaLedge | undefined {
    const lowest = ledges.at(-1);
    if (host.still || host.random() < 0.7) return lowest;
    return ledges[Math.floor(host.random() * ledges.length)] ?? lowest;
  }

  function leave(): void {
    if (here) painter.hide();
    here = false;
    keeper.pause();
  }

  function settleIn(): void {
    if (stopped || here) return;
    const ledge = pickLedge();
    if (!ledge) return;
    here = true;
    const x = ledge.left + (ledge.right - ledge.left) * (host.random() < 0.3 ? 0.15 : 0.88);
    if (host.still) {
      painter.draw({ x, y: ledge.y, facing: -1, action: "idle", frame: 0, rate: 1, moving: false });
      return;
    }
    keeper.send({ type: "arrive", ledge: ledge.id, x });
    keeper.resume();
    void painter.warm(["sit", "idle", "happy", "walk", "run"], keeper.state().facing);
  }

  /**
   * An edge that only moved keeps its name, so she goes with it. Names given out
   * by row would make every scrolled line look like the floor had gone.
   */
  function keepNames(next: readonly KannaLedge[]): readonly KannaLedge[] {
    const { ledge: id, x, y } = keeper.state();
    if (!here || id === null) return next;
    let nearest: KannaLedge | undefined;
    for (const ledge of next) {
      if (x < ledge.left - size / 2 || x > ledge.right + size / 2) continue;
      const gap = Math.abs(ledge.y - y);
      if (gap <= size && gap < Math.abs((nearest?.y ?? Number.POSITIVE_INFINITY) - y)) {
        nearest = ledge;
      }
    }
    // Anyone else who had her edge's name by row gets another.
    return next.map((ledge) => {
      if (ledge === nearest) return { ...ledge, id };
      return ledge.id === id ? { ...ledge, id: `${id}'` } : ledge;
    });
  }

  function look(): void {
    if (stopped) return;
    const screen = host.look();
    if (!screen) return;
    const size2 = `${screen.columns}x${screen.rows}`;
    const resized = grid !== "" && grid !== size2;
    grid = size2;
    const next = keepNames(screenLedges(screen, cell, size));
    if (!sameLedges(ledges, next)) {
      ledges = next;
      const mine = keeper.state().ledge;
      const lost = here && !host.still && !ledges.some((ledge) => ledge.id === mine);
      // Her edge went with the screen it was on. She does not fall through the
      // next one: she is gone, and then she looks over an edge of it.
      if (lost || (here && host.still)) leave();
      keeper.send({ type: "world", ledges });
    }
    if (!here && ledges.length > 0 && !moving.pending()) {
      moving.start(host.still ? 0 : MOVE_HOUSE_MS, settleIn);
    }
    if (resized && here) painter.again();
    if (screen.selected?.column !== selected?.column || screen.selected?.row !== selected?.row) {
      selected = screen.selected;
      if (selected && here && !host.still) {
        keeper.send({
          type: "focus",
          x: selected.column * cell.width + size,
          y: (selected.row + 0.5) * cell.height,
        });
      }
    }
  }

  function isHer(x: number, y: number): boolean {
    const state = keeper.state();
    if (!here || host.still) return false;
    const above = state.y - y;
    return Math.abs(x - state.x) < size * 0.4 && above > -cell.height / 2 && above < size * 0.85;
  }

  let pressed = false;

  return {
    drawn() {
      if (!stopped && !looking.pending()) looking.start(LOOK_MS, look);
    },
    typed() {
      if (stopped || host.still) return;
      quietUntil = host.now() + YIELD_MS;
      // Told once, after the typing: nothing of hers runs between two keys.
      hearing.start(YIELD_MS * 3, () => here && keeper.send({ type: "input" }));
    },
    mouse(event) {
      if (stopped || host.still) return false;
      const x = (event.x - 0.5) * cell.width;
      const y = (event.y - 0.5) * cell.height;
      if (event.kind === "press" && event.button === "left") {
        pressed = isHer(x, y);
        return pressed;
      }
      if (event.kind === "release" && pressed) {
        pressed = false;
        keeper.send({ type: "pet" });
        host.petted();
        host.remember(keeper.state().memory);
        return true;
      }
      if (event.kind === "drag" && here) keeper.send({ type: "pointer", x, y });
      return false;
    },
    scene(scene) {
      keeper.send({ type: "scene", scene });
    },
    cheer() {
      keeper.send({ type: "cheer" });
    },
    call() {
      keeper.send({ type: "call" });
    },
    wiped() {
      painter.forget();
      if (!stopped && !looking.pending()) looking.start(LOOK_MS, look);
    },
    stop() {
      if (stopped) return;
      stopped = true;
      looking.stop();
      hearing.stop();
      moving.stop();
      keeper.stop();
      painter.hide();
      painter.release();
      if (!host.still) host.remember({ ...keeper.state().memory, lastSeen: host.now() });
    },
  };
}
