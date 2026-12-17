import { describe, expect, test } from "bun:test";

import {
  aggregateProcessSample,
  collectProcessTree,
  parsePsOutput,
  renderComparisonMarkdown,
  summarizeSamples,
} from "../../../../../scripts/bench-resource-usage";

describe("bench-resource-usage", () => {
  test("parses ps rows and aggregates recursive process trees", () => {
    const entries = parsePsOutput(
      [
        "100 1 20480 2.5 kunai",
        "101 100 81920 12.0 mpv",
        "102 101 10240 0.5 yt-dlp",
        "200 1 512000 35.0 firefox",
        "201 200 409600 20.0 Web Content",
      ].join("\n"),
    );
    expect(entries).toHaveLength(5);

    const kunaiTree = collectProcessTree(entries, [100]);
    expect(kunaiTree.map((entry) => entry.pid)).toEqual([100, 101, 102]);

    const kunaiSample = aggregateProcessSample(kunaiTree);
    expect(kunaiSample).toEqual({ processCount: 3, rssMb: 110, cpuPercent: 15 });

    const browserSample = aggregateProcessSample(collectProcessTree(entries, [200]));
    expect(browserSample).toEqual({ processCount: 2, rssMb: 900, cpuPercent: 55 });
  });

  test("summarizes medians and renders factual comparison markdown", () => {
    const kunai = summarizeSamples("Kunai + mpv", [
      { processCount: 2, rssMb: 100, cpuPercent: 10 },
      { processCount: 3, rssMb: 110, cpuPercent: 14 },
      { processCount: 2, rssMb: 120, cpuPercent: 12 },
    ]);
    const browser = summarizeSamples("Firefox", [
      { processCount: 12, rssMb: 880, cpuPercent: 48 },
      { processCount: 13, rssMb: 900, cpuPercent: 55 },
      { processCount: 13, rssMb: 920, cpuPercent: 60 },
    ]);
    expect(kunai.medianRssMb).toBe(110);
    expect(kunai.medianCpuPercent).toBe(12);
    const md = renderComparisonMarkdown(kunai, browser);
    expect(md).toContain("110.0 MB");
    expect(md).toContain("900.0 MB");
    expect(md).toContain("8.2x less RSS");
  });
});
