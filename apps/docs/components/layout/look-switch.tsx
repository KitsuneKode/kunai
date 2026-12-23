"use client";

import { useSyncExternalStore } from "react";

const LOOKS = ["auto", "light", "dark"] as const;
type Look = (typeof LOOKS)[number];

const KEY = "kunai:look";

/** Runs before the first paint, so a chosen look never flashes the other one. */
export const LOOK_SCRIPT = `try{var l=localStorage.getItem("${KEY}");if(l==="light"||l==="dark")document.documentElement.dataset.look=l}catch(e){}`;

const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};
const read = (): Look => {
  const look = document.documentElement.dataset.look;
  return look === "light" || look === "dark" ? look : "auto";
};

function choose(look: Look) {
  const root = document.documentElement;
  if (look === "auto") delete root.dataset.look;
  else root.dataset.look = look;
  try {
    if (look === "auto") localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, look);
  } catch {
    // Storage can be blocked. The look still changes, for this visit.
  }
  for (const listener of listeners) listener();
}

export function LookSwitch() {
  const look = useSyncExternalStore<Look>(subscribe, read, () => "auto");
  return (
    <fieldset className="look" aria-label="Colors">
      {LOOKS.map((name) => (
        <button key={name} type="button" aria-pressed={look === name} onClick={() => choose(name)}>
          {{ auto: "Auto", light: "Light", dark: "Dark" }[name]}
        </button>
      ))}
    </fieldset>
  );
}
