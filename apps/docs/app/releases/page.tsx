import { ReleaseInstallPanel } from "@/components/releases/release-install-panel";
import { ReleaseTimeline } from "@/components/releases/release-timeline";
import { buildPageMetadata } from "@/lib/page-metadata";
import { RELEASE_FEED_PATH } from "@/lib/release-feed";
import { latestReleaseNotesArtifact, releaseNotesArtifacts } from "@/lib/release-notes";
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
  const releases = releaseNotesArtifacts;
  const latest = latestReleaseNotesArtifact();

  return (
    <main
      id="content"
      className="kunai-home relative mx-auto flex w-full max-w-5xl flex-1 flex-col gap-10 px-6 py-14 md:px-10"
    >
      <header className="border-fd-border flex flex-col gap-4 border-b pb-8">
        <h1 className="kunai-display-title max-w-none text-4xl md:text-5xl">Kunai releases</h1>
        <p className="text-fd-muted-foreground max-w-3xl text-base leading-7">
          What changed in each version. Run <code className="font-mono text-sm">kunai upgrade</code>{" "}
          to get the newest one. Something got worse?{" "}
          <Link href="/feedback" className="text-fd-primary underline underline-offset-4">
            Tell us
          </Link>
          . To hear about new versions, follow the{" "}
          <a href={RELEASE_FEED_PATH} className="text-fd-primary underline underline-offset-4">
            release feed
          </a>
          .
        </p>
      </header>

      {latest ? <ReleaseInstallPanel release={latest} showCanonical /> : null}

      <ReleaseTimeline releases={releases} />
    </main>
  );
}
