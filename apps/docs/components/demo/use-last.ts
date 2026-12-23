"use client";

import { useState } from "react";

/** The value before the newest one, so an old picture can stay up while the new one cuts in. */
export function useLast<T>(value: T): T {
  const [seen, setSeen] = useState({ now: value, before: value });
  if (seen.now === value) return seen.before;
  setSeen({ now: value, before: seen.now });
  return seen.now;
}
