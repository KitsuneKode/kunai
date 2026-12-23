import { PageHead } from "@/components/layout/page-head";
import { ReleaseTimeline } from "@/components/releases/release-timeline";
import { buildPageMetadata } from "@/lib/page-metadata";
import { RELEASE_FEED_PATH } from "@/lib/release-feed";
import { releaseNotesArtifacts } from "@/lib/release-notes";
import type { Metadata } from "next";
import Link from "next/link";

export const dynamic = "force-static";

const page: Metadata = buildPageMetadata({
  title: "Kunai releases: what is new in each version",
  absoluteTitle: true,
  description:
    "What changed in every version of Kunai, newest first: new features, fixes and sources, and how to update to the latest release or go back to the one before.",
  socialDescription: "What changed in every version of Kunai.",
  path: "/releases",
  socialImage: "segment",
});

export const metadata: Metadata = {
  ...page,
  alternates: { ...page.alternates, types: { "application/rss+xml": RELEASE_FEED_PATH } },
};

export default function ReleaseNotesPage() {
  return (
    <main id="content">
      <PageHead color="series" print="fireworks" title="Kunai releases">
        <p className="lead">
          What changed in each version. Run <code>kunai upgrade</code> to get the newest one.
          Something got worse?{" "}
          <Link href="/feedback" className="link">
            Tell us
          </Link>
          . To hear about new versions, follow the{" "}
          <a href={RELEASE_FEED_PATH} className="link">
            release feed
          </a>
          .
        </p>
      </PageHead>
      <div className="kunai-home band band__in">
        <ReleaseTimeline releases={releaseNotesArtifacts} />
      </div>
    </main>
  );
}
