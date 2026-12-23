"use client";

import { useEffect, useRef, useState } from "react";

import { Art } from "./art";
import type { Term, TermTheme, TermTier } from "./term";

const NARROW = 620;
const fit = () => (innerWidth < NARROW ? { cols: 46, rows: 32 } : { cols: 120, rows: 36 });

/** Places in the app, in the order a first evening reaches them. */
const PLACES = [
  { id: "search", label: "Search", show: (term: Term) => term.go("search", { q: "moth" }) },
  { id: "play", label: "Play", show: (term: Term) => term.play("lantern", 1) },
  { id: "calendar", label: "Calendar", show: (term: Term) => term.go("calendar") },
  { id: "queue", label: "Up Next", show: (term: Term) => term.go("queue") },
  { id: "downloads", label: "Downloads", show: (term: Term) => term.go("down") },
  { id: "sync", label: "Sync", show: (term: Term) => term.go("sync") },
] as const;

const TIERS = [
  { id: "kitty", label: "Sharp (Kitty, Ghostty)" },
  { id: "cells", label: "Most terminals" },
  { id: "text", label: "Text only" },
] as const satisfies readonly { readonly id: TermTier; readonly label: string }[];

const THEMES = [
  { id: "sumi", label: "Dark" },
  { id: "paper", label: "Light" },
] as const satisfies readonly { readonly id: TermTheme; readonly label: string }[];

/** Screen readers hand every key to the drawn terminal, and `say` reads its screens out. */
const KEYS_ARE_ITS_OWN = { role: "application" } as const;

function Choice<Id extends string>({
  label,
  options,
  value,
  onChange,
}: {
  readonly label: string;
  readonly options: readonly { readonly id: Id; readonly label: string }[];
  readonly value: Id;
  readonly onChange: (id: Id) => void;
}) {
  return (
    <fieldset className="stage-choice">
      <legend>{label}</legend>
      {options.map((option) => (
        <button
          key={option.id}
          type="button"
          aria-pressed={value === option.id}
          onClick={() => onChange(option.id)}
        >
          {option.label}
        </button>
      ))}
    </fieldset>
  );
}

/**
 * Kunai, drawn in the page and ready for keys, a mouse or a thumb.
 *
 * Its code is fetched only as it nears the screen; until then a still prompt
 * holds the same space.
 */
export function PlayableTerminal() {
  const canvas = useRef<HTMLCanvasElement>(null);
  const term = useRef<Term | null>(null);
  /** What to show once it is here, for someone who asked before it was. */
  const look = useRef<((term: Term) => void) | null>(null);
  const [said, setSaid] = useState("");
  const [tier, setTier] = useState<TermTier>("kitty");
  const [theme, setTheme] = useState<TermTheme>("sumi");

  useEffect(() => {
    const element = canvas.current;
    if (!element) return;
    let gone = false;
    let release = () => {};
    const start = async () => {
      const [{ Term: TermClass }] = await Promise.all([import("./term"), document.fonts.ready]);
      if (gone) return;
      const made = new TermClass(element, {
        ...fit(),
        say: (text) => {
          if (document.activeElement === element) setSaid(text);
        },
      });
      term.current = made;
      release = Art.watch(() => made.fresh());
      made.first = "orbit";
      made.go("open");
      look.current?.(made);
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

    // The opening ends here, on a search for what was just chosen.
    const tried = (event: Event) => {
      const query = event instanceof CustomEvent ? String(event.detail) : "";
      look.current = (made) => {
        made.go("search", { q: query });
        made.canvas.focus({ preventScroll: true });
      };
      element.scrollIntoView({ block: "center" });
      if (term.current) look.current(term.current);
    };
    addEventListener("kunai:try", tried);

    let width = innerWidth;
    const resize = () => {
      if (innerWidth === width) return;
      width = innerWidth;
      term.current?.set(fit());
    };
    addEventListener("resize", resize);
    return () => {
      gone = true;
      near.disconnect();
      release();
      removeEventListener("resize", resize);
      removeEventListener("kunai:try", tried);
      term.current?.destroy();
      term.current = null;
    };
  }, []);

  useEffect(() => {
    term.current?.set({ tier, theme });
  }, [tier, theme]);

  const visit = (show: (term: Term) => void) => () => {
    if (!term.current) return;
    show(term.current);
    const { canvas: drawn } = term.current;
    drawn.focus({ preventScroll: true });
    drawn.scrollIntoView({ block: "nearest" });
  };

  return (
    <div className="stage-try">
      <fieldset className="stage-places" aria-label="Go to">
        {PLACES.map((place) => (
          <button key={place.id} type="button" onClick={visit(place.show)}>
            {place.label}
          </button>
        ))}
      </fieldset>
      <div className="stage-window" data-theme={theme}>
        <canvas
          ref={canvas}
          {...KEYS_ARE_ITS_OWN}
          aria-label="Playable preview of Kunai. Type to search, arrow keys to choose, Enter to play."
        />
      </div>
      <div className="stage-looks">
        <Choice label="Pictures" options={TIERS} value={tier} onChange={setTier} />
        <Choice label="Theme" options={THEMES} value={theme} onChange={setTheme} />
      </div>
      <div className="sr-only" aria-live="polite">
        {said}
      </div>
    </div>
  );
}
