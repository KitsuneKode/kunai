"use client";

import { Terminal, type SourceNames } from "@/components/demo/terminal";
import { useLast } from "@/components/demo/use-last";
import { current, isKind, start, step } from "@/lib/demo/machine";
import { type Kind, TITLES } from "@/lib/demo/titles";
import { type ReactNode, useEffect, useReducer } from "react";

import { SHOW_KIND } from "./events";

const OPEN_FILMS = new Intl.ListFormat("en-US").format(
  TITLES.filter((title) => title.open).map((title) => title.name),
);

/**
 * The first screen: the promise, the command and the program itself.
 *
 * The four words are switches. Whichever one is on paints the page and decides
 * what the terminal under it is showing, and the terminal can change it back.
 */
export function Hero({
  sources,
  children,
}: {
  readonly sources: SourceNames;
  readonly children: ReactNode;
}) {
  const [demo, send] = useReducer(step, "films", start);
  const { kind } = current(demo);
  const before = useLast(kind);

  useEffect(() => {
    document.documentElement.dataset.kind = kind;
    return () => {
      delete document.documentElement.dataset.kind;
    };
  }, [kind]);

  useEffect(() => {
    const show = (event: Event) => {
      const asked = event instanceof CustomEvent ? String(event.detail) : "";
      if (isKind(asked)) send({ type: "kind", kind: asked });
    };
    addEventListener(SHOW_KIND, show);
    return () => removeEventListener(SHOW_KIND, show);
  }, []);

  const word = (name: Kind, text: string, after = "") => (
    <span className="hero__turn">
      <button
        type="button"
        className="hero__word"
        aria-pressed={kind === name}
        onClick={() => send({ type: "kind", kind: name })}
      >
        {text}
      </button>
      {after}
    </span>
  );

  return (
    <section className="hero" data-kind={before}>
      <div
        key={kind}
        className="hero__paint"
        data-kind={kind}
        data-cut={before === kind ? undefined : ""}
      />
      <div className="hero__in" data-kind={kind}>
        <h1>
          Watch {word("films", "films", ",")} {word("series", "series", ",")}{" "}
          {word("anime", "anime")} and {word("youtube", "YouTube")} from your terminal
        </h1>
        {children}
        <Terminal demo={demo} send={send} sources={sources} />
        <p className="note">
          Nothing streams in this demo. {OPEN_FILMS} are Blender’s open films, CC BY. The other
          titles and the ratings are made up.
        </p>
      </div>
    </section>
  );
}
