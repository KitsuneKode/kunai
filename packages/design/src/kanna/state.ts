// What there is to know about her at one moment, and the beats she acts in.

import type { KannaAction, KannaClips } from "./contract";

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

/** Read back what a host kept as text. Anything that makes no sense is forgotten. */
export function parseKannaMemory(text: string): KannaMemory | undefined {
  const kept: Partial<KannaMemory> | null = JSON.parse(text);
  const { pets = Number.NaN, lastSeen = Number.NaN, spot = null } = kept ?? {};
  if (!Number.isFinite(pets) || !Number.isFinite(lastSeen)) return undefined;
  const liked = spot !== null && Number.isFinite(spot.at);
  return { pets, lastSeen, spot: liked ? { ledge: String(spot.ledge), at: spot.at } : null };
}

export type KannaEnv = {
  readonly now: number;
  /** 0 to 1, exclusive of 1. */
  readonly random: () => number;
  /** Local hour, 0 to 23. */
  readonly hour: number;
  readonly clips: KannaClips;
};

export type Point = { readonly x: number; readonly y: number };

export type Sighting = Point & { readonly at: number };

export type Gait = "walk" | "run" | "carry";

export type Posture = "stand" | "sit" | "lie";

export type Beat =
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

export type Leap = {
  readonly from: Point;
  readonly to: Point;
  readonly ledge: string;
  readonly peak: number;
  readonly startedAt: number;
  readonly ms: number;
};

/** Higher replaces lower; equal replaces too. */
export const RANK = { idle: 0, notice: 1, scene: 2, touch: 3, held: 4 } as const;

export type Rank = (typeof RANK)[keyof typeof RANK];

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

export const SECOND = 1000;
export const MINUTE = 60 * SECOND;
export const FOREVER = Number.POSITIVE_INFINITY;
/** Further than this and she runs. */
const STROLL = 2.6;
/** This long without you and she goes to sleep. */
export const NAP_AFTER = 75 * SECOND;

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

export const clamp = (value: number, low: number, high: number): number =>
  Math.min(Math.max(value, low), high);

export const isLate = (hour: number): boolean => hour >= 23 || hour < 6;

export const between = (env: KannaEnv, low: number, high: number): number =>
  low + env.random() * (high - low);

export function ledgeOf(state: KannaState, id = state.ledge): KannaLedge | undefined {
  return state.ledges.find((ledge) => ledge.id === id);
}

export function act(action: KannaAction, ms?: number): Beat {
  return ms === undefined ? { kind: "act", action } : { kind: "act", action, ms };
}

export function watch(ms: number): Beat {
  return { kind: "watch", ms };
}

export function go(state: KannaState, x: number, gait?: Gait): Beat {
  const ledge = ledgeOf(state);
  const to = ledge ? clamp(x, ledge.left, ledge.right) : x;
  const far = Math.abs(to - state.x) > STROLL * state.size;
  return { kind: "go", gait: gait ?? (far ? "run" : "walk"), x: to };
}

export function leapTo(ledge: KannaLedge, x: number): Beat {
  return { kind: "leap", ledge: ledge.id, x: clamp(x, ledge.left, ledge.right) };
}

export function distance(state: KannaState, point: Point): number {
  return Math.hypot(point.x - state.x, point.y - (state.y - state.size / 2)) / state.size;
}
