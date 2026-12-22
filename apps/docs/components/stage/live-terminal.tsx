"use client";

import { useEffect, useRef, useState } from "react";

import { Art } from "./art";
import type { Term, TermTier } from "./term";

const NARROW = 620;
const fit = (rows: number) => (innerWidth < NARROW ? { cols: 46, rows: 32 } : { cols: 120, rows });

let artwork: Promise<void> | undefined;
const redraws = new Set<() => void>();

/** One download for every terminal on the page, whenever the first one starts. */
function loadArtwork(onReady: () => void): () => void {
  redraws.add(onReady);
  artwork ??= Promise.resolve(
    Art.load(() => {
      for (const redraw of redraws) redraw();
    }),
  );
  return () => redraws.delete(onReady);
}

type StageTerminalProps = {
  readonly label: string;
  readonly rows: number;
  /** `playable` takes keys and pointers; `home` is one drawn screen. */
  readonly mode: "playable" | "home";
  readonly tier?: TermTier;
  readonly onReady?: (term: Term) => void;
  readonly onSay?: (text: string) => void;
};

/**
 * The drawn terminal. Its code is only fetched as it nears the screen, and
 * until then the server-rendered prompt behind it holds the same space.
 */
function StageTerminal({ label, rows, mode, tier = "kitty", onReady, onSay }: StageTerminalProps) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const term = useRef<Term | null>(null);
  const callbacks = useRef({ onReady, onSay });

  useEffect(() => {
    callbacks.current = { onReady, onSay };
  });

  useEffect(() => {
    const element = canvas.current;
    if (!element) return;
    let gone = false;
    let release = () => {};
    const start = async () => {
      const [{ Term: TermClass }] = await Promise.all([import("./term"), document.fonts.ready]);
      if (gone) return;
      const made = new TermClass(element, {
        ...fit(rows),
        tier,
        still: mode === "home",
        say: (text) => {
          if (document.activeElement === element) callbacks.current.onSay?.(text);
        },
      });
      term.current = made;
      release = loadArtwork(() => made.fresh());
      if (mode === "home") {
        Object.assign(made.s, { v: "home", row: 1, sel: 0 });
        made.draw();
      } else {
        made.first = "orbit";
        made.go("open");
        callbacks.current.onReady?.(made);
      }
      element.setAttribute("data-ready", "");
    };
    const near = new IntersectionObserver(
      ([entry]) => {
        if (!entry?.isIntersecting) return;
        near.disconnect();
        void start();
      },
      { rootMargin: "400px" },
    );
    near.observe(element);

    let width = innerWidth;
    const resize = () => {
      if (innerWidth === width) return;
      width = innerWidth;
      term.current?.set(fit(rows));
    };
    addEventListener("resize", resize);
    return () => {
      gone = true;
      near.disconnect();
      release();
      removeEventListener("resize", resize);
      term.current?.destroy();
      term.current = null;
    };
    // The tier is applied by the effect below, without starting over.
    // oxlint-disable-next-line react-hooks/exhaustive-deps, react/exhaustive-effect-dependencies
  }, [mode, rows]);

  useEffect(() => {
    term.current?.set({ tier });
  }, [tier]);

  return (
    <div className="stage-window" data-rows={rows}>
      <canvas
        ref={canvas}
        {...(mode === "playable" ? { role: "application" } : { role: "img" })}
        aria-label={label}
      />
    </div>
  );
}

export function PlayableTerminal() {
  const term = useRef<Term | null>(null);
  const [said, setSaid] = useState("");

  const run = (action: (term: Term) => void) => () => {
    if (!term.current) return;
    action(term.current);
    term.current.canvas.focus({ preventScroll: true });
  };

  return (
    <div data-sky-still="">
      <StageTerminal
        mode="playable"
        rows={36}
        label="Playable preview of the Kunai terminal. Type to search, arrow keys to choose, Enter to play."
        onReady={(made) => {
          term.current = made;
        }}
        onSay={setSaid}
      />
      <div className="stage-try">
        <span>Go on, type in it. Or</span>
        <button type="button" onClick={run((t) => t.go("search", { q: "moth" }))}>
          Search for “moth”
        </button>
        <button type="button" onClick={run((t) => t.play("lantern", 1))}>
          Press play
        </button>
        <span className="stage-try__note">A preview. Its titles are invented.</span>
      </div>
      <div className="sr-only" aria-live="polite">
        {said}
      </div>
    </div>
  );
}

const TIERS = [
  { id: "kitty", label: "Kitty, Ghostty" },
  { id: "cells", label: "Most terminals" },
  { id: "text", label: "Text only" },
] as const satisfies readonly { readonly id: TermTier; readonly label: string }[];

export function TerminalTiers() {
  const [tier, setTier] = useState<TermTier>("kitty");
  return (
    <>
      <fieldset className="stage-tiers" aria-label="Terminal picture support">
        {TIERS.map((entry) => (
          <button
            key={entry.id}
            type="button"
            aria-pressed={tier === entry.id}
            onClick={() => setTier(entry.id)}
          >
            {entry.label}
          </button>
        ))}
      </fieldset>
      <StageTerminal
        mode="home"
        rows={32}
        tier={tier}
        label={`The Kunai home screen in ${TIERS.find((entry) => entry.id === tier)?.label}`}
      />
    </>
  );
}
