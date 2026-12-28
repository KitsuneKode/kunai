import { expect, test } from "bun:test";

import { PROVIDER_ROSTER } from "@kunai/providers/roster";

import {
  checkRow,
  type CheckRow,
  FLOOR,
  floorProblems,
  formatCheck,
  sweepScores,
} from "../../live/provider-check-report";

const row = (id: string, lane: CheckRow["lane"], waitMs?: number): CheckRow => ({
  id,
  lane,
  plays: waitMs !== undefined,
  waitMs,
  problem: waitMs === undefined ? "HTTP 403" : undefined,
});

test("a source plays only when the report says so; the wait runs to the first frame", () => {
  const report = {
    results: [
      {
        provider: "movy",
        ok: true,
        resolveDurationMs: 3_000,
        prepareDurationMs: 500,
        mpv: { ok: true, frames: 30, timeToFirstFrameMs: 700 },
      },
    ],
  };
  expect(checkRow("movy", "series", report)).toEqual({
    id: "movy",
    lane: "series",
    plays: true,
    waitMs: 4_200,
  });
  expect(
    checkRow("movy", "series", {
      results: [{ provider: "movy", ok: false, error: "HTTP 403\nbody" }],
    }),
  ).toEqual({
    id: "movy",
    lane: "series",
    plays: false,
    problem: "HTTP 403",
  });
  expect(checkRow("movy", "series", undefined).plays).toBe(false);
  expect(checkRow("different", "series", report).plays).toBe(false);
  expect(
    checkRow("movy", "series", { results: [{ ...report.results[0], skipped: true }] }).plays,
  ).toBe(false);
});

test("a resolved URL alone is not a playback result", () => {
  const report = {
    results: [{ provider: "movy", ok: true, streamResolved: true, streamReachable: true }],
  };
  expect(checkRow("movy", "series", report).plays).toBe(false);
});

test("a slow partial decode is distinct from a player failure before the first frame", () => {
  const problem = (frames: number, exitCode: number | null) =>
    checkRow("movy", "series", {
      results: [
        {
          provider: "movy",
          ok: false,
          mpv: { ok: false, frames, exitCode, reason: "sensitive output" },
        },
      ],
    }).problem;
  expect(problem(9, null)).toBe("mpv timed out after 9 frames");
  expect(problem(0, 2)).toBe("mpv exited with code 2 before the first frame");
  expect(problem(1, 0)).toBe("mpv ended early after 1 frame");
});

test("working sources lead, fastest first", () => {
  const text = formatCheck([
    row("a", "anime"),
    row("b", "series", 9_000),
    row("c", "series", 2_000),
  ]);
  expect(text.split("\n").map((line) => line.split(/\s+/)[2])).toEqual(["c", "b", "a", "3"]);
  expect(text).toEndWith("2 of 3 play");
});

test("ten distinct sources in each lane are required, plus YouTube", () => {
  const films = Array.from({ length: 10 }, (_, n) => row("film" + n, "series", 1));
  const anime = Array.from({ length: 10 }, (_, n) => row("anime" + n, "anime", 1));
  const youtube = row("youtube", "youtube", 1);
  expect(floorProblems([...films, ...anime, youtube])).toEqual([]);
  expect(floorProblems([...films, ...anime.slice(1), anime[1]!, youtube])).toEqual([
    "Only 9 anime sources play. Need 10.",
  ]);
  expect(
    floorProblems([
      ...films.slice(1),
      row("film0", "series"),
      ...anime,
      row("more", "anime", 1),
      youtube,
    ]),
  ).toEqual(["Only 9 series sources play. Need 10."]);
  expect(floorProblems([...films, ...anime])).toHaveLength(1);
  expect(floorProblems([])).toHaveLength(3);
  expect(floorProblems(films, ["series"])).toEqual([]);
  expect(floorProblems(films, ["anime"])).toHaveLength(1);
});

test("the roster ships more than the floor in every lane but YouTube, which has one source", () => {
  const count = (lane: CheckRow["lane"]) => PROVIDER_ROSTER.filter((e) => e.lane === lane).length;
  expect(count("series")).toBeGreaterThan(FLOOR.series);
  expect(count("anime")).toBeGreaterThan(FLOOR.anime);
  expect(count("youtube")).toBe(FLOOR.youtube);
});

test("sweep grades every scheduled title, including missing, duplicate and slow answers", () => {
  const titles = Array.from({ length: 12 }, (_, i) => ({
    name: "title" + i,
    type: i < 6 ? ("movie" as const) : ("series" as const),
  }));
  const results = titles.map(({ name }) => ({
    source: "one",
    title: name,
    plays: true,
    waitMs: 2000,
  }));
  const grade = (lane: "anime" | "series", answers: typeof results) =>
    sweepScores(lane, ["one", "one"], titles, answers, 36000);
  const mixed = results.filter((_, i) => i !== 0 && i !== 11);
  expect(grade("series", mixed)).toEqual([{ id: "one", starts: 10, qualified: true }]);
  const uneven = results.slice(2);
  expect(grade("series", uneven)[0]?.qualified).toBe(false);
  expect(grade("anime", uneven)[0]?.qualified).toBe(true);
  expect(
    grade("anime", [...uneven.slice(1), uneven[1]!, { ...uneven[0]!, waitMs: 36001 }]),
  ).toEqual([{ id: "one", starts: 9, qualified: false }]);
  expect(
    grade("series", [
      results[0]!,
      { ...results[1]!, plays: false },
      { ...results[2]!, source: "other" },
    ]),
  ).toEqual([{ id: "one", starts: 1, qualified: false }]);
  expect(grade("anime", [])).toEqual([{ id: "one", starts: 0, qualified: false }]);
});
