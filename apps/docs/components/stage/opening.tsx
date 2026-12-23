"use client";

import { homeOpening } from "@/lib/home-content";
import { useCallback, useState, type ComponentType } from "react";

import type { OpeningShowProps } from "./opening-show";

const fetchShow = () => import("./opening-show");
/** Nothing is fetched until someone reaches for the button. */
const warm = () => void fetchShow().then((show) => show.warmUp());

function makeContext(): AudioContext | null {
  try {
    return new AudioContext({ latencyHint: "interactive" });
  } catch {
    return null;
  }
}

/**
 * The first minute of Kunai, on the page: the film the app opens with, the
 * question it asks, and the command. It only ever starts from a press, which is
 * also what lets a browser play its sound.
 */
export function Opening() {
  const [Show, setShow] = useState<ComponentType<OpeningShowProps> | null>(null);
  const [context, setContext] = useState<AudioContext | null>(null);

  const open = () => {
    // Inside the press, before anything is waited for: later, it would be silent.
    setContext(makeContext());
    void fetchShow().then((show) => {
      setShow(() => show.OpeningShow);
      return undefined;
    });
  };
  const close = useCallback(() => setShow(null), []);

  return (
    <>
      <button
        type="button"
        className="stage-opening-button"
        onClick={open}
        onPointerEnter={warm}
        onFocus={warm}
      >
        <img src="/stage/kanna-moon.webp" alt="" width={112} height={112} />
        {homeOpening.button}
      </button>
      {Show ? <Show context={context} onClose={close} /> : null}
    </>
  );
}
