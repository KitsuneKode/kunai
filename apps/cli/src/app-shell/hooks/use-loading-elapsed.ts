import React from "react";

import { plainTimerAllowed } from "../plain-mode";

/**
 * The loading shell only changes at these elapsed seconds: the provider line
 * (2s), the elapsed timer and diagnostics (5s), the slow-source note (10s) and
 * the stall recovery prompt (20s). plain-mode-quietness.test.tsx walks every
 * second and fails if a new threshold is added without a mark here. In plain
 * mode the clock wakes only at these marks, then every 10s, so a screen reader is
 * not re-announced every second but every threshold still fires on time.
 */
const PLAIN_ELAPSED_MARKS = [2, 5, 10, 20] as const;

export function nextPlainElapsedMark(seconds: number): number {
  for (const mark of PLAIN_ELAPSED_MARKS) if (mark > seconds) return mark;
  return (Math.floor(seconds / 10) + 1) * 10;
}

export function useLoadingElapsed(active = true): number {
  const [elapsed, setElapsed] = React.useState(0);
  React.useEffect(() => {
    if (!active) return undefined;
    const start = Date.now();
    const secondsSinceStart = () => Math.floor((Date.now() - start) / 1000);
    if (plainTimerAllowed("decorative")) {
      const timer = setInterval(() => setElapsed(secondsSinceStart()), 1000);
      return () => clearInterval(timer);
    }
    // Plain mode: the clock is functional (the 20s stall prompt reads it), but
    // it only needs to advance at the marks the shell reacts to.
    let timer: ReturnType<typeof setTimeout> | undefined;
    const scheduleNext = (fromSeconds: number) => {
      const mark = nextPlainElapsedMark(fromSeconds);
      timer = setTimeout(
        () => {
          setElapsed(mark);
          scheduleNext(mark);
        },
        Math.max(0, start + mark * 1000 - Date.now()),
      );
    };
    scheduleNext(0);
    return () => {
      if (timer !== undefined) clearTimeout(timer);
    };
  }, [active]);
  return elapsed;
}
