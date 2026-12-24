import HomePageShell from "@/app/(home)/home-page-shell";
import { JsonLd } from "@/components/layout/json-ld";
import { homeQuestions } from "@/lib/home-content";
import { faqPageJsonLd, softwareApplicationJsonLd, websiteJsonLd } from "@/lib/json-ld";
import { buildPageMetadata } from "@/lib/page-metadata";
import { latestReleaseNotesArtifact } from "@/lib/release-notes";
import type { Metadata, Viewport } from "next";

/** Hourly, so a week-long sponsor starts and ends on its Monday without a deploy. */
export const revalidate = 3600;

/** The one string most people read before deciding whether to open the page. */
const HOME_DESCRIPTION =
  "Find films, series, anime and YouTube in your terminal. Kunai is free and open source. Watch in mpv and resume later on Linux, macOS or Windows.";

export const metadata: Metadata = buildPageMetadata({
  title: "Kunai | Films, series, anime and YouTube in your terminal",
  absoluteTitle: true,
  description: HOME_DESCRIPTION,
  socialDescription:
    "Kunai opens films, series, anime and YouTube in mpv or VLC. Free and open source.",
  path: "/",
});

/** The browser's own bars take the color the page opens in. */
export const viewport: Viewport = { themeColor: "#ebc95c" };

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
          faqPageJsonLd(homeQuestions),
        ]}
      />
      <HomePageShell />
    </>
  );
}
