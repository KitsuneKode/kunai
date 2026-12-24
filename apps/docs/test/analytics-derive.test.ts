import { describe, expect, test } from "bun:test";

import {
  median,
  niceCeil,
  platformLabel,
  releaseMarkers,
  robustAxisCap,
} from "../lib/analytics-derive";
import type { SeriesPoint } from "../lib/analytics-series";

function day(
  index: number,
  activeInstalls = 1,
  byOs: Record<string, number> = { other: activeInstalls },
): SeriesPoint {
  const date = new Date(Date.UTC(2026, 0, 1 + index));
  return {
    day: date.toISOString().slice(0, 10),
    activeInstalls,
    newInstalls: null,
    lifetimeInstalls: index + 1,
    byVersion: { other: activeInstalls },
    byOs,
    byArch: { other: activeInstalls },
  };
}

describe("platformLabel", () => {
  test("decodes the closed OS keyspace into names a reader recognises", () => {
    expect(platformLabel("linux")).toBe("Linux");
    expect(platformLabel("darwin")).toBe("macOS");
    expect(platformLabel("win32")).toBe("Windows");
    expect(platformLabel("other")).toBe("Other");
  });

  test("passes anything else through — safe on version and arch buckets", () => {
    expect(platformLabel("0.3.0")).toBe("0.3.0");
    expect(platformLabel("x64")).toBe("x64");
    expect(platformLabel("freebsd")).toBe("freebsd");
  });
});

describe("releaseMarkers", () => {
  const points = [day(0), day(1), day(2), day(3)];

  test("keeps only releases inside the plotted window, oldest first", () => {
    const markers = releaseMarkers(points, [
      { date: "2026-01-03", tag: "v2" },
      { date: "2025-12-30", tag: "v0" },
      { date: "2026-01-02", tag: "v1" },
      { date: "2026-02-01", tag: "v9" },
    ]);
    expect(markers.map((m) => m.tag)).toEqual(["v1", "v2"]);
  });

  test("includes both edges of the window", () => {
    const markers = releaseMarkers(points, [
      { date: "2026-01-01", tag: "first" },
      { date: "2026-01-04", tag: "last" },
    ]);
    expect(markers).toHaveLength(2);
  });

  test("reads the day from a timestamp and ignores unparseable dates", () => {
    const markers = releaseMarkers(points, [
      { date: "2026-01-02T10:00:00Z", tag: "iso" },
      { date: null, tag: "undated" },
      { date: "soon", tag: "bad" },
    ]);
    expect(markers).toEqual([{ day: "2026-01-02", tag: "iso" }]);
  });

  test("an empty window has no markers", () => {
    expect(releaseMarkers([], [{ date: "2026-01-02", tag: "v1" }])).toEqual([]);
  });
});

describe("robustAxisCap", () => {
  test("fits the axis to the data when no day dwarfs the rest", () => {
    expect(robustAxisCap([3, 5, 9, 12])).toEqual({ cap: 15, clipped: false });
  });

  test("cuts the axis for a launch-day spike so ordinary days stay readable", () => {
    // 157 against a next-highest of 10: fitting to 157 would draw every other bar under 7% tall.
    expect(robustAxisCap([157, 10, 4, 3, 0, 2])).toEqual({ cap: 15, clipped: true });
  });

  test("a big number is not an outlier unless it is also far above the next one", () => {
    expect(robustAxisCap([40, 30, 25])).toEqual({ cap: 40, clipped: false });
  });

  test("a small spike under the floor of 20 is just data", () => {
    expect(robustAxisCap([15, 2, 1]).clipped).toBe(false);
  });

  test("an empty or all-zero series still has a usable axis", () => {
    expect(robustAxisCap([])).toEqual({ cap: 1, clipped: false });
    expect(robustAxisCap([0, 0])).toEqual({ cap: 1, clipped: false });
  });
});

describe("niceCeil", () => {
  test("rounds up to a readable axis number", () => {
    expect(niceCeil(7)).toBe(8);
    expect(niceCeil(12.5)).toBe(15);
    expect(niceCeil(157)).toBe(200);
    expect(niceCeil(1)).toBe(1);
    expect(niceCeil(0)).toBe(1);
  });
});

describe("median", () => {
  test("is the middle value, or the mean of the two middle ones", () => {
    expect(median([1, 9, 3])).toBe(3);
    expect(median([1, 2, 3, 10])).toBe(2.5);
    expect(median([])).toBe(0);
  });
});
