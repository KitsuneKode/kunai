import type { ProviderLane } from "@kunai/providers/roster";
import { isJsonNumber, isJsonObject, isJsonString, type JsonValue } from "@kunai/types";

import { strongestSmokeEvidence } from "./provider-matrix-report";

export type CheckRow = {
  readonly id: string;
  readonly lane: ProviderLane;
  readonly plays: boolean;
  /** From asking the source to the first decoded frame. */
  readonly waitMs?: number;
  readonly problem?: string;
};

export const FLOOR = { series: 10, anime: 10, youtube: 1 } as const;

/** Report progress without printing decoder output, which can contain stream URLs. */
function playbackProblem(mpv: JsonValue | undefined): string {
  if (!isJsonObject(mpv)) return "no playback evidence";
  if (mpv.reason === "mpv missing on PATH") return mpv.reason;
  const { frames, exitCode } = mpv;
  if (!isJsonNumber(frames) || !Number.isSafeInteger(frames) || frames < 0)
    return "no playback evidence";
  const progress =
    frames === 0 ? "before the first frame" : `after ${frames} frame${frames === 1 ? "" : "s"}`;
  if (exitCode === null) return `mpv timed out ${progress}`;
  if (exitCode === 0 && mpv.ok === false) return `mpv ended early ${progress}`;
  if (isJsonNumber(exitCode) && exitCode !== 0)
    return `mpv exited with code ${exitCode} ${progress}`;
  return "playback check failed";
}

/** Reads the one row of a single-source matrix report. */
export function checkRow(id: string, lane: ProviderLane, report: JsonValue | undefined): CheckRow {
  const row = isJsonObject(report) && Array.isArray(report.results) ? report.results[0] : undefined;
  if (!isJsonObject(row) || row.provider !== id || row.skipped === true)
    return { id, lane, plays: false, problem: "the check itself did not run" };
  if (row.ok !== true || strongestSmokeEvidence(row) !== "playback") {
    const problem = isJsonString(row.error) ? row.error.split("\n")[0] : undefined;
    return { id, lane, plays: false, problem: problem ?? playbackProblem(row.mpv) };
  }
  const resolve = isJsonNumber(row.resolveDurationMs) ? row.resolveDurationMs : 0;
  const prepare = isJsonNumber(row.prepareDurationMs) ? row.prepareDurationMs : 0;
  const mpv = isJsonObject(row.mpv) ? row.mpv.timeToFirstFrameMs : undefined;
  return { id, lane, plays: true, waitMs: resolve + prepare + (isJsonNumber(mpv) ? mpv : 0) };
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

export function floorProblems(
  rows: readonly CheckRow[],
  lanes: readonly ProviderLane[] = ["series", "anime", "youtube"],
): readonly string[] {
  const playing = rows.filter((row) => row.plays);
  const problems: string[] = [];
  for (const lane of lanes) {
    const count = new Set(playing.filter((row) => row.lane === lane).map((row) => row.id)).size;
    if (count < FLOOR[lane])
      problems.push(`Only ${count} ${lane} sources play. Need ${FLOOR[lane]}.`);
  }
  return problems;
}

/** A complete sweep uses 6 films, 6 TV episodes and 12 anime titles.
 * Missing results stay in the denominator even if a worker exits early. */
export function sweepScores(
  lane: "series" | "anime",
  sources: readonly string[],
  titles: readonly { readonly name: string; readonly type: string }[],
  answers: readonly {
    readonly source: string;
    readonly title: string;
    readonly plays: boolean;
    readonly waitMs?: number;
  }[],
  limitMs: number,
) {
  const expected = new Map(titles.map(({ name, type }) => [name, type]));
  return [...new Set(sources)].map((id) => {
    const seen = new Set<string>();
    let films = 0;
    for (const answer of answers) {
      if (
        answer.source !== id ||
        !answer.plays ||
        !expected.has(answer.title) ||
        seen.has(answer.title)
      )
        continue;
      if (
        answer.waitMs === undefined ||
        !Number.isFinite(answer.waitMs) ||
        answer.waitMs < 0 ||
        answer.waitMs > limitMs
      )
        continue;
      seen.add(answer.title);
      if (expected.get(answer.title) === "movie") films++;
    }
    const starts = seen.size;
    const qualified = lane === "anime" ? starts >= 10 : films >= 5 && starts - films >= 5;
    return { id, starts, qualified };
  });
}
