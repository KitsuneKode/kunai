"use client";

import type { CSSProperties } from "react";

import { stagePicture } from "./art";
import { useInView } from "./use-in-view";

/** Where each lane stops, as a share of the track. The winner is the third. */
const RUNS = [
  { reach: 0.38, ends: "No stream" },
  { reach: 0.71, ends: "Slower" },
  { reach: 1, ends: "Plays" },
  { reach: 0.55, ends: "Slower" },
] as const;

/**
 * Four sources leave together. One fails, one wins, and the winner's picture
 * opens. Served in its finished state, so it reads without script.
 */
export function Race({ sources }: { readonly sources: readonly string[] }) {
  const [ref, inView] = useInView<HTMLDivElement>({ once: true, threshold: 0.45 });
  return (
    <div className="stage-race" ref={ref} data-run={inView ? "" : undefined}>
      <ol>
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
      <div className="stage-race__screen">
        <img src={stagePicture("cedar", "wide")} alt="" loading="lazy" />
      </div>
    </div>
  );
}
