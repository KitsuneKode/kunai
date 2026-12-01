/**
 * Serial provider matrix: run every production provider's focused smoke once
 * and emit a single JSON report.
 *
 * Report shaping (payload parsing, health classification) lives in
 * ./provider-matrix-report.ts so it can be unit-tested without the network.
 */
import { join, resolve } from "node:path";

import { isJsonNumber, isJsonObject, isJsonString, type JsonValue } from "@kunai/types";

import { PROVIDER_MATRIX_ENTRIES as MATRIX } from "./provider-matrix-entries";
import type { ProviderMatrixEntry } from "./provider-matrix-entries";
import {
  classifyProviderHealth,
  evidenceSatisfiesMatrixMode,
  parseSmokePayload,
  strongestSmokeEvidence,
  type MatrixEvidenceKind,
  type ProviderHealthClass,
} from "./provider-matrix-report";

const SMOKE_DEADLINE_MS = 45_000;
const PLAYBACK_SMOKE_DEADLINE_MS = 75_000;
/**
 * `healthy` normally means resolved and reachable, which is not the same as
 * playable — Rivestream passed for weeks on a stream mpv could not open. With
 * this set, providers that support it decode real frames instead, and the row
 * carries the mpv verdict.
 */
function playbackModeEnabled(): boolean {
  return process.env.KUNAI_MATRIX_PLAYBACK === "1";
}
const appRoot = join(import.meta.dir, "../..");

// Default movie/series/anime release evidence uses ReleaseProviderSignoff
// (apps/cli/test/live/release-provider-signoff.smoke.ts), not this full matrix.
// Opt-in: KUNAI_LIVE_RELEASE_SIGNOFF=1 bun run test:live:release-signoff
// Workflow: provider-matrix.yml mode=release-signoff → release-provider-signoff-<run_id>
const argv = process.argv.slice(2);

if (argv.some((arg) => arg.toLowerCase() === "release-signoff")) {
  console.error(
    JSON.stringify(
      {
        ok: false,
        stage: "matrix-selection",
        error:
          "Use bun run test:live:release-signoff (KUNAI_LIVE_RELEASE_SIGNOFF=1) for default-route ReleaseProviderSignoff evidence",
      },
      null,
      2,
    ),
  );
  process.exitCode = 1;
} else {
  const requested = new Set(argv.map((arg) => arg.toLowerCase()));
  const selected =
    requested.size > 0
      ? MATRIX.filter((entry) => requested.has(entry.provider) || requested.has(entry.media))
      : MATRIX;

  if (selected.length === 0) {
    console.error(
      JSON.stringify(
        {
          ok: false,
          stage: "matrix-selection",
          requested: [...requested],
          available: MATRIX.map((entry) => entry.provider),
        },
        null,
        2,
      ),
    );
    process.exitCode = 1;
  } else {
    const results: MatrixResult[] = [];
    for (const entry of selected) results.push(await runMatrixEntry(entry));

    const failed = results.filter((result) => !result.ok);
    const countOf = (healthClass: ProviderHealthClass) =>
      results.filter((result) => result.healthClass === healthClass).length;
    const countEvidence = (evidence: MatrixEvidenceKind) =>
      results.filter((result) => result.evidence === evidence).length;
    const report = {
      ok: failed.length === 0,
      generatedAt: new Date().toISOString(),
      requestedEvidence: playbackModeEnabled() ? "playback" : "reachability",
      selectedProviders: selected.map((entry) => entry.provider),
      summary: {
        total: results.length,
        passed: results.length - failed.length,
        failed: failed.length,
        byClass: {
          healthy: countOf("healthy"),
          "provider-drift": countOf("provider-drift"),
          "environment-network": countOf("environment-network"),
          "harness-failure": countOf("harness-failure"),
        },
        byEvidence: {
          playback: countEvidence("playback"),
          reachability: countEvidence("reachability"),
          resolve: countEvidence("resolve"),
          none: countEvidence("none"),
        },
        latency: latencySummary(results),
      },
      results,
    };
    console.log(JSON.stringify(report, null, 2));

    const artifactPath = matrixArtifactPath();
    if (artifactPath) {
      // Bun.write creates missing parent directories, so the artifact path can
      // point anywhere the workflow chooses.
      await Bun.write(
        resolve(artifactPath),
        `${JSON.stringify(redactMatrixReport(report), null, 2)}\n`,
      );
    }

    if (failed.length > 0) process.exitCode = 1;
  }
}

