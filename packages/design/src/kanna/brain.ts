// Kanna: what she wants, what she is looking at, and where her feet are.
//
// One pure state machine for every place she lives. A host describes the world
// as ledges (edges with room above them), reports what the person does, and
// draws whatever comes back. Nothing here reads a clock, rolls its own dice or
// touches a screen, so every habit below can be proven with a fixed clock.
//
// A behaviour is a short script of beats: look, walk there, crouch, pounce, bat.
// Something more important replaces the script; otherwise it runs to its end and
// she decides again from her needs.

import { clipMs, type KannaAction, type KannaClips } from "./contract";

/** An edge she can stand on. `left` and `right` are where her middle may be. */
export type KannaLedge = {
  readonly id: string;
  readonly left: number;
  readonly right: number;
  readonly y: number;
};

/** What the person is in the middle of. */
export type KannaScene = "free" | "searching" | "found" | "failed" | "watching";

export type KannaEvent =
  | { readonly type: "tick" }
  | { readonly type: "world"; readonly ledges: readonly KannaLedge[] }
  /** She appears on a ledge, looking over its edge first. */
  | { readonly type: "arrive"; readonly ledge: string; readonly x: number }
  | { readonly type: "pointer"; readonly x: number; readonly y: number }
  /** The thing the person has selected. */
  | { readonly type: "focus"; readonly x: number; readonly y: number }
  /** Typing or scrolling: the person is here, and busy. */
  | { readonly type: "input" }
  | { readonly type: "pet" }
  | { readonly type: "grab" }
  | { readonly type: "drag"; readonly x: number; readonly y: number }
  | { readonly type: "drop" }
  | { readonly type: "scene"; readonly scene: KannaScene }
  | { readonly type: "cheer" }
  | { readonly type: "call" };

/** The little she keeps between visits. */
export type KannaMemory = {
  readonly pets: number;
  readonly lastSeen: number;
  /** Where she was last petted or put down: she likes it there. */
  readonly spot: { readonly ledge: string; readonly at: number } | null;
};

export type KannaEnv = {
  readonly now: number;
  /** 0 to 1, exclusive of 1. */
  readonly random: () => number;
  /** Local hour, 0 to 23. */
  readonly hour: number;
  readonly clips: KannaClips;
};

type Point = { readonly x: number; readonly y: number };
type Sighting = Point & { readonly at: number };
type Gait = "walk" | "run" | "carry";
type Posture = "stand" | "sit" | "lie";

type Beat =
  | {
      readonly kind: "act";
      readonly action: KannaAction;
      readonly ms?: number;
      /** 2 plays it twice as fast, -2 twice as fast and backwards. */
      readonly rate?: number;
    }
  /** Eyes on whatever has her attention, for as long as it keeps moving. */
  | { readonly kind: "watch"; readonly ms: number }
  | { readonly kind: "go"; readonly x: number; readonly gait: Gait }
  | { readonly kind: "leap"; readonly ledge: string; readonly x: number };

type Leap = {
  readonly from: Point;
  readonly to: Point;
  readonly ledge: string;
  readonly peak: number;
  readonly startedAt: number;
  readonly ms: number;
};

/** Higher replaces lower; equal replaces too. */
const RANK = { idle: 0, notice: 1, scene: 2, touch: 3, held: 4 } as const;
type Rank = (typeof RANK)[keyof typeof RANK];

