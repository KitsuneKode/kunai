// What she does when nothing more important is going on: her needs weighed
// against each other, a roll of the dice, and a short script out of it.

import {
  act,
  between,
  clamp,
  FOREVER,
  go,
  isLate,
  leapTo,
  NAP_AFTER,
  SECOND,
  watch,
  type Beat,
  type KannaEnv,
  type KannaLedge,
  type KannaState,
  type Point,
} from "./state";

/** How far she carries what she found. */
const TRIP = 5;
/** How far she will jump, in body heights. */
const LEAP_ACROSS = 6;
const LEAP_UP = 5;
const LEAP_DOWN = 9;
const NAP_AFTER_LATE = 35 * SECOND;
const NAP_WHILE_WATCHING = 50 * SECOND;

/** The other ledges she could jump to from where she stands. */
function reachable(state: KannaState): readonly KannaLedge[] {
  const { size } = state;
  return state.ledges.filter((ledge) => {
    if (ledge.id === state.ledge) return false;
    const across = Math.abs(clamp(state.x, ledge.left, ledge.right) - state.x) / size;
    const up = (state.y - ledge.y) / size;
    return across <= LEAP_ACROSS && up <= LEAP_UP && up >= -LEAP_DOWN;
  });
}

type Wish = { readonly weight: number; readonly plan: () => readonly Beat[] };

function choose(env: KannaEnv, wishes: readonly Wish[]): readonly Beat[] {
  const total = wishes.reduce((sum, wish) => sum + wish.weight, 0);
  let roll = env.random() * total;
  for (const wish of wishes) {
    roll -= wish.weight;
    if (roll < 0) return wish.plan();
  }
  return [act("idle", 3 * SECOND)];
}

/** Low enough and close enough to be worth stalking, with room to run up. */
export function canHunt(state: KannaState, ledge: KannaLedge, prey: Point): boolean {
  const { size } = state;
  const inReach = prey.x > ledge.left - size && prey.x < ledge.right + size;
  const low = prey.y > state.y - size * 3 && prey.y < state.y + size;
  return inReach && low && ledge.right - ledge.left > size * 2 && state.energy > 0.2;
}

/** Creep up, wiggle, pounce, and find out it was only a cursor. */
export function hunt(state: KannaState, env: KannaEnv, ledge: KannaLedge): readonly Beat[] {
  const prey = state.pointer ?? state;
  const side = prey.x < state.x ? -1 : 1;
  const landing = clamp(prey.x, ledge.left, ledge.right);
  return [
    watch(500),
    go(state, landing - side * state.size * 1.7, "walk"),
    act("tilt", between(env, 350, 700)),
    leapTo(ledge, landing),
    act("bat"),
    act(env.random() < 0.6 ? "happy" : "tilt"),
    act("idle", between(env, 2, 4) * SECOND),
  ];
}

function favouriteSpot(state: KannaState, ledge: KannaLedge): number | null {
  const { spot } = state.memory;
  return spot?.ledge === ledge.id ? ledge.left + spot.at * (ledge.right - ledge.left) : null;
}

function goToBed(state: KannaState, ledge: KannaLedge): readonly Beat[] {
  const bed = favouriteSpot(state, ledge) ?? state.x;
  const far = Math.abs(bed - state.x) > state.size;
  return [...(far ? [go(state, bed)] : []), act("idle", 1200), act("yawn"), act("sleep", FOREVER)];
}

function freeTime(state: KannaState, env: KannaEnv, ledge: KannaLedge): readonly Beat[] {
  const { size, boredom, curiosity, energy, pointer: prey } = state;
  const late = isLate(env.hour);
  const alone = env.now - state.activeAt;
  if (alone > (late ? NAP_AFTER_LATE : NAP_AFTER) || energy < 0.12) return goToBed(state, ledge);

  const room = (ledge.right - ledge.left) / size;
  const others = reachable(state);
  const sees = prey !== null && env.now - prey.at < 4 * SECOND && canHunt(state, ledge, prey);
  const sit = act("idle", between(env, 2.5, 6.5) * SECOND);

  return choose(env, [
    { weight: 1.6, plan: () => [sit] },
    {
      weight: room > 1 ? 0.5 + curiosity * 1.6 : 0,
      plan: () => {
        const spot = env.random() < 0.35 ? favouriteSpot(state, ledge) : null;
        const target = spot ?? between(env, ledge.left, ledge.right);
        const sniffs = env.random() < 0.45;
        return [go(state, target), ...(sniffs ? [act("sniff", 1400)] : []), sit];
      },
    },
    {
      weight: others.length > 0 ? curiosity * 1.8 : 0,
      plan: () => {
        const next = others[Math.floor(env.random() * others.length)];
        if (!next) return [sit];
        const look = act(next.y < state.y ? "look-up" : "look-down", 650);
        const x = state.x + between(env, -2, 2) * size;
        return [look, leapTo(next, x), act("sniff", 900), sit];
      },
    },
    {
      weight: sees ? boredom * 5 : 0,
      plan: () => hunt(state, env, ledge),
    },
    {
      // A burst of running for no reason at all, which every cat owner knows.
      weight: room > 5 && energy > 0.6 && !late ? boredom * 0.5 : 0,
      plan: () => {
        const far = state.x - ledge.left > ledge.right - state.x ? ledge.left : ledge.right;
        return [act("startled"), go(state, far, "run"), go(state, state.x, "run"), act("tilt")];
      },
    },
    { weight: 0.35, plan: () => [act(env.random() < 0.5 ? "look-up" : "look-left", 1500), sit] },
    { weight: boredom * 0.5, plan: () => [act("bat"), sit] },
    { weight: late || energy < 0.35 ? 0.9 : 0.08, plan: () => [act("yawn"), sit] },
  ]);
}

/** Nose down, back and forth, for as long as the search runs. */
function sniffAbout(state: KannaState, env: KannaEnv, ledge: KannaLedge): readonly Beat[] {
  const step = between(env, 0.5, 1.3) * state.size;
  const onward = state.x + state.facing * step;
  const turns = onward < ledge.left || onward > ledge.right;
  const x = turns ? state.x - state.facing * step : onward;
  return [go(state, x, "walk"), act("sniff", between(env, 900, 1900))];
}

export function decide(state: KannaState, env: KannaEnv, ledge: KannaLedge): readonly Beat[] {
  switch (state.scene) {
    case "searching":
      return sniffAbout(state, env, ledge);
    case "found": {
      if (!state.news) return [act("idle", 2 * SECOND)];
      // Off with a dart in her mouth, towards wherever there is room to show it.
      const way = ledge.right - state.x > state.size * 2 ? 1 : -1;
      const trip = go(state, state.x + way * TRIP * state.size, "carry");
      return [...(state.posture === "sit" ? [act("happy", 600)] : []), trip, act("idle", 1500)];
    }
    case "failed":
      return state.news ? [act("sad", 2600), act("idle", 1200)] : freeTime(state, env, ledge);
    case "watching":
      return env.now - state.activeAt > NAP_WHILE_WATCHING || state.energy < 0.3
        ? [act("yawn"), act("sleep", FOREVER)]
        : [act("idle", between(env, 6, 14) * SECOND)];
    case "free":
      return freeTime(state, env, ledge);
  }
}
