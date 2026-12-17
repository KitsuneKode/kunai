#!/usr/bin/env bun
/**
 * Reproducible process-tree RAM (RSS), CPU %, and process-count sampler for
 * comparing Kunai + mpv against a browser playback session on Linux or macOS.
 *
 * Usage:
 *   bun run scripts/bench-resource-usage.ts --kunai-pids 1234,5678 --browser-pattern firefox --samples 10
 */

export interface ProcessEntry {
  readonly pid: number;
  readonly ppid: number;
  readonly rssKb: number;
  readonly cpuPercent: number;
  readonly command: string;
}

export interface ProcessGroupSample {
  readonly processCount: number;
  readonly rssMb: number;
  readonly cpuPercent: number;
}

export interface GroupSummary {
  readonly label: string;
  readonly medianRssMb: number;
  readonly medianCpuPercent: number;
  readonly medianProcessCount: number;
  readonly sampleCount: number;
}

/** Parse `ps -eo pid=,ppid=,rss=,%cpu=,comm=` output lines cleanly. */
export function parsePsOutput(output: string): readonly ProcessEntry[] {
  const entries: ProcessEntry[] = [];
  for (const rawLine of output.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    const match = /^(\d+)\s+(\d+)\s+(\d+)\s+([0-9]+(?:\.[0-9]+)?)\s+(.+)$/.exec(line);
    if (!match) continue;
    const pid = Number(match[1]);
    const ppid = Number(match[2]);
    const rssKb = Number(match[3]);
    const cpuPercent = Number(match[4]);
    const command = (match[5] ?? "").trim();
    if (!Number.isFinite(pid) || !Number.isFinite(rssKb) || !Number.isFinite(cpuPercent)) continue;
    entries.push({ pid, ppid, rssKb, cpuPercent, command });
  }
  return entries;
}

/** Collect a set of root PIDs plus all recursive descendants. */
export function collectProcessTree(
  entries: readonly ProcessEntry[],
  rootPids: readonly number[],
): readonly ProcessEntry[] {
  const included = new Set<number>(rootPids);
  let grew = true;
  while (grew) {
    grew = false;
    for (const entry of entries) {
      if (!included.has(entry.pid) && included.has(entry.ppid)) {
        included.add(entry.pid);
        grew = true;
      }
    }
  }
  return entries.filter((entry) => included.has(entry.pid));
}

export function aggregateProcessSample(entries: readonly ProcessEntry[]): ProcessGroupSample {
  let rssKb = 0;
  let cpuPercent = 0;
  for (const entry of entries) {
    rssKb += entry.rssKb;
    cpuPercent += entry.cpuPercent;
  }
  return {
    processCount: entries.length,
    rssMb: Number((rssKb / 1024).toFixed(1)),
    cpuPercent: Number(cpuPercent.toFixed(1)),
  };
}

function median(values: readonly number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((left, right) => left - right);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) return sorted[mid] ?? 0;
  return Number((((sorted[mid - 1] ?? 0) + (sorted[mid] ?? 0)) / 2).toFixed(1));
}

export function summarizeSamples(
  label: string,
  samples: readonly ProcessGroupSample[],
): GroupSummary {
  return {
    label,
    medianRssMb: median(samples.map((sample) => sample.rssMb)),
    medianCpuPercent: median(samples.map((sample) => sample.cpuPercent)),
    medianProcessCount: Math.round(median(samples.map((sample) => sample.processCount))),
    sampleCount: samples.length,
  };
}

