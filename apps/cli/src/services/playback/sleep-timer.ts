// The sleep timer: turn the sound down slowly, stop, and keep your place
//
// It runs across episodes. Turning the sound up while it fades means someone is
// still awake, so it lets them carry on for a while longer.

import type { PlayerMove, PlayerLevels } from "@/domain/playback/player-move";

export const SLEEP_MINUTES = [15, 30, 45, 60, 90] as const;
/** What someone who turned the sound back up gets. */
const STILL_AWAKE_MINUTES = 15;

const MINUTE_MS = 60_000;
const FADE_STEPS = 20;
const FADE_STEP_MS = 1_000;

export type SleepTimerState =
  | { readonly kind: "off" }
  | { readonly kind: "waiting"; readonly minutesLeft: number }
  | { readonly kind: "fading" };

type Move = (move: PlayerMove) => Promise<PlayerLevels | null>;

export type SleepTimerDeps = {
  /** The remote of whatever is playing, asked for each time: episodes change. */
  readonly player: () => Move | null;
  /** End whatever is going on, and don't start anything after it. */
  readonly stop: () => Promise<void>;
  readonly now?: () => number;
  /** Run once after a delay. Returns how to call it off. */
  readonly later?: (run: () => void, ms: number) => () => void;
};

export interface SleepTimer {
  /** Null turns it off. */
  set(minutes: number | null): void;
  getState(): SleepTimerState;
  subscribe(listener: () => void): () => void;
}

const OFF: SleepTimerState = { kind: "off" };

function unrefTimeout(run: () => void, ms: number): () => void {
  const timer = setTimeout(run, ms);
  // Nothing should keep Kunai open just to count down.
  timer.unref();
  return () => clearTimeout(timer);
}

export function createSleepTimer(deps: SleepTimerDeps): SleepTimer {
  const now = deps.now ?? Date.now;
  const later = deps.later ?? unrefTimeout;
  const listeners = new Set<() => void>();
  let state = OFF;
  let endsAt = 0;
  let callOff = () => {};
  /** Grows with every change, so a fade under way notices it was replaced. */
  let turn = 0;

  const show = (next: SleepTimerState) => {
    state = next;
    for (const listener of listeners) listener();
  };

  const set = (minutes: number | null) => {
    turn += 1;
    callOff();
    if (minutes === null) {
      if (state.kind !== "off") show(OFF);
      return;
    }
    endsAt = now() + minutes * MINUTE_MS;
    count();
  };

  const count = () => {
    const left = endsAt - now();
    if (left <= 0) {
      const mine = turn;
      void fallAsleep(mine).catch(() => {
        if (turn === mine) set(null);
      });
      return;
    }
    const minutesLeft = Math.ceil(left / MINUTE_MS);
    show({ kind: "waiting", minutesLeft });
    callOff = later(count, left - (minutesLeft - 1) * MINUTE_MS);
  };

  const wait = () =>
    new Promise<void>((resolve) => {
      later(resolve, FADE_STEP_MS);
    });

  const fallAsleep = async (mine: number): Promise<void> => {
    const move = deps.player();
    show({ kind: "fading" });
    const loud = move ? (await move({ kind: "level" }))?.volume : undefined;
    if (move && loud) {
      let quiet = loud;
      for (let step = 1; step <= FADE_STEPS; step += 1) {
        await wait();
        if (turn !== mine) return restore(move, loud);
        const heard = (await move({ kind: "level" }))?.volume;
        // The player is gone, so there is nothing left to fade.
        if (heard === undefined) break;
        if (heard > quiet + 1) {
          set(STILL_AWAKE_MINUTES);
          return restore(move, Math.max(heard, loud));
        }
        quiet = Math.round(loud * (1 - step / FADE_STEPS));
        await move({ kind: "level", volume: quiet });
      }
    }
    if (turn !== mine) return move && loud ? restore(move, loud) : undefined;
    await deps.stop();
    // The window can outlive the episode, and must not stay silent.
    if (move && loud) await restore(move, loud);
    if (turn === mine) set(null);
  };

  return {
    set,
    getState: () => state,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

async function restore(move: Move, volume: number): Promise<void> {
  await move({ kind: "level", volume }).catch(() => null);
}

/** "in 24 min", for the line that shows it. */
export function sleepWords(state: SleepTimerState): string | null {
  if (state.kind === "off") return null;
  if (state.kind === "fading") return "Now. Turn it up to keep watching";
  return `In ${state.minutesLeft} min`;
}
