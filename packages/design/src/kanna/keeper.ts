// The one loop that keeps her alive.
//
// A host gives it a clock, a way to be called back and a way to draw. It holds
// at most one pending callback: the next frame while she moves, a timer until
// her next decision while she rests, and nothing at all while she sleeps or
// while nobody can see her. Stopping it leaves nothing behind.

import { kannaRestMs, kannaStep, kannaView } from "./brain";
import type { KannaAction, KannaClip, KannaClips } from "./contract";
import {
  createKanna,
  type KannaEnv,
  type KannaEvent,
  type KannaMemory,
  type KannaState,
  type KannaView,
} from "./state";

export type KannaStage = {
  readonly now: () => number;
  readonly hour: () => number;
  readonly random: () => number;
  /** Call back for the next drawing. Returns the way to call it off. */
  readonly frame: (run: () => void) => () => void;
  readonly after: (ms: number, run: () => void) => () => void;
  /** The stage plays this strip on its own clock while she stays in place. */
  readonly plays: (action: KannaAction, clip: KannaClip) => boolean;
  readonly draw: (view: KannaView, state: KannaState) => void;
};

export type KannaKeeper = {
  readonly state: () => KannaState;
  readonly send: (event: KannaEvent) => void;
  /** Nobody can see her: hold everything where it is. */
  readonly pause: () => void;
  readonly resume: () => void;
  readonly stop: () => void;
};

function sameView(a: KannaView | null, b: KannaView, playedByStage: boolean): boolean {
  return (
    a !== null &&
    a.x === b.x &&
    a.y === b.y &&
    a.facing === b.facing &&
    a.action === b.action &&
    a.moving === b.moving &&
    (playedByStage || a.frame === b.frame)
  );
}

export function keepKanna(
  stage: KannaStage,
  options: { readonly clips: KannaClips; readonly size: number; readonly memory?: KannaMemory },
): KannaKeeper {
  const { clips } = options;
  let state = createKanna({ now: stage.now(), size: options.size, memory: options.memory });
  let drawn: KannaView | null = null;
  let drawnAt = Number.NaN;
  let cancel: (() => void) | null = null;
  let paused = false;
  let stopped = false;

  const env = (): KannaEnv => ({
    now: stage.now(),
    hour: stage.hour(),
    random: stage.random,
    clips,
  });

  const rest = () => {
    cancel?.();
    cancel = null;
  };

  function settle(now: KannaEnv): void {
    if (state.ledge === null && !state.held) return;
    const view = kannaView(state, now);
    const byStage = !view.moving && stage.plays(view.action, clips[view.action]);
    // The same action begun again is a new drawing even in the same place.
    const same = drawnAt === state.actionAt && sameView(drawn, view, byStage);
    if (!same) {
      drawn = view;
      drawnAt = state.actionAt;
      stage.draw(view, state);
    }
    const wait = byStage ? kannaRestMs(state, now) : 0;
    if (wait === Number.POSITIVE_INFINITY) return;
    cancel = wait > 0 ? stage.after(wait, tick) : stage.frame(tick);
  }

  function apply(event: KannaEvent | null): void {
    if (stopped || paused) return;
    rest();
    const now = env();
    state = kannaStep(state, { type: "tick" }, now);
    if (event) state = kannaStep(kannaStep(state, event, now), { type: "tick" }, now);
    settle(now);
  }

  function tick(): void {
    cancel = null;
    apply(null);
  }

  return {
    state: () => state,
    send(event) {
      // Out of sight she still hears where the edges are and what is going on.
      if (paused && !stopped) state = kannaStep(state, event, env());
      else apply(event);
    },
    pause() {
      paused = true;
      rest();
    },
    resume() {
      if (!paused || stopped) return;
      paused = false;
      drawn = null;
      apply(null);
    },
    stop() {
      stopped = true;
      rest();
      drawn = null;
    },
  };
}