function finiteNumbers(values: readonly (number | null | undefined)[]): number[] {
  return values.filter(
    (value): value is number => typeof value === "number" && Number.isFinite(value),
  );
}

function medianOfSorted(values: readonly number[]): number {
  const middle = Math.floor(values.length / 2);
  return values.length % 2 === 1
    ? (values[middle] ?? 0)
    : ((values[middle - 1] ?? 0) + (values[middle] ?? 0)) / 2;
}

function distributionMs(values: readonly number[]): {
  readonly fastestMs: number;
  readonly medianMs: number;
  readonly slowestMs: number;
} | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((left, right) => left - right);
  return {
    fastestMs: sorted[0] ?? 0,
    medianMs: medianOfSorted(sorted),
    slowestMs: sorted.at(-1) ?? 0,
  };
}

function mpvMetric(
  results: readonly MatrixResult[],
  key: "timeToFirstFrameMs" | "durationMs",
): number[] {
  return finiteNumbers(
    results.map((result) =>
      isJsonObject(result.mpv) && isJsonNumber(result.mpv[key]) ? result.mpv[key] : null,
    ),
  );
}

function latencySummary(results: readonly MatrixResult[]): {
  readonly smoke: ReturnType<typeof distributionMs>;
  readonly resolve: ReturnType<typeof distributionMs>;
  readonly mpvTotal: ReturnType<typeof distributionMs>;
  readonly mpvTimeToFirstFrame: ReturnType<typeof distributionMs>;
} {
  return {
    smoke: distributionMs(finiteNumbers(results.map((result) => result.smokeDurationMs))),
    resolve: distributionMs(finiteNumbers(results.map((result) => result.resolveDurationMs))),
    mpvTotal: distributionMs(mpvMetric(results, "durationMs")),
    mpvTimeToFirstFrame: distributionMs(mpvMetric(results, "timeToFirstFrameMs")),
  };
}

function matrixArtifactPath(): string | undefined {
  return process.env.KUNAI_MATRIX_ARTIFACT?.trim();
}

type MatrixScore = {
  readonly functional: boolean | null;
  readonly performative: boolean | null;
  readonly ordered: boolean | null;
};

type MatrixResult = {
  readonly provider: string;
  readonly media: string;
  readonly fixture: string;
  readonly ok: boolean;
  readonly exitCode: number;
  readonly streamResolved: boolean | null;
  readonly streamCandidates: number | null;
  readonly engine: string | null;
  readonly runtime: string | null;
  readonly cacheHit: boolean | null;
  readonly isolatedProfile: boolean | null;
  readonly skipped: boolean;
  readonly failureCodes: readonly string[];
  readonly resolveDurationMs?: number | null;
  readonly smokeDurationMs: number;
  readonly streamReachable?: boolean | null;
  readonly selectedSourceLabel?: string | null;
  readonly probeOrderLabels?: readonly string[];
  readonly score?: MatrixScore | null;
  readonly evidence: MatrixEvidenceKind;
  readonly mpv?: JsonValue;
  readonly stage?: JsonValue;
  readonly error?: string;
  readonly rawStdout?: string;
  readonly rawStderr?: string;
  readonly healthClass: ProviderHealthClass;
};

