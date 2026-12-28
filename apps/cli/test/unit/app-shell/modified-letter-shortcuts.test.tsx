import { describe, expect, test } from "bun:test";

import { isSettingsCancelKey } from "@/app-shell/settings/SettingsShell";
import { ShareQrShell } from "@/app-shell/share-qr-shell";
import { StatsShell } from "@/app-shell/stats-shell";
import { StatsFormatter } from "@/domain/lists/StatsFormatter";
import type { StatsService, WatchStats } from "@/domain/lists/StatsService";
import React, { act } from "react";

import { render, stripAnsi } from "../../harness/render-capture";
import { testDouble } from "../../harness/test-double";

const EMPTY_STATS: WatchStats = {
  streakDays: 0,
  longestStreak: 0,
  totalEpisodes: 0,
  completedEpisodes: 0,
  completionRate: 0,
  seriesCompleted: 0,
  totalSeconds: 0,
  avgEpisodesPerDay: 0,
  activeDays: 0,
  mostActiveDay: null,
  typeBreakdown: { animeSeconds: 0, seriesSeconds: 0, movieSeconds: 0, videoSeconds: 0 },
  providerBreakdown: [],
  hourOfDay: [],
  dailyKindMix: [],
  heatmap: [],
  topShows: [],
  weeklyBuckets: [],
  genreBreakdown: [],
  genreAffinityNote: null,
};

const fakeStatsService = testDouble<StatsService>({
  getStats: () => EMPTY_STATS,
  fetchGenreBreakdown: async () => ({ genres: [], resolvedTitles: 0 }),
  applyGenreBreakdown: (stats: WatchStats) => stats,
});

describe("unmodified letter shortcuts ignore Ctrl and Meta", () => {
  test("ShareQrShell ignores Ctrl+Q and Meta+Q but backs out on plain q", async () => {
    let backs = 0;
    const handle = render(
      <ShareQrShell
        copied
        title="Dune"
        url="https://example.com/share/dune"
        shortCode="dune"
        onBack={() => {
          backs += 1;
        }}
      />,
      { columns: 100, rows: 40 },
    );
    try {
      await act(async () => {
        handle.stdin.enqueue("\x11"); // Ctrl+Q
        handle.stdin.enqueue("\x1bq"); // Meta+Q
      });
      expect(backs).toBe(0);

      await act(async () => {
        handle.stdin.enqueue("q");
      });
      expect(backs).toBe(1);
    } finally {
      handle.unmount();
    }
  });

  test("StatsShell ignores Ctrl/Meta letter chords but responds to plain keys", async () => {
    let backs = 0;
    const handle = render(
      <StatsShell
        statsService={fakeStatsService}
        statsFormatter={new StatsFormatter()}
        exportDir="/tmp/unused-stats-export"
        onBack={() => {
          backs += 1;
        }}
      />,
      { columns: 120, rows: 40 },
    );
    try {
      const initialFrame = stripAnsi(handle.lastFrame() ?? "");
      await act(async () => {
        handle.stdin.enqueue("\x11"); // Ctrl+Q
        handle.stdin.enqueue("\x1bq"); // Meta+Q
        handle.stdin.enqueue("\x12"); // Ctrl+R
        handle.stdin.enqueue("\x1br"); // Meta+R
      });
      expect(backs).toBe(0);
      expect(stripAnsi(handle.lastFrame() ?? "")).toBe(initialFrame);

      await act(async () => {
        handle.stdin.enqueue("q");
      });
      expect(backs).toBe(1);
    } finally {
      handle.unmount();
    }
  });

  test("isSettingsCancelKey rejects Ctrl+Q and Meta+Q while accepting Escape and plain q", () => {
    expect(isSettingsCancelKey("q", { ctrl: true })).toBe(false);
    expect(isSettingsCancelKey("Q", { ctrl: true })).toBe(false);
    expect(isSettingsCancelKey("q", { meta: true })).toBe(false);
    expect(isSettingsCancelKey("q", {})).toBe(true);
    expect(isSettingsCancelKey("Q", {})).toBe(true);
    expect(isSettingsCancelKey("", { escape: true })).toBe(true);
  });
});
