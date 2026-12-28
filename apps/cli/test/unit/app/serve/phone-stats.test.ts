import { describe, expect, test } from "bun:test";

import { createPhoneAnswers } from "@/app/serve/phone-answers";
import { createPhoneStats, parseStatsRange } from "@/app/serve/phone-stats";

describe("phone-stats", () => {
  test("parses stats range safely", () => {
    expect(parseStatsRange("7d")).toBe("7d");
    expect(parseStatsRange("30d")).toBe("30d");
    expect(parseStatsRange("all")).toBe("all");
    expect(parseStatsRange("invalid")).toBe("30d");
  });

  test("returns hours, streak, and top shows from StatsService", () => {
    let seenWindow = 0;
    const stats = createPhoneStats({
      getStats: (windowDays = 30) => {
        seenWindow = windowDays;
        return {
          streakDays: 4,
          longestStreak: 11,
          totalEpisodes: 18,
          completedEpisodes: 18,
          completionRate: 0.9,
          seriesCompleted: 2,
          totalSeconds: 14_400,
          avgEpisodesPerDay: 2.5,
          activeDays: 7,
          mostActiveDay: "2026-12-28",
          typeBreakdown: {
            animeSeconds: 7200,
            seriesSeconds: 3600,
            movieSeconds: 3600,
            videoSeconds: 0,
          },
          providerBreakdown: [],
          hourOfDay: [],
          dailyKindMix: [],
          heatmap: [],
          topShows: [
            {
              titleId: "1",
              title: "Frieren",
              kind: "anime",
              episodeCount: 8,
              totalSeconds: 7200,
            },
          ],
          weeklyBuckets: [],
          genreBreakdown: [],
          genreAffinityNote: null,
        };
      },
    });

    const result = stats("7d");
    expect(seenWindow).toBe(7);
    expect(result.totalSeconds).toBe(14_400);
    expect(result.streakDays).toBe(4);
    expect(result.longestStreak).toBe(11);
    expect(result.topShows[0]?.title).toBe("Frieren");
  });

  test("GET /api/stats routes range parameter", async () => {
    let requestedRange = "";
    const answers = createPhoneAnswers({
      library: {} as never,
      playback: {} as never,
      shelf: {} as never,
      settings: { read: () => ({}) as never, change: async () => null },
      stats: (range) => {
        requestedRange = range;
        return {
          range,
          totalSeconds: 0,
          completedEpisodes: 0,
          seriesCompleted: 0,
          activeDays: 0,
          streakDays: 0,
          longestStreak: 0,
          mostActiveDay: null,
          typeBreakdown: { animeSeconds: 0, seriesSeconds: 0, movieSeconds: 0 },
          topShows: [],
        };
      },
    });

    const res = await answers(
      new Request("http://127.0.0.1:8486/api/stats?range=all"),
      {},
      "dev",
      new AbortController().signal,
    );
    expect(res.status).toBe(200);
    expect(requestedRange).toBe("all");
  });
});
