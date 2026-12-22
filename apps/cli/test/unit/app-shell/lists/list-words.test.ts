import { expect, test } from "bun:test";

import {
  dayGroup,
  daysBetween,
  episodeLabel,
  sizeLabel,
  whenLabel,
} from "@/app-shell/lists/list-words";

const NOW = new Date(2026, 4, 27, 0, 30).getTime();
const at = (days: number, hour = 23) => new Date(2026, 4, 27 + days, hour).toISOString();

test("an episode reads the same on every list", () => {
  expect(episodeLabel({ season: 2, episode: 4 })).toBe("S2 E4");
  expect(episodeLabel({ absoluteEpisode: 13 })).toBe("E13");
  expect(episodeLabel({ season: 3 })).toBe("S3");
  expect(episodeLabel({ contentType: "movie", season: 1, episode: 1 })).toBeUndefined();
});

test("yesterday means the day before, not twenty four hours ago", () => {
  // Half past midnight: an hour and a half ago was yesterday.
  expect(whenLabel(at(-1), NOW)).toBe("yesterday");
  expect(dayGroup(at(-1), NOW)).toBe("Yesterday");
  expect(dayGroup(at(0, 0), NOW)).toBe("Today");
  expect(whenLabel(at(-3), NOW)).toBe("Sunday");
  expect(dayGroup(at(-3), NOW)).toBe("This week");
  expect(dayGroup(at(-20), NOW)).toBe("Earlier this month");
  expect(dayGroup("not a date", NOW)).toBe("Earlier");
  expect(whenLabel(undefined, NOW)).toBe("");
  expect(daysBetween(NOW, Date.parse(at(1, 1)))).toBe(1);
});

test("sizes are short", () => {
  expect(sizeLabel(4.1 * 1024 ** 3)).toBe("4.1 GB");
  expect(sizeLabel(112 * 1024 ** 3)).toBe("112 GB");
  expect(sizeLabel(620 * 1024 ** 2)).toBe("620 MB");
  expect(sizeLabel(10)).toBe("1 MB");
});
