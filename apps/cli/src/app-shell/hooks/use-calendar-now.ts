import { useEffect, useState } from "react";

/** How often the calendar looks at the clock again. */
export const CALENDAR_NOW_INTERVAL_MS = 60_000;

/** The time now, for rows that say "in 20 minutes". Ticks while the calendar is open. */
export function useCalendarNow(): number {
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), CALENDAR_NOW_INTERVAL_MS);
    return () => clearInterval(id);
  }, []);

  return now;
}
