import { expect, test } from "bun:test";

import { PROVIDER_ROSTER } from "@kunai/providers/roster";

import {
  checkRow,
  type CheckRow,
  FLOOR,
  floorProblems,
  formatCheck,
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
  expect(checkRow("movy", "series", { results: [{ ok: false, error: "HTTP 403\nbody" }] })).toEqual(
    {
      id: "movy",
      lane: "series",
      plays: false,
      problem: "HTTP 403",
    },
  );
  expect(checkRow("movy", "series", undefined).plays).toBe(false);
});

test("a resolved URL alone is not a playback result", () => {
  const report = { results: [{ ok: true, streamResolved: true, streamReachable: true }] };
  expect(checkRow("movy", "series", report).plays).toBe(false);
});

test("a slow partial decode is distinct from a player failure before the first frame", () => {
  const problem = (frames: number, exitCode: number | null) =>
    checkRow("movy", "series", {
      results: [{ ok: false, mpv: { ok: false, frames, exitCode, reason: "sensitive output" } }],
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

test("a healthy total does not hide a thin lane", () => {
  const rows = [
    ...Array.from({ length: 9 }, (_, at) => row(`s${at}`, "series", 1)),
    row("only-anime", "anime", 1),
    row("youtube", "youtube", 1),
  ];
  expect(floorProblems(rows)).toEqual(["Only 1 anime sources play; the floor is 4."]);
  expect(floorProblems([])).toHaveLength(4);
});

test("the roster ships more than the floor in every lane but YouTube, which has one source", () => {
  const count = (lane: CheckRow["lane"]) => PROVIDER_ROSTER.filter((e) => e.lane === lane).length;
  expect(count("series")).toBeGreaterThan(FLOOR.series);
  expect(count("anime")).toBeGreaterThan(FLOOR.anime);
  expect(count("youtube")).toBe(FLOOR.youtube);
});
