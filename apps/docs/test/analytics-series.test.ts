import { describe, expect, test } from "bun:test";

import { parseDocsAnalyticsSeries } from "../lib/analytics-series";

describe("parseDocsAnalyticsSeries", () => {
  const valid = {
    from: "2026-08-01",
    to: "2026-08-02",
    updatedAt: "2026-08-02T00:05:00.000Z",
    points: [
      {
        day: "2026-08-01",
        activeInstalls: 10,
        lifetimeInstalls: 40,
        byVersion: { "0.3.0": 10 },
        byOs: { linux: 10 },
        byArch: { x64: 10 },
      },
      {
        day: "2026-08-02",
        activeInstalls: 12,
        lifetimeInstalls: 42,
        byVersion: { "0.3.0": 12 },
        byOs: { linux: 12 },
        byArch: { x64: 12 },
      },
    ],
  };

  test("a well-formed payload round-trips", () => {
    const parsed = parseDocsAnalyticsSeries(valid);
    expect(parsed?.points).toHaveLength(2);
    expect(parsed?.points[1]?.activeInstalls).toBe(12);
  });

  test("keeps the OS and architecture history, not just versions", () => {
    // The ingest has always published all three per day; this parser used to
    // keep byVersion and drop the other two on the floor.
    const parsed = parseDocsAnalyticsSeries(valid);
    expect(parsed?.points[0]?.byOs).toEqual({ linux: 10 });
    expect(parsed?.points[0]?.byArch).toEqual({ x64: 10 });
  });

  test("a malformed OS or arch breakdown rejects the day, like a version one", () => {
    const bad = (key: string) => ({
      ...valid,
      points: [{ ...valid.points[0], [key]: { linux: -1 } }, valid.points[1]],
    });
    expect(parseDocsAnalyticsSeries(bad("byOs"))).toBeNull();
    expect(parseDocsAnalyticsSeries(bad("byArch"))).toBeNull();
  });

  /**
   * `newInstalls` is newer than every field around it, so cached/CDN copies of
   * the series can legitimately lack it. Absent means "not published", never
   * "zero" — and a malformed one must not poison an otherwise good window.
   */
  test("newInstalls parses when present, maps to null when absent or bad", () => {
    const parsed = parseDocsAnalyticsSeries({
      ...valid,
      points: [
        { ...valid.points[0], newInstalls: 3.9 },
        { ...valid.points[1], newInstalls: "3" },
      ],
    });
    expect(parsed?.points[0]?.newInstalls).toBe(3);
    expect(parsed?.points[1]?.newInstalls).toBeNull();
    expect(
      parseDocsAnalyticsSeries({
        ...valid,
        points: [{ ...valid.points[0], newInstalls: -1 }],
      })?.points[0]?.newInstalls,
    ).toBeNull();
    expect(parseDocsAnalyticsSeries(valid)?.points[0]?.newInstalls).toBeNull();
  });

  /**
   * `from`/`to` are rendered as the axis labels, so they are a claim about what
   * the chart covers. Every point inside is already rejected on a bad day; the
   * window that frames them cannot be the one value taken on trust.
   */
  test("a malformed window bound rejects the series", () => {
    expect(parseDocsAnalyticsSeries({ ...valid, from: "nope" })).toBeNull();
    expect(parseDocsAnalyticsSeries({ ...valid, to: "2026-13-45" })).toBeNull();
    expect(parseDocsAnalyticsSeries({ ...valid, from: "" })).toBeNull();
  });

  test("a window that runs backwards is refused", () => {
    expect(parseDocsAnalyticsSeries({ ...valid, from: "2026-08-02", to: "2026-08-01" })).toBeNull();
    // A single-day window is legitimate — from and to may be equal.
    expect(
      parseDocsAnalyticsSeries({
        ...valid,
        from: "2026-08-01",
        to: "2026-08-01",
        points: [valid.points[0]],
      }),
    ).not.toBeNull();
  });

  test("one malformed day rejects the whole window", () => {
    // A partially parsed series would quietly misstate a trend.
    const broken = { ...valid, points: [valid.points[0], { day: "nope", activeInstalls: 1 }] };
    expect(parseDocsAnalyticsSeries(broken)).toBeNull();
  });

  test("negative or non-finite counts are refused", () => {
    expect(
      parseDocsAnalyticsSeries({
        ...valid,
        points: [{ ...valid.points[0], byVersion: { "0.3.0": -1 } }],
      }),
    ).toBeNull();
  });

  test("an empty or absent point list is not a series", () => {
    expect(parseDocsAnalyticsSeries({ ...valid, points: [] })).toBeNull();
    expect(parseDocsAnalyticsSeries({ ...valid, points: undefined })).toBeNull();
    expect(parseDocsAnalyticsSeries(null)).toBeNull();
    expect(parseDocsAnalyticsSeries("nope")).toBeNull();
  });
});

describe("the parse boundary rejects what the x-scale cannot draw", () => {
  const days = (...list: string[]) =>
    parseDocsAnalyticsSeries({
      from: list[0],
      to: list.at(-1),
      updatedAt: "2026-08-26T00:00:00.000Z",
      points: list.map((day) => ({
        day,
        activeInstalls: 1,
        lifetimeInstalls: 1,
        byVersion: { "0.3.0": 1 },
        byOs: { linux: 1 },
        byArch: { x64: 1 },
      })),
    });

  test("a date that matches the format but is not a real day is refused", () => {
    // `Date.parse` returns NaN for these, and that NaN reaches the x-scale:
    // every path becomes `MNaN,NaN`, which browsers drop silently.
    expect(days("2026-13-45")).toBeNull();
    expect(days("2026-00-00")).toBeNull();
    expect(days("2026-02-30")).toBeNull();
    expect(days("2026-08-01")).not.toBeNull();
  });

  test("out-of-order days are refused rather than drawn off-plot", () => {
    // An earlier day after a later one yields a negative offset, and
    // `overflow: visible` paints that mark over the surrounding page.
    expect(days("2026-08-03", "2026-08-01")).toBeNull();
    expect(days("2026-08-01", "2026-08-03")).not.toBeNull();
  });

  test("a duplicated day is refused so the window cannot double-count", () => {
    expect(days("2026-08-01", "2026-08-01")).toBeNull();
  });
});
