import HomePageShell from "@/app/(home)/home-page-shell";
import { serializeJsonLd, softwareApplicationJsonLd, websiteJsonLd } from "@/lib/json-ld";
import { buildPageMetadata } from "@/lib/page-metadata";
import { latestReleaseNotesArtifact } from "@/lib/release-notes";
import type { Metadata } from "next";

/**
 * The one string most people read before deciding whether to keep reading.
 *
 * It used to say "terminal client for third-party streams", which describes the
 * architecture to someone who already knows what Kunai is. What it plays —
 * anime, series, movies, YouTube — is both the thing a visitor wants to know
 * and the thing anyone searching for this would actually type.
 */
const HOME_DESCRIPTION =
  "Search anime, films, series and YouTube from your terminal, check the stream plays, and watch it in mpv. Resume, share a moment and download. Free and open source.";

export const metadata: Metadata = buildPageMetadata({
  title: "Kunai: watch anime, films, series and YouTube in mpv",
  absoluteTitle: true,
  description: HOME_DESCRIPTION,
  socialDescription: "Type a title in your terminal, watch it in mpv.",
  path: "/",
});

export default function HomePage() {
  const jsonLd = [
    websiteJsonLd(),
    softwareApplicationJsonLd({
      version: latestReleaseNotesArtifact()?.version,
      description: HOME_DESCRIPTION,
    }),
  ];

  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: serializeJsonLd(jsonLd) }}
      />
      <HomePageShell />
    </>
  );
}
