// The remote's own memory: where a jump is heading, and what was just changed
//
// A player takes a moment to jump, longer on a slow stream. The screen moves
// at once and hands over when the player says it has arrived.

import {
  aimOf,
  levelWords,
  type PlayerLevels,
  type PlayerMove,
} from "@/domain/playback/player-move";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { useFlashMessage } from "../hooks/use-flash-message";

/** A player that has not arrived by now is not going to. */
const ARRIVE_MS = 6_000;
const CLOSE_ENOUGH_S = 4;

export type SendMove = (move: PlayerMove) => Promise<PlayerLevels | null>;

export type PlayerRemote = {
  readonly move: (move: PlayerMove) => void;
  readonly position: number | undefined;
  /** "Volume 70%", for a moment after it changed. */
  readonly said: string | null;
  /** Anything but 1 stays on screen. */
  readonly speed: number;
};

export function usePlayerRemote({
  send,
  position,
  duration,
}: {
  readonly send: SendMove | undefined;
  readonly position: number | undefined;
  readonly duration: number | undefined;
}): PlayerRemote | undefined {
  const [aim, setAim] = useState<number | null>(null);
  const [said, say] = useFlashMessage();
  const [speed, setSpeed] = useState(1);

  useEffect(() => {
    if (aim === null) return undefined;
    const timer = setTimeout(() => setAim(null), ARRIVE_MS);
    return () => clearTimeout(timer);
  }, [aim]);

  const arrived =
    aim !== null && position !== undefined && Math.abs(position - aim) < CLOSE_ENOUGH_S;
  if (arrived) setAim(null);
  const shown = aim ?? position;

  // Held keys arrive faster than frames, and each one counts from the last.
  const now = useRef({ shown, duration });
  useEffect(() => {
    now.current = { shown, duration };
  });

  const move = useCallback(
    (next: PlayerMove) => {
      if (!send) return;
      const { shown: from, duration: length } = now.current;
      const to = from === undefined || !length ? null : aimOf(next, from, length);
      if (to !== null) {
        now.current = { shown: to, duration: length };
        setAim(to);
      }
      const tell = async () => {
        const levels = await send(to === null ? next : { kind: "go", to });
        if (!levels) {
          setAim(null);
          return;
        }
        const words = levelWords(levels);
        if (words) say(words);
        if (levels.speed !== undefined) setSpeed(levels.speed);
      };
      void tell().catch(() => setAim(null));
    },
    [send, say],
  );

  return useMemo(
    () => (send ? { move, position: shown, said, speed } : undefined),
    [send, move, shown, said, speed],
  );
}
