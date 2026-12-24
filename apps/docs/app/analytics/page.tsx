/* eslint-disable import/no-unassigned-import */
import "../styles/charts.css";
/* eslint-enable import/no-unassigned-import */
import { NpmSection } from "@/components/analytics/npm-downloads";
import { TrendSection } from "@/components/analytics/trend-section";
import { BreakdownSection, TrustSection, UsagePanel } from "@/components/analytics/usage-panel";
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
  // All three are optional: the page renders whichever endpoints can supply.
  const [metrics, series, npm] = await Promise.all([
    fetchDocsAnalyticsMetrics(),
    fetchDocsAnalyticsSeries(),
    fetchNpmDownloads(),
  ]);
  // This async server route samples the request clock once per ISR generation.
  // Freezing it at module load would hide an ingest outage behind a fresh badge.
  // oxlint-disable-next-line react/purity
  const nowMs = Date.now();

  return (
    /*
      `@container/analytics` is the query context every card below resolves
      against. The cards deliberately size to this column rather than the
      viewport: the docs shell can put a sidebar beside them, and a viewport
      breakpoint would flip a four-up row to two columns while the column
      itself never changed width.
    */
    <main id="content">
      <PageHead color="series" title="Usage counts">
        <p className="lead">How many people use Kunai, counted only from those who said yes.</p>
      </PageHead>
      <div className="kunai-home band band__in @container/analytics flex flex-col gap-8">
        <UsagePanel metrics={metrics} series={series} nowMs={nowMs} />
        <TrendSection series={series} />
        <NpmSection series={npm} />
        <BreakdownSection metrics={metrics} />
        <TrustSection />
      </div>
    </main>
  );
}