export type KannaState = {
  readonly at: number;
  /** Her height on screen. Every distance and speed below is measured in it. */
  readonly size: number;
  readonly ledges: readonly KannaLedge[];
  readonly ledge: string | null;
  readonly x: number;
  readonly y: number;
  readonly facing: 1 | -1;
  readonly speed: number;
  /** Ground covered in this gait: her legs turn with it, not with the clock. */
  readonly travelled: number;
  readonly action: KannaAction;
  readonly actionAt: number;
  readonly rate: number;
  readonly posture: Posture;
  readonly beat: Beat | null;
  readonly beatAt: number;
  readonly beatEnds: number;
  readonly plan: readonly Beat[];
  readonly rank: Rank;
  readonly leap: Leap | null;
  readonly falling: number | null;
  readonly held: boolean;
  /** When her feet last came down, so a host can soften the landing. */
  readonly landedAt: number;
  readonly energy: number;
  readonly boredom: number;
  readonly curiosity: number;
  readonly attention: Sighting | null;
  readonly pointer: Sighting | null;
  readonly activeAt: number;
  readonly startledAt: number;
  readonly scene: KannaScene;
  /** The scene changed and she has not reacted to it yet. */
  readonly news: boolean;
  readonly memory: KannaMemory;
};

export type KannaView = {
  readonly x: number;
  readonly y: number;
  readonly facing: 1 | -1;
  readonly action: KannaAction;
  readonly frame: number;
  /** How fast the strip plays; below zero it plays backwards. */
  readonly rate: number;
  /** She is changing place, so her position is worth drawing again. */
  readonly moving: boolean;
};

const SECOND = 1000;
const MINUTE = 60 * SECOND;
const DAY = 24 * 60 * MINUTE;
const FOREVER = Number.POSITIVE_INFINITY;

/** Frames of ground per second. */
const PACE: Readonly<Record<Gait, number>> = { walk: 0.56, run: 1.9, carry: 0.95 };
/**
 * Ground covered by one full cycle, as far as the drawn paws travel while they
 * are planted. Measured from the strips: with any other number she would skate.
 */
const STRIDE: Readonly<Record<Gait, number>> = { walk: 0.27, run: 0.675, carry: 0.27 };
/** How far she carries what she found. */
const TRIP = 5;
/** Further than this and she runs. */
const STROLL = 2.6;
/** Full speed is reached in a fifth of a second, and lost as gently. */
const PUSH_OFF = 5;
/** How far she can see, and how far she will jump, in body heights. */
const SIGHT = 9;
const LEAP_ACROSS = 6;
const LEAP_UP = 5;
const LEAP_DOWN = 9;
const FALL_PULL = 26;
/** Share of a leap spent crouched before it, and settling after it. */
const CROUCH = 0.24;
const SETTLE = 0.16;

const NAP_AFTER = 75 * SECOND;
const NAP_AFTER_LATE = 35 * SECOND;
const NAP_WHILE_WATCHING = 50 * SECOND;
/** How long her head stays turned before the rest of her follows. */
const TURN_AFTER = 550;
/** Even a moving thing gets dull. */
const STARE = 5 * SECOND;
/** Gone this long and she makes something of you coming back. */
const MISSED_YOU = 2 * DAY;

const RESTING: ReadonlySet<KannaAction> = new Set<KannaAction>(["idle", "sleep"]);

/** What she is doing with her legs while an action plays. The rest are done sitting. */
const POSTURE: Partial<Record<KannaAction, Posture>> = {
  walk: "stand",
  run: "stand",
  carry: "stand",
  sniff: "stand",
  pounce: "stand",
  celebrate: "stand",
  wake: "stand",
  sleep: "lie",
};
/** These end with her head turned or low, so it comes back before anything else. */
const HELD_POSE: ReadonlySet<KannaAction> = new Set<KannaAction>([
  "look-up",
  "look-down",
  "look-left",
  "look-right",
  "tilt",
  "sad",
]);

export function createKanna(options: {
  readonly now: number;
  readonly size: number;
  readonly memory?: KannaMemory;
}): KannaState {
  const { now, size } = options;
  return {
    at: now,
    size,
    ledges: [],
    ledge: null,
    x: 0,
    y: 0,
    facing: 1,
    speed: 0,
    travelled: 0,
    action: "idle",
    actionAt: now,
    rate: 1,
    posture: "sit",
    beat: null,
    beatAt: now,
    beatEnds: now,
    plan: [],
    rank: RANK.idle,
    leap: null,
    falling: null,
    held: false,
    landedAt: Number.NEGATIVE_INFINITY,
    energy: 0.8,
    boredom: 0,
    curiosity: 0.9,
    attention: null,
    pointer: null,
    activeAt: now,
    startledAt: Number.NEGATIVE_INFINITY,
    scene: "free",
    news: false,
    memory: options.memory ?? { pets: 0, lastSeen: 0, spot: null },
  };
}

