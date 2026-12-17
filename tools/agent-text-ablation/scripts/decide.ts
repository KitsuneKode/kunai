#!/usr/bin/env bun
/**
 * Unblinds graded replicates and applies the pre-registered prune rule from
 * README.md. Run it once, after every scorecard exists — not as a progress peek.
 *
 * Rule: start from the smallest arm. Walk to each larger arm in size order; it
 * replaces the current keeper only if its median replicate score beats the
 * keeper's by at least PRUNE_MARGIN. Otherwise the larger set is dropped.
 *
 * Usage:
 *   bun tools/agent-text-ablation/scripts/decide.ts --runs-dir ~/ablation-runs
 */
import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";

import {
  type Assignment,
  fail,
  parseFlags,
  SEALED_PATH,
  VARIANT_IDS,
  VARIANTS_DIR,
  type VariantId,
} from "./layout";

export const PRUNE_MARGIN = 2;
const EXPECTED_REPLICATES = 3;

export function median(values: readonly number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length === 0) return Number.NaN;
  return sorted.length % 2 === 1
    ? (sorted[mid] ?? Number.NaN)
    : ((sorted[mid - 1] ?? 0) + (sorted[mid] ?? 0)) / 2;
}

type Arm = { readonly variant: VariantId; readonly lines: number; readonly median: number };
type PruneDecision = { readonly keep: VariantId; readonly trail: readonly string[] };

/** Arms in ascending instruction-set size; returns the keeper and the comparison trail. */
export function applyPruneRule(arms: readonly Arm[]): PruneDecision {
  const bySize = [...arms].sort((a, b) => a.lines - b.lines);
  let keeper = bySize[0];
  if (!keeper) fail("no arms to compare");
  const trail: string[] = [];
  for (const larger of bySize.slice(1)) {
    const delta = larger.median - keeper.median;
    const wins = delta >= PRUNE_MARGIN;
    trail.push(
      `${larger.variant} (${larger.lines} lines, median ${larger.median}) vs ${keeper.variant} ` +
        `(${keeper.lines} lines, median ${keeper.median}): Δ ${delta.toFixed(2)} → ` +
        (wins ? `keep ${larger.variant}` : `drop ${larger.variant}`),
    );
    if (wins) keeper = larger;
  }
  return { keep: keeper.variant, trail };
}

if (import.meta.main) {
  const runsDirFlag = parseFlags(Bun.argv.slice(2)).get("runs-dir");
  if (!runsDirFlag) fail("--runs-dir <dir> is required.");
  const runsDir = resolve(runsDirFlag);
  if (!existsSync(SEALED_PATH)) fail("no sealed assignments — nothing was prepared.");
  const assignments: Assignment[] = JSON.parse(readFileSync(SEALED_PATH, "utf8"));

  const scores = new Map<VariantId, number[]>(VARIANT_IDS.map((id) => [id, []]));
  for (const { replicateId, variant } of assignments) {
    const scorecardPath = join(runsDir, replicateId, "scorecard.json");
    if (!existsSync(scorecardPath)) continue;
    const scorecard: { replicateScore: number } = JSON.parse(readFileSync(scorecardPath, "utf8"));
    scores.get(variant)?.push(scorecard.replicateScore);
  }

  const arms: Arm[] = VARIANT_IDS.map((variant) => ({
    variant,
    lines: readFileSync(join(VARIANTS_DIR, `${variant}.md`), "utf8").split("\n").length - 1,
    median: median(scores.get(variant) ?? []),
  }));
  const short = VARIANT_IDS.filter((id) => (scores.get(id)?.length ?? 0) !== EXPECTED_REPLICATES);
  if (short.length > 0) {
    fail(`expected ${EXPECTED_REPLICATES} graded replicates per arm; short: ${short.join(", ")}`);
  }

  const { keep, trail } = applyPruneRule(arms);
  const report = {
    pruneMargin: PRUNE_MARGIN,
    arms,
    scores: Object.fromEntries(scores),
    trail,
    keep,
  };
  console.log(JSON.stringify(report, null, 2));
}
