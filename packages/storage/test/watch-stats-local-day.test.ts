import { expect, test } from "bun:test";

const SCRIPT = `
import { HistoryRepository, openKunaiDatabase, runMigrations, WatchStatsRepository } from "${import.meta.dir}/../src/index";
const db = openKunaiDatabase(":memory:");
runMigrations(db, "data");
new HistoryRepository(db).upsertProgress({
  title: { id: "a", kind: "series", title: "A" },
  episode: { season: 1, episode: 1 },
  positionSeconds: 1000,
  durationSeconds: 1000,
  completed: true,
  watchedSeconds: 1000,
  updatedAt: "2026-06-20T20:00:00.000Z",
});
const stats = new WatchStatsRepository(db, []);
const since = "2026-06-01T00:00:00.000Z";
console.log([
  stats.dailyActivitySince(since)[0].date,
  stats.dailyKindMixSince(since)[0].date,
  stats.hourOfDaySince(since)[0].hour,
  stats.streakDates()[0],
].join(" "));
`;

// SQLite reads the zone once per process, so each zone needs its own.
function statsIn(zone: string): string {
  const run = Bun.spawnSync([process.execPath, "-e", SCRIPT], {
    env: { ...process.env, TZ: zone },
  });
  expect(run.stderr.toString()).toBe("");
  return run.stdout.toString().trim();
}

// Windows has no TZ names to choose a zone with; it uses the system's.
test.skipIf(process.platform === "win32")("a day and an hour are the viewer's own", () => {
  expect(statsIn("Asia/Kolkata")).toBe("2026-06-21 2026-06-21 1 2026-06-21");
  expect(statsIn("America/New_York")).toBe("2026-06-20 2026-06-20 16 2026-06-20");
});
