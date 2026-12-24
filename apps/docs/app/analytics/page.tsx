/* eslint-disable import/no-unassigned-import */
import "../styles/usage.css";
/* eslint-enable import/no-unassigned-import */
import {
  Downloads,
  EachDay,
  Parts,
  SmallPrint,
  usageHeadline,
  usageLead,
  WhatIsSent,
} from "@/components/analytics/usage";
import { PageHead } from "@/components/layout/page-head";
import { fetchDocsAnalyticsMetrics } from "@/lib/analytics-metrics";
import { fetchNpmDownloads } from "@/lib/analytics-npm";
import { fetchDocsAnalyticsSeries } from "@/lib/analytics-series";
import { buildPageMetadata } from "@/lib/page-metadata";
import type { Metadata } from "next";

export const revalidate = 3600;

export const metadata: Metadata = buildPageMetadata({
  title: "Kunai usage analytics: public install pulse by version and OS",
  absoluteTitle: true,
  description:
    "How many people use Kunai, by day, version and system. Counted only when someone says yes, with the exact message it sends and what it never includes.",
  socialDescription: "Totals only. Never what anyone watched or searched for.",
  noindex: true,
  path: "/analytics",
});

export default async function AnalyticsPage() {
  // Any of the three can be missing. The page shows the rest.
  const [metrics, series, npm] = await Promise.all([
    fetchDocsAnalyticsMetrics(),
    fetchDocsAnalyticsSeries(),
    fetchNpmDownloads(),
  ]);
  // Read once each time the page is made, so late counts are called late.
  // oxlint-disable-next-line react/purity
  const nowMs = Date.now();

  return (
    <main id="content">
      <PageHead color="series" title={usageHeadline(metrics)} print="fireworks">
        <p className="lead">{usageLead(metrics, nowMs)}</p>
      </PageHead>
      <div className="band band__in usage">
        <EachDay series={series} />
        <Parts metrics={metrics} />
        <Downloads series={npm} />
        <WhatIsSent />
        <SmallPrint />
      </div>
    </main>
  );
}
