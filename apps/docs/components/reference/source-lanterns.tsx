"use client";

import { Lantern } from "@/components/demo/lantern";
import { useInView } from "@/components/demo/use-in-view";
import type { SourceLantern } from "@/lib/provider-status";
import { type CSSProperties, type KeyboardEvent, useId, useState } from "react";

const STEP = new Map([
  ["ArrowRight", 1],
  ["ArrowDown", 1],
  ["ArrowLeft", -1],
  ["ArrowUp", -1],
]);

/**
 * One line of lanterns. Each lights after the time its source really took, the
 * moment the line comes into view. Served lit, so it reads without script.
 */
export function SourceLanterns({
  name,
  lanterns,
}: {
  readonly name: string;
  readonly lanterns: readonly SourceLantern[];
}) {
  const [ref, inView] = useInView<HTMLDivElement>({ once: true, threshold: 0.35 });
  const [at, setAt] = useState(0);
  const heading = useId();
  const panel = useId();
  const chosen = lanterns[at];

  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    const step = STEP.get(event.key);
    if (!step) return;
    event.preventDefault();
    const next = (at + step + lanterns.length) % lanterns.length;
    setAt(next);
    event.currentTarget.parentElement?.querySelectorAll("button")[next]?.focus();
  };

  return (
    <div className="source-group">
      <h2 id={heading}>{name}</h2>
      <div
        ref={ref}
        className="source-line"
        role="tablist"
        aria-labelledby={heading}
        data-run={inView ? "" : undefined}
      >
        {lanterns.map((lantern, index) => (
          <button
            key={lantern.id}
            type="button"
            role="tab"
            aria-selected={index === at}
            aria-controls={panel}
            tabIndex={index === at ? 0 : -1}
            data-light={lantern.light}
            // SAFETY: a custom property is valid CSS; React's style type does not list them.
            style={{ "--wait": `${lantern.seconds ?? 0}s`, "--n": index } as CSSProperties}
            onClick={() => setAt(index)}
            onKeyDown={onKeyDown}
          >
            <Lantern>
              {lantern.seconds === null ? null : <b>{lantern.seconds.toFixed(1)} s</b>}
            </Lantern>
            <span>{lantern.name}</span>
            <small>{lantern.said}</small>
          </button>
        ))}
      </div>
      {chosen ? (
        <div id={panel} className="source-told" role="tabpanel" aria-label={chosen.name}>
          <h3>{chosen.name}</h3>
          <p>{chosen.why ?? `${chosen.about}.`}</p>
          {chosen.has.length > 0 ? (
            <ul>
              {chosen.has.map((fact) => (
                <li key={fact}>{fact}</li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
