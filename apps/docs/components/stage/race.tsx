"use client";

import type { CSSProperties, ReactNode } from "react";

import { stagePicture } from "./art";
import { Scene } from "./scene";
import { useInView } from "./use-in-view";

/** Where each lane stops, as a share of the track. The winner is the third. */
const RUNS = [
  { reach: 0.38, ends: "No stream" },
  { reach: 0.71, ends: "Slower" },
  { reach: 1, ends: "Plays" },
  { reach: 0.55, ends: "Slower" },
] as const;

/**
 * Four sources leave together. One fails, one wins, and the forest behind them
 * lights up. Served in its finished state, so it reads without script.
 */
export function Race({
  sources,
  children,
}: {
  readonly sources: readonly string[];
  readonly children: ReactNode;
}) {
  const [ref, inView] = useInView<HTMLOListElement>({ once: true, threshold: 0.45 });
  return (
    <section className="stage-race" aria-labelledby="race" data-run={inView ? "" : undefined}>
      <Scene
        className="stage-race__art"
        art={{ wide: stagePicture("cedar", "wide"), tall: stagePicture("cedar", "tall") }}
      />
      <div className="stage-in">
        {children}
        <ol ref={ref}>
          {RUNS.map((run, index) => (
            <li
              key={run.reach}
              data-end={run.ends === "Plays" ? "won" : run.ends === "No stream" ? "failed" : "late"}
              // SAFETY: a custom property is valid CSS; React's style type does not list them.
              style={{ "--reach": run.reach } as CSSProperties}
            >
              <span>{sources[index]}</span>
              <i />
              <b>{run.ends}</b>
            </li>
          ))}
        </ol>
        <p className="stage-fine">An example. The winner changes with the title and the day.</p>
      </div>
    </section>
  );
}
