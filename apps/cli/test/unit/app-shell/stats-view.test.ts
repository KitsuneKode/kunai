import { expect, test } from "bun:test";

import { buildStatsView } from "@/app-shell/stats-view";
import { StatsService } from "@/domain/lists/StatsService";
import { HistoryRepository, openKunaiDatabase, runMigrations } from "@kunai/storage";

function viewAfterHalfAnEpisode() {
  const db = openKunaiDatabase(":memory:");
  runMigrations(db, "data");
  const now = new Date();
  new HistoryRepository(db).upsertProgress({
    title: { id: "a", kind: "anime", title: "Frieren" },
    episode: { season: 1, episode: 1 },
    positionSeconds: 900,
    durationSeconds: 1_500,
    completed: false,
    watchedSeconds: 900,
    providerId: "anilight",
    updatedAt: now.toISOString(),
  });
  return buildStatsView({
    stats: new StatsService(db).getStats(99_999),
    tab: "overview",
    range: "all",
    kind: "all",
    space: { width: 112, rows: 40 },
    now,
  });
}

test("time spent on an unfinished episode shows in the year", () => {
  const view = viewAfterHalfAnEpisode();
  const cells = view.heatmap?.weeks.flatMap((week) => week.cells) ?? [];
  // Test runs have no color, so the amount shows as a shape.
  expect(cells.filter((cell) => cell.char.trim() !== "" && cell.char !== "·")).toHaveLength(1);
});

test("nothing finished is said in words, and a day is measured in time", () => {
  const view = viewAfterHalfAnEpisode();
  expect(view.heroLine).toBe("Nothing finished yet.");
  expect(view.facts).toContainEqual({ label: "On a day you watch", value: "15m" });
});
