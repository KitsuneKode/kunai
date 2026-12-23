import HomePageShell from "@/app/(home)/home-page-shell";
import { JsonLd } from "@/components/layout/json-ld";
import recording from "@/lib/generated-recording.json";
import { softwareApplicationJsonLd, videoObjectJsonLd, websiteJsonLd } from "@/lib/json-ld";
import { buildPageMetadata } from "@/lib/page-metadata";
import { latestReleaseNotesArtifact } from "@/lib/release-notes";
import type { Metadata } from "next";

/**
 * The one string most people read before deciding whether to open the page.
 *
 * It names the four things people search for and the place they are typing it,
 * "terminal", because that is how anyone looking for this phrases it. See the
 * keyword map in `.docs/research/2026-12-23-site-research.md`.
 */
const HOME_DESCRIPTION =
  "Search anime, films, series and YouTube in your terminal and watch in mpv. Kunai checks that a stream plays first. Free, open source, for Linux, macOS and Windows.";

export const metadata: Metadata = buildPageMetadata({
  title: "Kunai: watch anime, films and YouTube in your terminal",
  absoluteTitle: true,
  description: HOME_DESCRIPTION,
  socialDescription: "Type a title in your terminal, watch it in mpv.",
  path: "/",
  socialVideo: true,
});

export default function HomePage() {
  return (
    <>
      <JsonLd
        data={[
          websiteJsonLd(),
          softwareApplicationJsonLd({
            version: latestReleaseNotesArtifact()?.version,
            description: HOME_DESCRIPTION,
          }),
          videoObjectJsonLd({
            name: "Kunai finds a film and plays it in mpv",
            description: "A search in Kunai inside Kitty, which then plays the film in mpv.",
            recordedOn: recording.recordedOn,
            seconds: recording.seconds,
          }),
        ]}
      />
      <HomePageShell />
    </>
  );
}
