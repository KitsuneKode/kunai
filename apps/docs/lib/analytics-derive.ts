/** What the usage page works out from the published counts. Small groups were already folded away by the server. */

import { RESIDUAL_LABEL, type SeriesPoint } from "./analytics-series";

export type ReleaseMarker = {
  /** The release's calendar day, `YYYY-MM-DD`, as it sits on the x-axis. */
  readonly day: string;
  readonly tag: string;
};

/**
 * Releases that fall inside the plotted window, oldest first.
 *
 * A marker outside the axis domain would either clip or stretch the domain, so
 * only releases between the first and last plotted day are returned. Two
 * releases on one day collapse to the later-listed tag: a vertical line carries
 * one label, and the day is what the reader is locating.
 */
export function releaseMarkers(
  points: readonly SeriesPoint[],
  releases: readonly { readonly date: string | null; readonly tag: string }[],
): readonly ReleaseMarker[] {
  const first = points[0]?.day;
  const last = points.at(-1)?.day;
  if (!first || !last) return [];
  const byDay = new Map<string, ReleaseMarker>();
  for (const release of releases) {
    const day = release.date?.slice(0, 10);
    if (!day || !/^\d{4}-\d{2}-\d{2}$/.test(day)) continue;
    if (day < first || day > last) continue;
    byDay.set(day, { day, tag: release.tag });
  }
  return [...byDay.values()].sort((a, b) => a.day.localeCompare(b.day));
}

/**
 * Display names for the closed `os` keyspace. `darwin`/`win32` are platform
 * identifiers, not names a reader should have to decode. Anything outside the
 * known set passes through unchanged — the same call is safe on version and
 * arch buckets, whose labels are already the right display form.
 */
export function platformLabel(key: string): string {
  switch (key) {
    case "linux":
      return "Linux";
    case "darwin":
      return "macOS";
    case "win32":
      return "Windows";
    case "android":
      return "Android";
    case RESIDUAL_LABEL:
      return "Other";
    default:
      return key;
  }
}

/** Median of a list, or 0 for an empty one. */
export function median(values: readonly number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  const upper = sorted[mid] ?? 0;
  return sorted.length % 2 === 1 ? upper : ((sorted[mid - 1] ?? 0) + upper) / 2;
}

/** Round up to a "nice" axis number: 1, 1.5, 2, 2.5, 3, 4, 5, 6, 8 times a power of ten. */
export function niceCeil(value: number): number {
  if (!(value > 0)) return 1;
  const magnitude = 10 ** Math.floor(Math.log10(value));
  const step = [1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10].find(
    (candidate) => candidate * magnitude >= value,
  );
  return (step ?? 10) * magnitude;
}

export type AxisCap = {
  /** Top of the y-axis. */
  readonly cap: number;
  /** True when the tallest value was cut off by the cap rather than fitted. */
  readonly clipped: boolean;
};

/**
 * Where to stop a count axis so ordinary days stay readable.
 *
 * A launch day that is thirty times a normal day flattens every other bar to a
 * hairline when the axis is fitted to it. When one value exceeds both a floor of
 * 20 and four times the next highest, the axis is fitted to the rest instead and
 * the outlier is drawn cut off at the top. The caller must label the cut bar with
 * its real value; a clipped bar with no number is a lie by omission.
 */
export function robustAxisCap(values: readonly number[]): AxisCap {
  const sorted = [...values].sort((a, b) => b - a);
  const top = sorted[0] ?? 0;
  const next = sorted[1] ?? 0;
  if (top > 20 && top > next * 4) {
    return { cap: niceCeil(Math.max(next, 1) * 1.25), clipped: true };
  }
  return { cap: niceCeil(Math.max(top, 1)), clipped: false };
}
