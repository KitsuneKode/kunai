/**
 * The published day-by-day series, as the docs site consumes it.
 *
 * Mirrors `analytics-metrics.ts`: parse defensively, return `null` rather than a
 * half-built shape, and let the page decide what to render. The ingest applies
 * small-cell suppression across the whole window before this is ever fetched —
 * nothing here re-derives privacy, it only draws what it is given.
 */

import { fetchAnalyticsJson } from "./analytics-fetch";
import { resolveAnalyticsMetricsUrl } from "./analytics-metrics";

/** The residual bucket. Never a real version, OS, or arch value. */
export const RESIDUAL_LABEL = "other";

export type SeriesPoint = {
  readonly day: string;
  readonly activeInstalls: number;
  /**
   * Installs first seen on `day`. `null` when the served series predates the
   * field — it was added to the wire without a schema bump, so a CDN-cached
   * response from an older ingest legitimately lacks it. Consumers treat null
   * as "not published", not as zero.
   */
  readonly newInstalls: number | null;
  readonly lifetimeInstalls: number;
  readonly byVersion: Readonly<Record<string, number>>;
  readonly byOs: Readonly<Record<string, number>>;
  readonly byArch: Readonly<Record<string, number>>;
};

export type DocsAnalyticsSeries = {
  readonly from: string;
  readonly to: string;
  readonly points: readonly SeriesPoint[];
  readonly updatedAt: string;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseCounts(value: unknown): Record<string, number> | null {
  if (!isRecord(value)) return null;
  const counts: Record<string, number> = {};
  for (const [bucket, raw] of Object.entries(value)) {
    if (typeof raw !== "number" || !Number.isFinite(raw) || raw < 0) return null;
    counts[bucket] = Math.floor(raw);
  }
  return counts;
}

/**
 * A real calendar date, not merely the right shape.
 *
 * The format check alone accepts `2026-13-45` and `2026-00-00`, which
 * `Date.parse` returns NaN for. That NaN reaches the x-scale and every SVG path
 * on the chart becomes `MNaN,NaN` — which browsers drop silently, so the plot
 * disappears with no error anywhere.
 */
function isCalendarDay(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

function parsePoint(value: unknown): SeriesPoint | null {
  if (!isRecord(value)) return null;
  const { day, activeInstalls, lifetimeInstalls } = value;
  if (typeof day !== "string" || !isCalendarDay(day)) return null;
  if (typeof activeInstalls !== "number" || !Number.isFinite(activeInstalls)) return null;
  if (typeof lifetimeInstalls !== "number" || !Number.isFinite(lifetimeInstalls)) return null;
  const byVersion = parseCounts(value.byVersion);
  if (!byVersion) return null;
  // Held to the same standard as byVersion: one malformed breakdown makes the
  // whole day untrustworthy rather than silently drawing a partial chart.
  const byOs = parseCounts(value.byOs);
  if (!byOs) return null;
  const byArch = parseCounts(value.byArch);
  if (!byArch) return null;
  // Optional by design — see the field's own comment. Absent or malformed both
  // read as "not published"; a malformed one is not allowed to poison the day.
  const rawNew = value.newInstalls;
  const newInstalls =
    typeof rawNew === "number" && Number.isFinite(rawNew) && rawNew >= 0
      ? Math.floor(rawNew)
      : null;
  return {
    day,
    activeInstalls: Math.max(0, Math.floor(activeInstalls)),
    newInstalls,
    lifetimeInstalls: Math.max(0, Math.floor(lifetimeInstalls)),
    byVersion,
    byOs,
    byArch,
  };
}

export function parseDocsAnalyticsSeries(raw: unknown): DocsAnalyticsSeries | null {
  if (!isRecord(raw)) return null;
  const { from, to, updatedAt, points } = raw;
  // The window is held to the same standard as the points inside it. It is
  // rendered as the axis labels, so a malformed bound prints as the range the
  // chart claims to cover, and a reversed pair describes a window that ran
  // backwards. Every point is already rejected on a bad day; the window that
  // frames them cannot be the one thing taken on trust.
  if (typeof from !== "string" || !isCalendarDay(from)) return null;
  if (typeof to !== "string" || !isCalendarDay(to)) return null;
  if (from > to) return null;
  if (typeof updatedAt !== "string") return null;
  if (!Array.isArray(points) || points.length === 0) return null;

  const parsed: SeriesPoint[] = [];
  for (const point of points) {
    const next = parsePoint(point);
    // One malformed day makes the whole window untrustworthy: a chart drawn from
    // a partially parsed series would quietly misstate a trend.
    if (!next) return null;
    // Strictly ascending. Both stores already order by day, but this is the
    // trust boundary for an HTTP response, and the x-scale positions points by
    // date — an out-of-order day yields a NEGATIVE offset and paints its mark
    // outside the plot, which `overflow: visible` then shows over the page.
    // A duplicate day is equally untrustworthy: the window would double-count.
    const previous = parsed.at(-1);
    if (previous && previous.day >= next.day) return null;
    parsed.push(next);
  }
  return { from, to, updatedAt, points: parsed };
}

export function resolveAnalyticsSeriesUrl(): string {
  const daily = resolveAnalyticsMetricsUrl();
  if (!daily) return "";
  return daily.replace(/daily\.json$/, "series.json");
}

export async function fetchDocsAnalyticsSeries(options?: {
  readonly url?: string;
  readonly fetchImpl?: typeof fetch;
}): Promise<DocsAnalyticsSeries | null> {
  const url = options?.url ?? resolveAnalyticsSeriesUrl();
  if (!url) return null;
  const json = await fetchAnalyticsJson(url, options?.fetchImpl ?? fetch);
  return parseDocsAnalyticsSeries(json);
}