async function runMatrixEntry(entry: ProviderMatrixEntry): Promise<MatrixResult> {
  const playbackRequested = playbackModeEnabled();
  const command = playbackRequested ? entry.playbackCommand : entry.command;
  const fixture = playbackRequested ? (entry.playbackFixture ?? entry.fixture) : entry.fixture;
  const deadlineMs = playbackRequested ? PLAYBACK_SMOKE_DEADLINE_MS : SMOKE_DEADLINE_MS;
  const { stdout, stderr, exitCode, timedOut, durationMs } = await runLiveSmoke(
    command,
    deadlineMs,
  );
  const parsed = parseSmokePayload(stdout, stderr);

  if (!parsed) {
    const result = {
      provider: entry.provider,
      media: entry.media,
      fixture,
      ok: false,
      exitCode,
      streamResolved: null,
      streamCandidates: null,
      engine: null,
      runtime: null,
      cacheHit: null,
      isolatedProfile: null,
      skipped: false,
      // SAFETY: harness-failure rows are built empty; the mutable local never
      // escapes before the row is serialized.
      failureCodes: [] as string[],
      smokeDurationMs: durationMs,
      evidence: "none" as const,
      error: timedOut
        ? `provider smoke exceeded the ${deadlineMs / 1_000} second deadline`
        : "provider smoke did not emit parseable JSON",
      rawStdout: stdout.trim().slice(0, 2_000),
      rawStderr: stderr.trim().slice(0, 2_000),
    };
    return {
      ...result,
      healthClass: classifyProviderHealth(result, { timedOut, harness: true }),
    };
  }

  const reason = stringOrNull(parsed.reason);
  const error = stringOrNull(parsed.error) ?? reason;
  const evidence = strongestSmokeEvidence(parsed);
  const skipped = parsed.skipped === true;
  const evidenceSatisfied = evidenceSatisfiesMatrixMode(evidence, playbackRequested);
  const ok = exitCode === 0 && parsed.ok === true && !skipped && evidenceSatisfied;

  const result = {
    provider: entry.provider,
    media: entry.media,
    fixture,
    ok,
    exitCode,
    streamResolved: booleanOrNull(parsed.streamResolved),
    streamCandidates: numberOrNull(parsed.streamCandidates),
    engine: stringOrNull(parsed.engine),
    runtime: stringOrNull(parsed.runtime),
    cacheHit: booleanOrNull(parsed.cacheHit),
    isolatedProfile: booleanOrNull(parsed.isolatedProfile),
    skipped,
    failureCodes: stringArray(parsed.failureCodes),
    resolveDurationMs: numberOrNull(parsed.resolveDurationMs),
    smokeDurationMs: durationMs,
    streamReachable: booleanOrNull(parsed.streamReachable),
    selectedSourceLabel: stringOrNull(parsed.selectedSourceLabel),
    probeOrderLabels: stringArray(parsed.probeOrderLabels),
    score: parseScore(parsed.score),
    evidence,
    ...(parsed.mpv === undefined ? null : { mpv: parsed.mpv }),
    ...(stringOrNull(parsed.stage) === null ? null : { stage: parsed.stage }),
    ...(error === null ? null : { error }),
  };

  return {
    ...result,
    healthClass: classifyProviderHealth(result, { timedOut, harness: skipped }),
  };
}

function redactMatrixReport<T extends { readonly results: readonly MatrixResult[] }>(report: T) {
  return {
    ...report,
    results: report.results.map((result) => {
      const { rawStdout: _rawStdout, rawStderr: _rawStderr, ...rest } = result;
      return {
        ...rest,
        error: isJsonString(rest.error) ? redactVolatileText(rest.error) : rest.error,
      };
    }),
  };
}

function redactVolatileText(value: string): string {
  return value
    .replace(/https?:\/\/[^\s"']+/gi, "https://REDACTED")
    .replace(/\/tmp\/[^\s"']+/gi, "/tmp/REDACTED");
}

async function runLiveSmoke(
  command: readonly string[],
  deadlineMs: number,
): Promise<{
  stdout: string;
  stderr: string;
  exitCode: number;
  timedOut: boolean;
  durationMs: number;
}> {
  const startedAt = Date.now();
  const child = Bun.spawn([...command], {
    cwd: appRoot,
    env: process.env,
    stdin: "ignore",
    stdout: "pipe",
    stderr: "pipe",
  });

  let timedOut = false;
  // setTimeout, not Bun.sleep: the deadline has to be cancellable when the
  // smoke finishes first, or the matrix waits 45s on every healthy provider.
  const deadline = setTimeout(() => {
    timedOut = true;
    child.kill();
  }, deadlineMs);

  try {
    const [stdout, stderr, exitCode] = await Promise.all([
      new Response(child.stdout).text(),
      new Response(child.stderr).text(),
      child.exited,
    ]);
    return {
      stdout,
      stderr,
      exitCode: exitCode ?? 1,
      timedOut,
      durationMs: Date.now() - startedAt,
    };
  } finally {
    clearTimeout(deadline);
  }
}

function booleanOrNull<T>(value: T): boolean | null {
  if (value === true) return true;
  if (value === false) return false;
  return null;
}

function numberOrNull<T>(value: T): number | null {
  return isJsonNumber(value) && Number.isFinite(value) ? value : null;
}

function stringOrNull<T>(value: T): string | null {
  return isJsonString(value) ? value : null;
}

function stringArray<T>(value: T): string[] {
  return Array.isArray(value) ? value.filter(isJsonString) : [];
}

function parseScore<T>(value: T): MatrixScore | null {
  if (!isJsonObject(value)) return null;
  return {
    functional: booleanOrNull(value.functional),
    performative: booleanOrNull(value.performative),
    ordered: booleanOrNull(value.ordered),
  };
}
