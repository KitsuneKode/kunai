import { expect, test } from "bun:test";
import { join } from "node:path";

/**
 * "Today" on the calendar is the day on this machine's clock. A date without an
 * hour is that day here, not midnight in London the evening before, and half
 * past midnight already belongs to the new day.
 *
 * Each timezone runs in its own subprocess: setting `process.env.TZ` in-process
 * is not hermetic, because the runtime caches the zone for `Date`. It lives in
 * `test/integration` because `test:unit` runs `--parallel`, where blocking
 * spawns compete with the whole suite for the same cores.
 */
const MODEL = join(import.meta.dirname, "../../src/app-shell/lists/calendar-model.ts");
const LOCAL_DAY = join(import.meta.dirname, "../../src/domain/calendar/local-day.ts");

const ZONES = ["UTC", "Asia/Kolkata", "America/New_York", "Pacific/Auckland"];

/** Release dates as a schedule gives them; those without a zone are local time. */
const RELEASES = {
  "dated the day before": "2026-07-21",
  "dated today": "2026-07-22",
  "late tonight": "2026-07-22T23:30:00",
  "dated tomorrow": "2026-07-23",
} as const;

function daysFromToday(tz: string, now: string): Record<string, number | string> {
  const result = Bun.spawnSync({
    cmd: [
      "bun",
      "-e",
      `import { calendarEntries } from ${JSON.stringify(MODEL)};
       import { localDayKey } from ${JSON.stringify(LOCAL_DAY)};
       const now = new Date(${JSON.stringify(now)});
       const results = Object.entries(${JSON.stringify(RELEASES)}).map(([title, releaseAt]) => ({
         title,
         calendar: {
           titleId: title,
           title,
           contentKind: "anime",
           releaseAt,
           releasePrecision: releaseAt.includes("T") ? "timestamp" : "date",
         },
       }));
       const ties = { tieOf: () => undefined, watchedOf: () => false };
       const out = { today: localDayKey(now) };
       for (const entry of calendarEntries(results, ties, now.getTime())) {
         out[entry.item.title] = entry.day;
       }
       process.stdout.write(JSON.stringify(out));`,
    ],
    env: { ...process.env, TZ: tz },
    stdout: "pipe",
    stderr: "pipe",
  });
  if (result.exitCode !== 0) {
    throw new Error(`TZ=${tz} run failed: ${result.stderr.toString()}`);
  }
  // SAFETY: the script above prints exactly this shape.
  return JSON.parse(result.stdout.toString().trim()) as Record<string, number | string>;
}

for (const now of ["2026-07-22T00:30:00", "2026-07-22T23:00:00"]) {
  test(`at ${now.slice(11, 16)} the local day decides, in every timezone`, () => {
    for (const tz of ZONES) {
      expect(daysFromToday(tz, now), `TZ=${tz}`).toEqual({
        today: "2026-07-22",
        "dated the day before": -1,
        "dated today": 0,
        "late tonight": 0,
        "dated tomorrow": 1,
      });
    }
  });
}
