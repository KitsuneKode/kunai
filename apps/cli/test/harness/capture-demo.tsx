// Example capture runner — `bun apps/cli/test/harness/capture-demo.tsx`.
// Agents copy this: import their surface, build realistic prop fixtures per
// state, and call captureSurface() to write before/after frames.
//
// Sweeps post-play across every state so layout/visibility regressions show up
// in test/__captures__/ at narrow + wide.

import { PostPlayShell } from "@/app-shell/post-play-shell";
import type { PostPlayShellProps } from "@/app-shell/post-play-shell";
import type { PlaybackRecommendationRailItem } from "@/app-shell/types";
import type { PostPlayState } from "@/domain/playback/post-play-state";
import React from "react";

import { captureSurface } from "./render-capture";

const recs: readonly PlaybackRecommendationRailItem[] = [
  { id: "1", title: "Frieren", type: "series", year: "2023", overview: "Slow-burn fantasy." },
  { id: "2", title: "Vinland Saga", type: "series", year: "2019" },
  { id: "3", title: "Heavenly Delusion", type: "series", year: "2023" },
];

const base: PostPlayShellProps = {
  title: "DR. STONE",
  episodeLabel: "Season 4, episode 7",
  nextEpisodeLabel: "S04 E32 — Challengers of Science",
  postPlayState: { kind: "mid-series" },
  recommendations: recs,
  totalEpisodes: 12,
  currentSeason: 4,
};

export const states: ReadonlyArray<readonly [string, Partial<PostPlayShellProps>]> = [
  ["mid-series", {}],
  ["stopped-early", { resumeLabel: "resume S04E07  ·  18:49" }],
  [
    "caught-up",
    { postPlayState: { kind: "caught-up", nextAirDate: "Thu 23:00" } as PostPlayState },
  ],
  [
    "season-finale",
    { postPlayState: { kind: "season-finale", hasNextSeason: true } as PostPlayState },
  ],
  ["series-complete", { postPlayState: { kind: "series-complete" } as PostPlayState }],
  ["movie", { episodeLabel: "", postPlayState: { kind: "mid-series" }, titleType: "movie" }],
  ["did-not-start", { postPlayState: { kind: "did-not-start" } as PostPlayState }],
];

export function postPlayFixtures(): ReadonlyArray<readonly [string, React.ReactElement]> {
  return states.map(([name, override]) => [
    `post-play.${name}`,
    <PostPlayShell key={name} {...base} {...override} />,
  ]);
}

async function captureAll(): Promise<void> {
  // The finish line is captured drawn, not on its way.
  process.env.KUNAI_REDUCED_MOTION = "1";
  for (const [name, node] of postPlayFixtures()) {
    await captureSurface(name, node);
  }
  console.log(`captured ${states.length} post-play states`);
}

if (import.meta.main) {
  await captureAll();
  process.exit(0);
}