const clamp = (value: number, low: number, high: number): number =>
  Math.min(Math.max(value, low), high);

const isLate = (hour: number): boolean => hour >= 23 || hour < 6;

const between = (env: KannaEnv, low: number, high: number): number =>
  low + env.random() * (high - low);

function ledgeOf(state: KannaState, id = state.ledge): KannaLedge | undefined {
  return state.ledges.find((ledge) => ledge.id === id);
}

function act(action: KannaAction, ms?: number): Beat {
  return ms === undefined ? { kind: "act", action } : { kind: "act", action, ms };
}

const sitDown: Beat = { kind: "act", action: "sit", rate: 2 };
const standUp: Beat = { kind: "act", action: "sit", rate: -2.4 };
const curlUp: Beat = { kind: "act", action: "wake", rate: -1.3 };
const wakeUp: Beat = { kind: "act", action: "wake" };
/** A hand on her back gets an answer sooner than a noise does. */
const quickWake: Beat = { kind: "act", action: "wake", rate: 2.5 };

function postureFor(beat: Beat): Posture {
  if (beat.kind === "go" || beat.kind === "leap") return "stand";
  return beat.kind === "watch" ? "sit" : (POSTURE[beat.action] ?? "sit");
}

/** What it takes to get from how she is to how a beat starts. */
function bridge(state: KannaState, beat: Beat): readonly Beat[] {
  if (beat.kind === "act") {
    // These are the bridges, a fright takes no time, and a peek starts out of sight.
    const { action } = beat;
    if (action === "sit" || action === "wake" || action === "startled" || action === "peek")
      return [];
    if (action === state.action) return [];
  }
  if (beat.kind === "watch" && HELD_POSE.has(state.action)) return [];
  const to = postureFor(beat);
  const back: readonly Beat[] =
    HELD_POSE.has(state.action) && state.rate > 0
      ? [{ kind: "act", action: state.action, rate: -2.5 }]
      : [];
  if (state.posture === to) return back;
  if (state.posture === "lie") return to === "stand" ? [wakeUp] : [wakeUp, sitDown];
  if (to === "sit") return [...back, sitDown];
  const up = state.posture === "sit" ? [...back, standUp] : back;
  return to === "lie" ? [...up, curlUp] : up;
}

function watch(ms: number): Beat {
  return { kind: "watch", ms };
}

function go(state: KannaState, x: number, gait?: Gait): Beat {
  const ledge = ledgeOf(state);
  const to = ledge ? clamp(x, ledge.left, ledge.right) : x;
  const far = Math.abs(to - state.x) > STROLL * state.size;
  return { kind: "go", gait: gait ?? (far ? "run" : "walk"), x: to };
}

function leapTo(ledge: KannaLedge, x: number): Beat {
  return { kind: "leap", ledge: ledge.id, x: clamp(x, ledge.left, ledge.right) };
}

/** Start a script, unless something more important is still going on. */
function perform(state: KannaState, rank: Rank, plan: readonly Beat[]): KannaState {
  const airborne = state.held || state.leap !== null || state.falling !== null;
  if (rank < state.rank || airborne) return state;
  return { ...state, rank, plan, beat: null, speed: 0 };
}

function setAction(state: KannaState, action: KannaAction, now: number, rate = 1): KannaState {
  if (state.action === action && state.rate === rate) return state;
  return { ...state, action, actionAt: now, rate };
}

