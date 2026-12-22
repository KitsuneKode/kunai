import type { ProviderLane } from "@kunai/providers/roster";
import { isJsonNumber, isJsonObject, isJsonString, type JsonValue } from "@kunai/types";

export type CheckRow = {
  readonly id: string;
  readonly lane: ProviderLane;
  readonly plays: boolean;
  /** From asking the source to the first decoded frame. */
  readonly waitMs?: number;
  readonly problem?: string;
};

export const FLOOR = { total: 10, series: 4, anime: 4, youtube: 1 } as const;

/** Reads the one row of a single-source matrix report. */
export function checkRow(id: string, lane: ProviderLane, report: JsonValue | undefined): CheckRow {
  const row = isJsonObject(report) && Array.isArray(report.results) ? report.results[0] : undefined;
  if (!isJsonObject(row))
    return { id, lane, plays: false, problem: "the check itself did not run" };
  if (row.ok !== true) {
    const problem = isJsonString(row.error) ? row.error.split("\n")[0] : undefined;
    return { id, lane, plays: false, problem: problem ?? "no picture" };
  }
  const resolve = isJsonNumber(row.resolveDurationMs) ? row.resolveDurationMs : 0;
  const mpv = isJsonObject(row.mpv) ? row.mpv.timeToFirstFrameMs : undefined;
  return { id, lane, plays: true, waitMs: resolve + (isJsonNumber(mpv) ? mpv : 0) };
}

export function formatCheck(rows: readonly CheckRow[]): string {
  const sorted = [...rows].sort(
    (a, b) => Number(b.plays) - Number(a.plays) || (a.waitMs ?? 0) - (b.waitMs ?? 0),
  );
  const lines = sorted.map(({ id, lane, plays, waitMs, problem }) =>
    [
      plays ? "plays" : "fails",
      lane.padEnd(8),
      id.padEnd(14),
      plays ? `${((waitMs ?? 0) / 1_000).toFixed(1)} s` : problem,
    ].join("  "),
  );
  return [...lines, `${rows.filter((row) => row.plays).length} of ${rows.length} play`].join("\n");
}

export function floorProblems(rows: readonly CheckRow[]): readonly string[] {
  const playing = rows.filter((row) => row.plays);
  const problems: string[] = [];
  if (playing.length < FLOOR.total)
    problems.push(`Only ${playing.length} sources play; the floor is ${FLOOR.total}.`);
  for (const lane of ["series", "anime", "youtube"] as const) {
    const count = playing.filter((row) => row.lane === lane).length;
    if (count < FLOOR[lane])
      problems.push(`Only ${count} ${lane} sources play; the floor is ${FLOOR[lane]}.`);
  }
  return problems;
}
