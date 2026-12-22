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

export type KannaFrames = {
  /** Edge of one square frame, in pixels. */
  readonly frameSize: number;
  /** Where her feet are, in pixels from the top of a frame. */
  readonly baseline: number;
  readonly actions: KannaClips;
};

export function clipMs(clip: KannaClip): number {
  return (clip.frames / clip.fps) * 1000;
}
