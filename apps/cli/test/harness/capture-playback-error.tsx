// Failure panels are static. Capture their recovery controls without a clock;
// a diff in __captures__ means the layout actually moved.
import { buildFailureView } from "@/app-shell/playback-failure-view";
import { ErrorShell } from "@/app-shell/root-status-shells";
import React from "react";

import { captureSurface } from "./render-capture";

export function playbackErrorNode() {
  return (
    <ErrorShell
      title="Frieren: Beyond Journey's End"
      view={buildFailureView({
        problem: null,
        message: "The stream did not start.",
        can: { retry: true, source: true, tracks: false },
      })}
      details={["AllManga: timed out"]}
      onResolve={() => {}}
      onRetry={() => {}}
      onProviders={() => {}}
    />
  );
}

if (import.meta.main) {
  process.env.KUNAI_REDUCED_MOTION = "1";
  await captureSurface("playback-error", playbackErrorNode());
  console.log("captured playback error panel");
  process.exit(0);
}
