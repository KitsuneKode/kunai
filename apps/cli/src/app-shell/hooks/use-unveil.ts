import { useEffect, useState } from "react";

import { reducedMotionEnabled } from "../motion-policy";

const STEP_MS = 35;

/**
 * How many rows of a page to show, one more every few hundredths of a second,
 * for a page that opens rarely enough to earn it. All of them at once when it is
 * off or motion is reduced. Hidden rows keep their place, so nothing moves.
 */
export function useUnveil(rows: number, on: boolean): number {
  const [shown, setShown] = useState(() => (on && !reducedMotionEnabled() ? 0 : rows));
  const waiting = on && !reducedMotionEnabled() && shown < rows;
  useEffect(() => {
    if (!waiting) return;
    const timer = setInterval(() => setShown((count) => count + 1), STEP_MS);
    return () => clearInterval(timer);
  }, [waiting]);
  return waiting ? shown : rows;
}
