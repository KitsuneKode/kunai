import { median, platformLabel, releaseMarkers, robustAxisCap } from "@/lib/analytics-derive";
import { rankShareBuckets, type DocsAnalyticsMetrics } from "@/lib/analytics-metrics";
import type { NpmDownloadSeries } from "@/lib/analytics-npm";
import type { DocsAnalyticsSeries } from "@/lib/analytics-series";
import { publishedReleaseNotesArtifacts } from "@/lib/release-notes";
import Link from "next/link";

import { DayChart } from "./day-chart";

/** The count is made once a day, so one missed day is normal and two are not. */
export const OLD_AFTER_MS = 48 * 60 * 60 * 1000;

const longDay = (day: string) =>
  new Date(`${day}T00:00:00Z`).toLocaleDateString("en-US", {
    month: "long",
    day: "numeric",
    timeZone: "UTC",
  });
const installs = (count: number) =>
  `${count.toLocaleString("en-US")} ${count === 1 ? "install" : "installs"}`;

/** The one number of the page, for its headline. */
export function usageHeadline(metrics: DocsAnalyticsMetrics | null): string {
  return metrics ? `${installs(metrics.lifetimeInstalls)} said yes` : "Usage counts";
}

export function usageLead(metrics: DocsAnalyticsMetrics | null, nowMs: number): string {
  if (!metrics) return "The counts could not be loaded. Try again in an hour.";
  const old = nowMs - Date.parse(metrics.updatedAt) > OLD_AFTER_MS;
  const ran = metrics.activeInstalls === 0 ? "none" : metrics.activeInstalls;
  const late = old ? " Newer counts are late." : "";
  return `Kunai asks before it counts anyone. On ${longDay(metrics.day)}, ${ran} of them opened it.${late}`;
}

export function EachDay({ series }: { readonly series: DocsAnalyticsSeries | null }) {
  if (!series || series.points.length < 2) return null;
  const releases = new Map(
    releaseMarkers(
      series.points,
      publishedReleaseNotesArtifacts().map(({ date, tag }) => ({ date, tag })),
    ).map(({ day, tag }) => [day, tag]),
  );
  const values = series.points.map((point) => point.activeInstalls);
  return (
    <section data-kind="series">
      <h2 className="big big--2">Who opened Kunai</h2>
      <p>On a typical day, {installs(Math.round(median(values)))}.</p>
      <DayChart
        label="Installs that opened Kunai, by day"
        unit={{ one: "install", many: "installs" }}
        top={robustAxisCap(values).cap}
        days={series.points.map((point) => ({
          day: point.day,
          value: point.activeInstalls,
          detail: point.newInstalls ? `${point.newInstalls} for the first time` : undefined,
          release: releases.get(point.day),
        }))}
      />
      <details className="usage__table">
        <summary>Every day as a table</summary>
        <table>
          <thead>
            <tr>
              <th scope="col">Day</th>
              <th scope="col">Opened Kunai</th>
              <th scope="col">First time</th>
              <th scope="col">So far</th>
            </tr>
          </thead>
          <tbody>
            {series.points.toReversed().map((point) => (
              <tr key={point.day}>
                <th scope="row">{point.day}</th>
                <td>{point.activeInstalls}</td>
                <td>{point.newInstalls ?? "–"}</td>
                <td>{point.lifetimeInstalls}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </section>
  );
}

const PARTS = [
  ["Version", "byVersion"],
  ["System", "byOs"],
  ["Processor", "byArch"],
] as const;

export function Parts({ metrics }: { readonly metrics: DocsAnalyticsMetrics | null }) {
  if (!metrics || metrics.activeInstalls === 0) return null;
  const parts = PARTS.map(([name, key]) => ({ name, rows: rankShareBuckets(metrics[key]) })).filter(
    ({ rows }) => rows.some((row) => !row.residual),
  );
  return (
    <section data-kind="films">
      <h2 className="big big--2">What they run</h2>
      {parts.length === 0 ? (
        <p>
          Too few to show. A version or a system is named once five installs share it, so no one can
          be picked out.
        </p>
      ) : (
        <div className="usage__parts">
          {parts.map(({ name, rows }) => (
            <table key={name}>
              <caption>{name}</caption>
              <tbody>
                {rows.map((row) => (
                  <tr key={row.label}>
                    <th scope="row">
                      {row.residual ? "Fewer than five each" : platformLabel(row.label)}
                    </th>
                    <td>
                      <span style={{ width: `${row.share * 70}%` }} />
                      {row.count}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          ))}
        </div>
      )}
    </section>
  );
}

export function Downloads({ series }: { readonly series: NpmDownloadSeries | null }) {
  if (!series) return null;
  // npm fills in the newest days late. Until then they read as none.
  const counted = series.points.slice(
    0,
    series.points.findLastIndex((point) => point.downloads > 0) + 1,
  );
  if (counted.length < 2) return null;
  const values = counted.map((point) => point.downloads);
  const total = values.reduce((sum, value) => sum + value, 0);
  return (
    <section data-kind="anime">
      <h2 className="big big--2">{total.toLocaleString("en-US")} downloads from npm</h2>
      <p>
        In the last {series.points.length} days. npm counts updates and robots too, so these are not
        people. The other ways to install are not in here.
      </p>
      <DayChart
        label="Downloads from npm, by day"
        unit={{ one: "download", many: "downloads" }}
        top={robustAxisCap(values).cap}
        days={counted.map((point) => ({ day: point.day, value: point.downloads }))}
      />
    </section>
  );
}

const MESSAGE = `{
  "id": "<a code made from a random id, new every month>",
  "cohort": "<the month you said yes>",
  "day": "<YYYY-MM-DD>",
  "version": "<Kunai's version>",
  "os": "<linux | darwin | win32 | android>",
  "arch": "<x64 | arm64>"
}`;

export function WhatIsSent() {
  return (
    <section className="usage__sent">
      <div>
        <h2 className="big big--2">This is all it sends</h2>
        <p>
          Once a day, and only after you said yes. Titles, searches, sources and links are never in
          it, and the server refuses a message that has anything more.
        </p>
        <ul>
          <li>
            <code>/analytics</code> turns it on or off
          </li>
          <li>
            <code>/analytics show</code> prints your own message
          </li>
          <li>
            <code>DO_NOT_TRACK=1</code> stops it whatever the setting says
          </li>
        </ul>
        <p>
          <Link href="/docs/users/reliability-and-privacy#usage-analytics">
            Everything about your data
          </Link>
        </p>
      </div>
      <pre>{MESSAGE}</pre>
    </section>
  );
}

export function SmallPrint() {
  return (
    <section className="usage__print">
      <h2 className="big big--2">Before you quote a number</h2>
      <dl>
        <div>
          <dt>Installs, not people</dt>
          <dd>
            Someone with two computers counts twice. Turning counting off and on again counts as a
            new install.
          </dd>
        </div>
        <div>
          <dt>Fewer than the truth</dt>
          <dd>Everyone who said no, or was never asked, is missing.</dd>
        </div>
        <div>
          <dt>Anyone could fake it</dt>
          <dd>
            No address and no name is kept, so a false message cannot be told from a real one.
          </dd>
        </div>
        <div>
          <dt>Days end at midnight in India</dt>
          <dd>
            That is 18:30 UTC. Before September 15, 2026 they ended at midnight UTC, and September
            14 was 18.5 hours long.
          </dd>
        </div>
      </dl>
    </section>
  );
}
