import { ALL_TIME_STATS_WINDOW_DAYS, type StatsService } from "@/domain/lists/StatsService";

import type { PhoneStats, PhoneStatsRange } from "./phone-types";

const WINDOW_DAYS = {
  "7d": 7,
  "30d": 30,
  all: ALL_TIME_STATS_WINDOW_DAYS,
} as const satisfies Readonly<Record<PhoneStatsRange, number>>;

export function parseStatsRange(value: string | null | undefined): PhoneStatsRange {
  if (value === "7d" || value === "30d" || value === "all") return value;
  return "30d";
}

export function createPhoneStats(statsService: Pick<StatsService, "getStats">) {
  return function readStats(range: PhoneStatsRange): PhoneStats {
    const stats = statsService.getStats(WINDOW_DAYS[range]);
    return {
      range,
      totalSeconds: stats.totalSeconds,
      completedEpisodes: stats.completedEpisodes,
      seriesCompleted: stats.seriesCompleted,
      activeDays: stats.activeDays,
      streakDays: stats.streakDays,
      longestStreak: stats.longestStreak,
      mostActiveDay: stats.mostActiveDay,
      typeBreakdown: {
        animeSeconds: stats.typeBreakdown.animeSeconds,
        seriesSeconds: stats.typeBreakdown.seriesSeconds,
        movieSeconds: stats.typeBreakdown.movieSeconds,
      },
      topShows: stats.topShows.slice(0, 10).map((show) => ({
        titleId: show.titleId,
        title: show.title,
        kind: show.kind,
        episodeCount: show.episodeCount,
        totalSeconds: show.totalSeconds,
      })),
    };
  };
}
