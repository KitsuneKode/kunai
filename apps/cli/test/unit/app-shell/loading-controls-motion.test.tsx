import { expect, test } from "bun:test";

import { LoadingShell } from "@/app-shell/loading-shell";
import { RootContentSuspension } from "@/app-shell/RootContentSuspension";

import { simulateTicks } from "../../harness/render-capture";

test.each(["waiting", "playing", "failure", "covered", "reduced"] as const)(
  "%s animates only an actual visible wait and honors motion preferences",
  (mode) => {
    const saved = {
      reduced: process.env.KUNAI_REDUCED_MOTION,
      noMotion: process.env.NO_MOTION,
      pet: process.env.KUNAI_PET,
    };
    delete process.env.NO_MOTION;
    process.env.KUNAI_REDUCED_MOTION = mode === "reduced" ? "1" : "0";
    process.env.KUNAI_PET = "off";
    try {
      const page = (
        <RootContentSuspension suspended={mode === "covered"}>
          <LoadingShell
            state={{
              title: "Motion fixture",
              operation: mode === "playing" ? "playing" : "resolving",
              failureClass: mode === "failure" ? "unknown" : undefined,
            }}
          />
        </RootContentSuspension>
      );
      const still = simulateTicks(page, { rounds: 0, columns: 100, rows: 40 });
      const report = simulateTicks(page, { rounds: 6, columns: 100, rows: 40 });
      // The wait moves by colour alone, which a colourless capture cannot tell
      // apart, so count redraws rather than differing frames.
      const redraws = report.commits - still.commits;
      if (mode === "waiting") expect(redraws).toBeGreaterThanOrEqual(6);
      else expect(redraws).toBe(0);
    } finally {
      for (const [key, value] of [
        ["KUNAI_REDUCED_MOTION", saved.reduced],
        ["NO_MOTION", saved.noMotion],
        ["KUNAI_PET", saved.pet],
      ] as const) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
    }
  },
);
