"use client";

import { Lantern } from "@/components/demo/lantern";
import { useState } from "react";

/**
 * Five real sources on a line, and a visitor who can blow them out.
 *
 * It is the whole idea in one toy: when the source you are watching goes dark,
 * Kunai is already on the next one that still answers.
 */
export function SourceLine({ sources }: { readonly sources: readonly string[] }) {
  const [out, setOut] = useState<readonly string[]>([]);
  const playing = sources.find((name) => !out.includes(name));
  const lastOut = out.at(-1);

  const toggle = (name: string) =>
    setOut(out.includes(name) ? out.filter((other) => other !== name) : [...out, name]);

  return (
    <div className="lamps">
      <div className="lamps__cord">
        {sources.map((name) => {
          const dark = out.includes(name);
          return (
            <button
              key={name}
              type="button"
              aria-pressed={dark}
              aria-label={dark ? `Light ${name}` : `Blow out ${name}`}
              data-light={dark ? "out" : name === playing ? "lit" : "low"}
              onClick={() => toggle(name)}
            >
              <Lantern />
              <span>{name}</span>
            </button>
          );
        })}
      </div>
      <p className="lamps__said" aria-live="polite">
        {playing ? (
          <>
            {lastOut ? `${lastOut} stopped. ` : ""}
            <strong>Playing from {playing}</strong>
          </>
        ) : (
          <>
            <strong>Nothing answers.</strong> It happens. Kunai says so, and tells you what to try.
          </>
        )}
      </p>
      {out.length > 0 ? (
        <button type="button" className="button button--line" onClick={() => setOut([])}>
          Light them again
        </button>
      ) : (
        <p className="lamps__hint">Click a lantern to blow it out.</p>
      )}
    </div>
  );
}
