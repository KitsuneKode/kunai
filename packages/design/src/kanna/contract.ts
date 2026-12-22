// The drawing contract: which strips exist and how each one plays.
//
// The art ships as one strip per action, frames side by side, all facing right,
// described by a JSON file next to it. Both hosts read the same description.

export const KANNA_ACTIONS = [
  "idle",
  "walk",
  "run",
  "sit",
  "sleep",
  "wake",
  "look-up",
  "look-down",
  "look-left",
  "look-right",
  "tilt",
  "pounce",
  "happy",
  "carry",
  "sniff",
  "startled",
  "sad",
  "peek",
  "yawn",
  "bat",
  "celebrate",
] as const;

export type KannaAction = (typeof KANNA_ACTIONS)[number];

export type KannaClip = {
  readonly frames: number;
  readonly fps: number;
  readonly loop: boolean;
};

export type KannaClips = Readonly<Record<KannaAction, KannaClip>>;

export function clipMs(clip: KannaClip): number {
  return (clip.frames / clip.fps) * 1000;
}

/** What to draw while an action has no strip of its own. */
const STAND_IN: Readonly<Record<KannaAction, KannaAction>> = {
  idle: "idle",
  walk: "walk",
  run: "walk",
  sit: "idle",
  sleep: "sleep",
  wake: "idle",
  "look-up": "idle",
  "look-down": "idle",
  "look-left": "idle",
  "look-right": "idle",
  tilt: "idle",
  pounce: "walk",
  happy: "happy",
  carry: "walk",
  sniff: "walk",
  startled: "idle",
  sad: "idle",
  peek: "idle",
  yawn: "idle",
  bat: "happy",
  celebrate: "happy",
};

export type KannaArt = {
  readonly frameSize: number;
  readonly baseline: number;
  readonly clips: KannaClips;
  /** The strip that draws an action. */
  readonly strip: (action: KannaAction) => KannaAction;
};

export function kannaArt(frames: {
  readonly frameSize: number;
  readonly baseline: number;
  readonly actions: Partial<Record<KannaAction, KannaClip>>;
}): KannaArt {
  const strip = (action: KannaAction) => (frames.actions[action] ? action : STAND_IN[action]);
  const still: KannaClip = { frames: 1, fps: 1, loop: true };
  // SAFETY: built from the full list of actions, so every key is present.
  const clips = Object.fromEntries(
    KANNA_ACTIONS.map((action) => [action, frames.actions[strip(action)] ?? still]),
  ) as KannaClips;
  return { frameSize: frames.frameSize, baseline: frames.baseline, clips, strip };
}
