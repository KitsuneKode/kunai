import { afterEach, beforeEach, expect, test } from "bun:test";

import { buildStatsView } from "@/app-shell/stats-view";
import { StatsService } from "@/domain/lists/StatsService";
import { HistoryRepository, openKunaiDatabase, runMigrations } from "@kunai/storage";

// Amounts show as shapes there, whatever colors the run was started with.
let plainBefore: string | undefined;
beforeEach(() => {
  plainBefore = process.env.KUNAI_PLAIN;
  process.env.KUNAI_PLAIN = "1";
});
afterEach(() => {
  if (plainBefore === undefined) delete process.env.KUNAI_PLAIN;
  else process.env.KUNAI_PLAIN = plainBefore;
});

function viewAfter(positionSeconds: number, watchedSeconds: number, completed: boolean) {
  const db = openKunaiDatabase(":memory:");
  runMigrations(db, "data");
  const now = new Date();
  new HistoryRepository(db).upsertProgress({
    title: { id: "a", kind: "anime", title: "Frieren" },
    episode: { season: 1, episode: 1 },
    positionSeconds,
    durationSeconds: 1_500,
    completed,
    watchedSeconds,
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

const viewAfterHalfAnEpisode = () => viewAfter(900, 900, false);

test.each([
  ["time spent on an unfinished episode", 900, 900, false],
  ["an episode marked watched by hand", 1_500, 0, true],
] as const)("%s shows in the year", (_what, position, watched, completed) => {
  const view = viewAfter(position, watched, completed);
  const cells = view.heatmap?.weeks.flatMap((week) => week.cells) ?? [];
  expect(cells.filter((cell) => cell.char.trim() !== "" && cell.char !== "·")).toHaveLength(1);
});

test("nothing finished is said in words, and a day is measured in time", () => {
  const view = viewAfterHalfAnEpisode();
  expect(view.heroLine).toBe("Nothing finished yet.");
  expect(view.facts).toContainEqual({ label: "On a day you watch", value: "15m" });
});
