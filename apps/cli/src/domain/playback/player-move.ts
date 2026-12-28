/** What a remote can ask of the player, whichever player it is. */
export type PlayerMove =
  | { readonly kind: "pause" }
  /** Seconds from here, back when negative. */
  | { readonly kind: "jump"; readonly by: number }
  | { readonly kind: "go"; readonly to: number }
  /** Percent, down when negative. */
  | { readonly kind: "volume"; readonly by: number }
  /** Exactly this loud, or only asks when left out. Leaves mute alone. */
  | { readonly kind: "level"; readonly volume?: number }
  /** One step faster or slower, or 0 for normal speed. */
  | { readonly kind: "speed"; readonly step: 1 | 0 | -1 }
  /** Paused or playing, whatever it was before. */
  | { readonly kind: "hold"; readonly paused: boolean }
  /** Exactly this speed. */
  | { readonly kind: "rate"; readonly rate: number };

/** What the player says after a move that has no picture of its own. */
export type PlayerLevels = {
  /** Percent. */
  readonly volume?: number;
  readonly speed?: number;
};

const SPEEDS = [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2, 2.5, 3] as const;

export function nextSpeed(now: number, step: 1 | 0 | -1): number {
  if (step === 0) return 1;
  const further = SPEEDS.filter((speed) => (step > 0 ? speed > now + 0.01 : speed < now - 0.01));
  return (step > 0 ? further[0] : further.at(-1)) ?? now;
}

/** Where a move lands, for the screen to show before the player has got there. */
export function aimOf(move: PlayerMove, position: number, duration: number): number | null {
  if (move.kind !== "jump" && move.kind !== "go") return null;
  const to = move.kind === "go" ? move.to : position + move.by;
  // The very end would finish the episode, which no one means by a jump.
  return Math.max(0, Math.min(to, Math.max(0, duration - 1)));
}

/** The words for a change you can hear but not see. */
export function levelWords({ volume, speed }: PlayerLevels): string | null {
  if (volume !== undefined) return `Volume ${Math.round(volume)}%`;
  if (speed !== undefined) return speed === 1 ? "Normal speed" : `${speed}× speed`;
  return null;
}
