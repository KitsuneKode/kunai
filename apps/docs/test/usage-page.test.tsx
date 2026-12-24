import { describe, expect, test } from "bun:test";

import { renderToStaticMarkup } from "react-dom/server";

import {
  Downloads,
  EachDay,
  OLD_AFTER_MS,
  Parts,
  usageHeadline,
  usageLead,
  WhatIsSent,
} from "../components/analytics/usage";
import type { DocsAnalyticsMetrics } from "../lib/analytics-metrics";
import type { DocsAnalyticsSeries } from "../lib/analytics-series";

const NOW = Date.parse("2026-12-24T06:00:00Z");
const metrics: DocsAnalyticsMetrics = {
  schemaVersion: 2,
  day: "2026-12-23",
  activeInstalls: 5,
  lifetimeInstalls: 1281,
  byVersion: { other: 5 },
  byOs: { other: 5 },
  byArch: { other: 5 },
  updatedAt: "2026-12-23T19:44:00Z",
};
const day = (at: string, active: number, first: number | null, all: number) => ({
  day: at,
  activeInstalls: active,
  newInstalls: first,
  lifetimeInstalls: all,
  byVersion: {},
  byOs: {},
  byArch: {},
});
const series: DocsAnalyticsSeries = {
  from: "2026-12-21",
  to: "2026-12-23",
  updatedAt: "2026-12-23T19:44:00Z",
  points: [
    day("2026-12-21", 9, 0, 280),
    day("2026-12-22", 1, 1, 281),
    day("2026-12-23", 5, null, 281),
  ],
};

describe("the headline", () => {
  test("is the number, and says who was asked", () => {
    expect(usageHeadline(metrics)).toBe("1,281 installs said yes");
    expect(usageLead(metrics, NOW)).toBe(
      "Kunai asks before it counts anyone. On December 23, 5 of them opened it.",
    );
  });

  test("a day with nobody is said as such", () => {
    expect(usageLead({ ...metrics, activeInstalls: 0 }, NOW)).toContain("none of them opened it");
  });

  test("late counts are called late, and one missed day is not", () => {
    const made = Date.parse(metrics.updatedAt);
    expect(usageLead(metrics, made + OLD_AFTER_MS + 1)).toContain("Newer counts are late");
    expect(usageLead(metrics, made + OLD_AFTER_MS)).not.toContain("late");
  });

  test("without counts the page still has a title and says why it is empty", () => {
    expect(usageHeadline(null)).toBe("Usage counts");
    expect(usageLead(null, NOW)).toContain("could not be loaded");
  });
});

describe("each day", () => {
  const html = renderToStaticMarkup(<EachDay series={series} />);

  test("opens on the newest day, with the bars already drawn", () => {
    expect(html).toContain('aria-valuetext="December 23, 5 installs"');
    expect(html.match(/days__bar"/g)).toHaveLength(3);
  });

  test("the table has every day, newest first, and a dash for a count that was not sent", () => {
    const rows = [...html.matchAll(/<th scope="row">([^<]+)<\/th>/g)].map((row) => row[1]);
    expect(rows).toEqual(["2026-12-23", "2026-12-22", "2026-12-21"]);
    expect(html).toContain("<td>–</td>");
  });

  test("is left out when there is nothing to compare", () => {
    expect(renderToStaticMarkup(<EachDay series={null} />)).toBe("");
    expect(
      renderToStaticMarkup(<EachDay series={{ ...series, points: series.points.slice(0, 1) }} />),
    ).toBe("");
  });
});

describe("versions and systems", () => {
  test("a small group is explained instead of drawn as one bar", () => {
    const html = renderToStaticMarkup(<Parts metrics={metrics} />);
    expect(html).toContain("Too few to show");
    expect(html).not.toContain("<table");
  });

  test("a named system is drawn with its number, and the rest are kept together", () => {
    const html = renderToStaticMarkup(
      <Parts metrics={{ ...metrics, activeInstalls: 12, byOs: { linux: 9, other: 3 } }} />,
    );
    expect(html).toContain("Linux");
    expect(html).toContain("Fewer than five each");
    expect(html).not.toContain("Processor");
  });
});

describe("downloads", () => {
  test("adds them up, says they are not people, and labels the day that leaves the chart", () => {
    const points = [4, 6, 175, 5].map((downloads, at) => ({ day: `2026-12-1${at}`, downloads }));
    const html = renderToStaticMarkup(
      <Downloads
        series={{ package: "@kitsunekode/kunai", from: "2026-12-10", to: "2026-12-13", points }}
      />,
    );
    expect(html).toContain("190 downloads from npm");
    expect(html).toContain("not people");
    expect(html).toContain('data-cut="175"');
  });

  test("a newest day that npm has not filled in yet is not shown as none", () => {
    const points = [4, 6, 0].map((downloads, at) => ({ day: `2026-12-1${at}`, downloads }));
    const html = renderToStaticMarkup(
      <Downloads
        series={{ package: "@kitsunekode/kunai", from: "2026-12-10", to: "2026-12-12", points }}
      />,
    );
    expect(html).toContain('aria-valuetext="December 11, 6 downloads"');
  });
});

test("the page shows the whole message and how to turn it off", () => {
  const html = renderToStaticMarkup(<WhatIsSent />);
  for (const field of ["id", "cohort", "day", "version", "os", "arch"]) {
    expect(html).toContain(`&quot;${field}&quot;`);
  }
  expect(html).toContain("/analytics show");
  expect(html).toContain("DO_NOT_TRACK=1");
});