export function renderComparisonMarkdown(kunai: GroupSummary, browser?: GroupSummary): string {
  const rows = [
    "| Runtime | Median RAM (RSS) | Median CPU | Processes | Samples |",
    "| --- | ---: | ---: | ---: | ---: |",
    `| ${kunai.label} | ${kunai.medianRssMb.toFixed(1)} MB | ${kunai.medianCpuPercent.toFixed(1)}% | ${kunai.medianProcessCount} | ${kunai.sampleCount} |`,
  ];
  if (browser) {
    rows.push(
      `| ${browser.label} | ${browser.medianRssMb.toFixed(1)} MB | ${browser.medianCpuPercent.toFixed(1)}% | ${browser.medianProcessCount} | ${browser.sampleCount} |`,
    );
    if (kunai.medianRssMb > 0 && browser.medianRssMb > 0) {
      const ratio = (browser.medianRssMb / kunai.medianRssMb).toFixed(1);
      rows.push("", `Measured RAM ratio: **${ratio}x less RSS** than ${browser.label}.`);
    }
  }
  return rows.join("\n");
}

function readPsSnapshot(): readonly ProcessEntry[] {
  const result = Bun.spawnSync(["ps", "-eo", "pid=,ppid=,rss=,%cpu=,comm="], {
    stdout: "pipe",
    stderr: "pipe",
  });
  if (result.exitCode !== 0) {
    throw new Error(`ps failed (${result.exitCode}): ${result.stderr.toString().trim()}`);
  }
  return parsePsOutput(result.stdout.toString());
}

function findMatchingRoots(
  entries: readonly ProcessEntry[],
  explicitPids: readonly number[],
  pattern?: string,
): readonly number[] {
  if (explicitPids.length > 0) return explicitPids;
  if (!pattern) return [];
  const lower = pattern.toLowerCase();
  return entries
    .filter((entry) => entry.command.toLowerCase().includes(lower))
    .map((entry) => entry.pid);
}

async function runCli(): Promise<void> {
  const args = process.argv.slice(2);
  let samples = 10;
  let intervalMs = 1000;
  let kunaiPids: number[] = [];
  let browserPids: number[] = [];
  let kunaiPattern = "mpv";
  let browserPattern: string | undefined;

  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    const next = args[i + 1];
    if (arg === "--samples" && next) {
      samples = Math.max(1, Number(next) || 10);
      i += 1;
    } else if (arg === "--interval-ms" && next) {
      intervalMs = Math.max(100, Number(next) || 1000);
      i += 1;
    } else if (arg === "--kunai-pids" && next) {
      kunaiPids = next
        .split(",")
        .map((v) => Number(v.trim()))
        .filter((v) => Number.isInteger(v) && v > 0);
      i += 1;
    } else if (arg === "--browser-pids" && next) {
      browserPids = next
        .split(",")
        .map((v) => Number(v.trim()))
        .filter((v) => Number.isInteger(v) && v > 0);
      i += 1;
    } else if (arg === "--kunai-pattern" && next) {
      kunaiPattern = next;
      i += 1;
    } else if (arg === "--browser-pattern" && next) {
      browserPattern = next;
      i += 1;
    }
  }

  const kunaiSamples: ProcessGroupSample[] = [];
  const browserSamples: ProcessGroupSample[] = [];

  for (let step = 0; step < samples; step += 1) {
    const snapshot = readPsSnapshot();
    const kRoots = findMatchingRoots(snapshot, kunaiPids, kunaiPattern);
    kunaiSamples.push(aggregateProcessSample(collectProcessTree(snapshot, kRoots)));
    if (browserPids.length > 0 || browserPattern) {
      const bRoots = findMatchingRoots(snapshot, browserPids, browserPattern);
      browserSamples.push(aggregateProcessSample(collectProcessTree(snapshot, bRoots)));
    }
    if (step + 1 < samples) await Bun.sleep(intervalMs);
  }

  const kunaiSummary = summarizeSamples("Kunai + mpv", kunaiSamples);
  const browserSummary =
    browserSamples.length > 0
      ? summarizeSamples(browserPattern ?? "Browser", browserSamples)
      : undefined;
  console.log(renderComparisonMarkdown(kunaiSummary, browserSummary));
}

if (import.meta.main) {
  await runCli();
}
