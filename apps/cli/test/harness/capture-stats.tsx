import { useStagePageSpace } from "@/app-shell/stage/stage-page";
import { StatsBody } from "@/app-shell/stats-shell";
import { buildStatsView } from "@/app-shell/stats-view";
import { localDayKey } from "@/domain/calendar/local-day";
import type { WatchStats } from "@/domain/lists/StatsService";
import React from "react";

import { captureSurface } from "./render-capture";

/** A fixed day, so the year grid never moves under the committed captures. */
const NOW = new Date("2026-06-15T12:00:00");

const sampleStats: WatchStats = {
  streakDays: 2,
  longestStreak: 30,
  totalEpisodes: 382,
  completedEpisodes: 382,
  completionRate: 0.91,
  seriesCompleted: 12,
  totalSeconds: 520_980,
  avgEpisodesPerDay: 3.1,
  activeDays: 75,
  mostActiveDay: "2026-05-16",
  typeBreakdown: {
    animeSeconds: 280_000,
    seriesSeconds: 160_000,
    movieSeconds: 80_980,
    videoSeconds: 0,
  },
  providerBreakdown: [{ providerId: "allanime", episodeCount: 200, totalSeconds: 300_000 }],
  hourOfDay: [{ hour: 21, episodeCount: 40, totalSeconds: 50_000 }],
  dailyKindMix: [],
  heatmap: Array.from({ length: 120 }, (_, i) => ({
    date: localDayKey(new Date(NOW.getTime() - i * 86_400_000)),
    watchedCount: i % 3 === 0 ? 2 : 0,
    totalSeconds: i % 3 === 0 ? 3600 : 0,
  })),
  topShows: [
    {
      titleId: "1",
      title: "MARRIAGETOXIN",
      kind: "anime",
      episodeCount: 24,
      totalSeconds: 28_800,
    },
  ],
  weeklyBuckets: [],
  genreBreakdown: [
    { genreId: 16, label: "Animation", totalSeconds: 180_000 },
    { genreId: 18, label: "Drama", totalSeconds: 90_000 },
  ],
  genreAffinityNote: null,
};

function StatsCapture({ tab }: { readonly tab: "overview" | "insights" }) {
  const space = useStagePageSpace(true);
  const range = tab === "overview" ? "all" : "30d";
  const view = buildStatsView({ stats: sampleStats, tab, range, kind: "all", space, now: NOW });
  return <StatsBody view={view} space={space} />;
}

export function statsFixtures(): ReadonlyArray<readonly [string, React.ReactElement]> {
  return [
    ["stats-overview", <StatsCapture key="overview" tab="overview" />],
    ["stats-insights", <StatsCapture key="insights" tab="insights" />],
  ];
}

if (import.meta.main) {
  for (const [name, node] of statsFixtures()) {
    await captureSurface(name, node);
  }
  console.log("captured stats surfaces");
  process.exit(0);
}