/** Which way her head turns for something at this point. */
function lookAt(state: KannaState, point: Point): KannaAction {
  const across = (point.x - state.x) * state.facing;
  const down = point.y - (state.y - state.size * 0.6);
  if (Math.abs(down) > Math.abs(across) * 0.9) return down < 0 ? "look-up" : "look-down";
  return across < 0 ? "look-left" : "look-right";
}

function distance(state: KannaState, point: Point): number {
  return Math.hypot(point.x - state.x, point.y - (state.y - state.size / 2)) / state.size;
}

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

// ── What she decides when nobody is asking anything of her ──────────────────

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
function canHunt(state: KannaState, ledge: KannaLedge, prey: Point): boolean {
  const { size } = state;
  const inReach = prey.x > ledge.left - size && prey.x < ledge.right + size;
  const low = prey.y > state.y - size * 3 && prey.y < state.y + size;
  return inReach && low && ledge.right - ledge.left > size * 2 && state.energy > 0.2;
}

/** Creep up, wiggle, pounce, and find out it was only a cursor. */
function hunt(state: KannaState, env: KannaEnv, ledge: KannaLedge): readonly Beat[] {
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

function decide(state: KannaState, env: KannaEnv, ledge: KannaLedge): readonly Beat[] {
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

// ── The body ────────────────────────────────────────────────────────────────

function land(state: KannaState, at: Point, now: number): KannaState {
  return { ...state, x: at.x, y: at.y, leap: null, falling: null, speed: 0, landedAt: now };
}

/** Let go of in the air, or the edge under her went away: down to the nearest one. */
function fall(state: KannaState): KannaState {
  const { x, y, size } = state;
  let under: KannaLedge | null = null;
  let least = FOREVER;
  for (const ledge of state.ledges) {
    const across = Math.abs(clamp(x, ledge.left, ledge.right) - x) * 1.5;
    const below = ledge.y >= y - size * 0.4 ? ledge.y - y : (y - ledge.y) * 6;
    if (across + below >= least) continue;
    least = across + below;
    under = ledge;
  }
  const loose = { ...state, leap: null, beat: null, speed: 0 };
  return under
    ? { ...loose, ledge: under.id, falling: 0 }
    : { ...loose, ledge: null, falling: null };
}

function moveBody(state: KannaState, seconds: number, now: number): KannaState {
  const { size, leap, beat } = state;

  if (leap) {
    const t = (now - leap.startedAt) / leap.ms;
    if (t >= 1) return land({ ...state, ledge: leap.ledge }, leap.to, now);
    const air = clamp((t - CROUCH) / (1 - CROUCH - SETTLE), 0, 1);
    const arc = leap.peak * 4 * air * (1 - air);
    return {
      ...state,
      x: leap.from.x + (leap.to.x - leap.from.x) * air,
      y: leap.from.y + (leap.to.y - leap.from.y) * air - arc,
    };
  }

  if (state.falling !== null) {
    const ledge = ledgeOf(state);
    if (!ledge) return state;
    const speed = state.falling + FALL_PULL * size * seconds;
    const inside = clamp(state.x, ledge.left, ledge.right);
    const y = state.y + speed * seconds;
    if (y >= ledge.y) return land(state, { x: inside, y: ledge.y }, now);
    const x = state.x + (inside - state.x) * Math.min(1, seconds * 14);
    return { ...state, x, y, falling: speed };
  }

  if (beat?.kind !== "go") return state;
  const gap = beat.x - state.x;
  const room = Math.abs(gap);
  const pull = PUSH_OFF * PACE[beat.gait] * size;
  const brake = Math.sqrt(2 * pull * room);
  const speed = Math.min(state.speed + pull * seconds, PACE[beat.gait] * size, brake);
  const step = Math.min(room, Math.max(speed, size * 0.1) * seconds);
  return {
    ...state,
    x: step === room ? beat.x : state.x + Math.sign(gap) * step,
    speed,
    travelled: state.travelled + step,
  };
}

function beatDone(state: KannaState, now: number): boolean {
  const { beat } = state;
  if (state.leap || state.falling !== null) return false;
  if (!beat || beat.kind === "leap") return true;
  if (beat.kind === "go") return beat.x === state.x;
  return now >= state.beatEnds;
}

function startLeap(state: KannaState, beat: Beat & { kind: "leap" }, now: number): KannaState {
  const target = ledgeOf(state, beat.ledge);
  if (!target) return { ...state, beat: null };
  const { size } = state;
  const from = { x: state.x, y: state.y };
  const to = { x: clamp(beat.x, target.left, target.right), y: target.y };
  const up = Math.max(0, from.y - to.y);
  const far = Math.hypot(to.x - from.x, to.y - from.y);
  const facing = Math.abs(to.x - from.x) < size * 0.2 ? state.facing : to.x < from.x ? -1 : 1;
  return {
    ...state,
    beat,
    facing,
    speed: 0,
    action: "pounce",
    actionAt: now,
    rate: 1,
    posture: "stand",
    curiosity: 0,
    leap: {
      from,
      to,
      ledge: target.id,
      // The arc rises from the straight line between the two edges, so it has
      // to clear half the climb before it clears anything else.
      peak: size * 0.45 + up * 0.5 + far * 0.06,
      startedAt: now,
      ms: 480 + (far / size) * 85,
    },
  };
}

function startBeat(state: KannaState, beat: Beat, env: KannaEnv): KannaState {
  const { now, clips } = env;
  switch (beat.kind) {
    case "act": {
      const rate = beat.rate ?? 1;
      const next = setAction({ ...state, beat, speed: 0 }, beat.action, now, rate);
      const posture = beat.action === "sit" && rate < 0 ? "stand" : postureFor(beat);
      const ms = beat.ms ?? clipMs(clips[beat.action]) / Math.abs(rate);
      return {
        ...next,
        posture: beat.action === "wake" && rate < 0 ? "lie" : posture,
        beatEnds: now + ms,
      };
    }
    case "watch":
      return { ...state, beat, posture: "sit", speed: 0, beatAt: now, beatEnds: now + beat.ms };
    case "go": {
      const facing = beat.x === state.x ? state.facing : beat.x < state.x ? -1 : 1;
      return setAction(
        { ...state, beat, facing, posture: "stand", speed: 0, travelled: 0 },
        beat.gait,
        now,
      );
    }
    case "leap":
      return startLeap(state, beat, now);
  }
}

function newWish(state: KannaState, env: KannaEnv, ledge: KannaLedge): KannaState {
  const plan = decide(state, env, ledge);
  const played = plan.some(
    (beat) => beat.kind === "leap" || (beat.kind === "go" && beat.gait === "run"),
  );
  const strolled = plan.some((beat) => beat.kind === "go");
  return {
    ...state,
    plan,
    beat: null,
    rank: state.news ? RANK.scene : RANK.idle,
    news: false,
    boredom: played ? 0 : state.boredom,
    curiosity: strolled ? state.curiosity * 0.4 : state.curiosity,
  };
}

/** Eyes first; if it stays behind her, the rest of her turns round. */
function followWithEyes(state: KannaState, now: number): KannaState {
  if (state.beat?.kind !== "watch" || !state.attention) return state;
  const look = lookAt(state, state.attention);
  if (look !== "look-left" || state.action !== "look-left" || now - state.actionAt < TURN_AFTER) {
    return setAction(state, look, now);
  }
  return {
    ...state,
    facing: state.facing === 1 ? -1 : 1,
    action: "look-right",
    actionAt: now,
    rate: 1,
  };
}

function advance(state: KannaState, env: KannaEnv): KannaState {
  let next = state;
  // A finished beat hands over to the next one in the same tick, so there is
  // never a frame where she is between two things.
  for (let guard = 0; guard < 4 && beatDone(next, env.now); guard++) {
    const ledge = ledgeOf(next);
    if (next.held || !ledge) return next;
    const [beat, ...plan] = next.plan;
    if (!beat) {
      next = newWish(next, env, ledge);
      continue;
    }
    const [first, ...then] = bridge(next, beat);
    next = first
      ? startBeat({ ...next, plan: [...then, beat, ...plan] }, first, env)
      : startBeat({ ...next, plan }, beat, env);
  }
  return followWithEyes(next, env.now);
}

function growNeeds(state: KannaState, seconds: number, env: KannaEnv): KannaState {
  const asleep = state.action === "sleep";
  const tiring = (state.speed > 0 ? 3 : 1) * (isLate(env.hour) ? 2 : 1);
  return {
    ...state,
    energy: clamp(state.energy + (asleep ? seconds / 100 : (-seconds * tiring) / 480), 0, 1),
    boredom: asleep ? 0 : clamp(state.boredom + seconds / 28, 0, 1),
    curiosity: asleep ? 0.3 : clamp(state.curiosity + seconds / 40, 0, 1),
  };
}

// ── What happens to her ─────────────────────────────────────────────────────

/** Someone is here again. She stretches, looks, and gets on with her day. */
function noticePerson(state: KannaState, now: number): KannaState {
  const alone = now - state.activeAt;
  const next = { ...state, activeAt: now };
  if (state.action !== "sleep" || state.scene === "watching") return next;
  if (state.energy < 0.45 && alone < NAP_AFTER) return next;
  return perform({ ...next, energy: Math.max(next.energy, 0.5) }, RANK.touch, [
    watch(1200),
    act("idle", 2 * SECOND),
  ]);
}

function onPointer(state: KannaState, x: number, y: number, env: KannaEnv): KannaState {
  const { now } = env;
  const point = { x, y, at: now };
  const last = state.pointer;
  const next = noticePerson({ ...state, pointer: point }, now);
  const near = distance(next, point);
  if (next.action === "sleep" || near > SIGHT) return next;

  const swept = last ? Math.hypot(x - last.x, y - last.y) / next.size : 0;
  const swift = last && now > last.at ? swept / ((now - last.at) / SECOND) : 0;
  if (swift > 45 && swept > 1.5 && near < 1.4 && now - next.startledAt > 25 * SECOND) {
    return perform({ ...next, startledAt: now, attention: point }, RANK.notice, [
      act("startled"),
      watch(1500),
    ]);
  }

  if (next.beat?.kind === "watch") {
    const kept = Math.min(now + 700, next.beatAt + STARE);
    return { ...next, attention: point, beatEnds: Math.max(next.beatEnds, kept) };
  }
  const seen = next.attention;
  const moved = seen ? Math.hypot(x - seen.x, y - seen.y) / next.size : FOREVER;
  const open = RESTING.has(next.action) || (next.action === "walk" && near < 4);
  if (!open || next.rank > RANK.idle || moved < 0.7) return next;
  const ledge = ledgeOf(next);
  if (ledge && canHunt(next, ledge, point) && env.random() < next.boredom) {
    return perform({ ...next, attention: point, boredom: 0 }, RANK.notice, hunt(next, env, ledge));
  }
  // The beat before she turns is what makes it noticing instead of tracking.
  return perform({ ...next, attention: point }, RANK.notice, [
    act(RESTING.has(next.action) ? next.action : "idle", between(env, 120, 380)),
    watch(1400),
    act("idle", between(env, 1, 3) * SECOND),
  ]);
}

function onFocus(state: KannaState, x: number, y: number, env: KannaEnv): KannaState {
  const next = { ...noticePerson(state, env.now), attention: { x, y, at: env.now } };
  if (next.action === "sleep" || next.rank > RANK.notice || next.scene !== "free") return next;
  const far = Math.abs(x - next.x) / next.size;
  const comes = far > 2.5 && next.energy > 0.2;
  return perform(next, RANK.notice, [
    act(RESTING.has(next.action) ? next.action : "idle", between(env, 150, 450)),
    watch(600),
    ...(comes ? [go(next, x)] : []),
    watch(1600),
    act("idle", between(env, 3, 6) * SECOND),
  ]);
}

/** She likes it where nice things happened to her. */
function likesItHere(state: KannaState): KannaMemory {
  const ledge = ledgeOf(state);
  if (!ledge) return state.memory;
  const at = clamp((state.x - ledge.left) / Math.max(1, ledge.right - ledge.left), 0, 1);
  return { ...state.memory, spot: { ledge: ledge.id, at } };
}

function onPet(state: KannaState, now: number): KannaState {
  const pets = state.memory.pets + 1;
  const next = {
    ...state,
    boredom: 0,
    activeAt: now,
    memory: { ...likesItHere(state), pets },
  };
  return perform(next, RANK.touch, [
    ...(state.posture === "lie" ? [quickWake] : []),
    act(pets % 7 === 0 ? "celebrate" : "happy"),
    act("idle", 3 * SECOND),
  ]);
}

function onScene(state: KannaState, scene: KannaScene, now: number): KannaState {
  if (scene === state.scene) return state;
  // Still trotting over with it when the picture comes up: she finishes the trip.
  const arriving = scene === "watching" && state.scene === "found";
  // A sulk is short, and it is hers. The next source can wait for it.
  const sulks = (beat: Beat | null) => beat?.kind === "act" && beat.action === "sad";
  const sulking = scene === "searching" && (sulks(state.beat) || state.plan.some(sulks));
  const next = { ...state, scene, news: !arriving, activeAt: now };
  if (arriving || scene === "free") return { ...next, news: false };
  if (sulking) return next;
  if (state.leap || state.falling !== null) return { ...next, plan: [] };
  return perform(next, RANK.scene, []);
}

function onWorld(state: KannaState, ledges: readonly KannaLedge[]): KannaState {
  const next = { ...state, ledges };
  if (state.ledge === null || state.held) return next;
  const ledge = ledgeOf(next);
  if (!ledge || (next.leap && !ledgeOf(next, next.leap.ledge))) {
    return fall({ ...next, plan: [], rank: RANK.idle });
  }
  if (next.leap || next.falling !== null) return next;
  // The edge moved with the page, and she was standing on it.
  const inside = (x: number) => clamp(x, ledge.left, ledge.right);
  const { beat } = next;
  return {
    ...next,
    x: inside(next.x),
    y: ledge.y,
    beat: beat?.kind === "go" ? { ...beat, x: inside(beat.x) } : beat,
  };
}

function onArrive(state: KannaState, id: string, x: number, now: number): KannaState {
  const ledge = ledgeOf(state, id);
  if (!ledge) return state;
  const away = state.memory.lastSeen > 0 ? now - state.memory.lastSeen : 0;
  const here = clamp(x, ledge.left, ledge.right);
  const facing = here > (ledge.left + ledge.right) / 2 ? -1 : 1;
  const placed: KannaState = {
    ...state,
    ledge: id,
    x: here,
    y: ledge.y,
    facing,
    leap: null,
    falling: null,
    held: false,
    rank: RANK.idle,
    activeAt: now,
    memory: { ...state.memory, lastSeen: now },
  };
  const greeting =
    away > MISSED_YOU
      ? [go(placed, here + facing * state.size * 3, "run"), act("celebrate"), act("happy")]
      : [act("tilt")];
  return perform(placed, RANK.touch, [
    act("peek"),
    leapTo(ledge, here),
    ...greeting,
    act("idle", 2 * SECOND),
  ]);
}

function onGrab(state: KannaState, now: number): KannaState {
  return {
    ...setAction(state, "startled", now),
    posture: "sit",
    held: true,
    leap: null,
    falling: null,
    beat: null,
    plan: [],
    rank: RANK.held,
    speed: 0,
    activeAt: now,
  };
}

function onDrop(state: KannaState, now: number): KannaState {
  if (!state.held) return state;
  const falling = fall({ ...state, held: false, rank: RANK.touch });
  return {
    ...falling,
    plan: [act("tilt"), act("idle", 3 * SECOND)],
    activeAt: now,
    memory: likesItHere(falling),
  };
}

function onCall(state: KannaState, now: number): KannaState {
  const next = { ...state, activeAt: now, energy: Math.max(state.energy, 0.6) };
  return perform(next, RANK.touch, [
    ...(state.pointer ? [go(state, state.pointer.x, "run")] : []),
    act("happy"),
    act("idle", 3 * SECOND),
  ]);
}

export function kannaStep(state: KannaState, event: KannaEvent, env: KannaEnv): KannaState {
  const { now } = env;
  switch (event.type) {
    case "tick": {
      const seconds = Math.max(0, (now - state.at) / SECOND);
      const grown = growNeeds({ ...state, at: now }, seconds, env);
      // A page or terminal that was put away hands back one huge gap. Her needs
      // take all of it; her feet do not.
      return advance(moveBody(grown, Math.min(seconds, 0.1), now), env);
    }
    case "world":
      return onWorld(state, event.ledges);
    case "arrive":
      return onArrive(state, event.ledge, event.x, now);
    case "pointer":
      return onPointer(state, event.x, event.y, env);
    case "focus":
      return onFocus(state, event.x, event.y, env);
    case "input":
      return noticePerson(state, now);
    case "pet":
      return onPet(state, now);
    case "grab":
      return onGrab(state, now);
    case "drag":
      return state.held ? { ...state, x: event.x, y: event.y, activeAt: now } : state;
    case "drop":
      return onDrop(state, now);
    case "scene":
      return onScene(state, event.scene, now);
    case "cheer":
      return perform({ ...state, activeAt: now, boredom: 0 }, RANK.touch, [
        act("celebrate"),
        act("happy"),
        act("idle", 3 * SECOND),
      ]);
    case "call":
      return onCall(state, now);
  }
}

function clipFrame(state: KannaState, env: KannaEnv): number {
  const { action, leap, beat } = state;
  const clip = env.clips[action];
  if (leap) {
    const t = clamp((env.now - leap.startedAt) / leap.ms, 0, 0.999);
    return Math.floor(t * clip.frames);
  }
  if (beat?.kind === "go" && beat.gait === action) {
    const cycles = state.travelled / (STRIDE[beat.gait] * state.size);
    return Math.floor(cycles * clip.frames) % clip.frames;
  }
  const seconds = Math.max(0, env.now - state.actionAt) / SECOND;
  const played = Math.floor(seconds * clip.fps * Math.abs(state.rate));
  const frame = clip.loop ? played % clip.frames : Math.min(played, clip.frames - 1);
  return state.rate < 0 ? clip.frames - 1 - frame : frame;
}

export function kannaView(state: KannaState, env: KannaEnv): KannaView {
  const { x, y, facing, action, rate } = state;
  const airborne = state.leap !== null || state.falling !== null || state.held;
  const moving = airborne || state.beat?.kind === "go";
  return { x, y, facing, action, frame: clipFrame(state, env), rate, moving };
}

/**
 * How long a host may sleep before she needs another tick: zero while she moves,
 * otherwise until her next decision. A host that can play a resting strip by
 * itself has nothing to do in between.
 */
export function kannaRestMs(state: KannaState, env: KannaEnv): number {
  if (kannaView(state, env).moving) return 0;
  if (state.ledge === null) return FOREVER;
  if (!state.beat) return 0;
  const left = Math.max(0, state.beatEnds - env.now);
  // Something behind her makes her turn round, so that is checked in between.
  return state.beat.kind === "watch" ? Math.min(left, TURN_AFTER) : left;
}
