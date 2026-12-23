import { releaseOneLineSummary, releasePath, type ReleaseNotesArtifact } from "@/lib/release-notes";
import { docsCanonicalUrl } from "@/lib/site";

export const RELEASE_FEED_PATH = "/releases/feed.xml";

const ESCAPES = new Map([
  ["&", "&amp;"],
  ["<", "&lt;"],
  [">", "&gt;"],
  ['"', "&quot;"],
  ["'", "&apos;"],
]);

function escapeXml(text: string): string {
  return text.replace(/[&<>"']/g, (character) => ESCAPES.get(character) ?? character);
}

/** RSS 2.0, newest first. Only released versions, so nobody is told of one they cannot get. */
export function releaseFeed(releases: readonly ReleaseNotesArtifact[]): string {
  const items = releases.flatMap((release) => {
    const published = new Date(release.publishedAt ?? release.date ?? "");
    if (release.status !== "published" || Number.isNaN(published.getTime())) return [];
    const url = escapeXml(docsCanonicalUrl(releasePath(release.tag)));
    return [
      "    <item>",
      `      <title>${escapeXml(release.title)}</title>`,
      `      <link>${url}</link>`,
      `      <guid>${url}</guid>`,
      `      <pubDate>${published.toUTCString()}</pubDate>`,
      `      <description>${escapeXml(releaseOneLineSummary(release))}</description>`,
      "    </item>",
    ];
  });
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">',
    "  <channel>",
    "    <title>Kunai releases</title>",
    `    <link>${escapeXml(docsCanonicalUrl("/releases"))}</link>`,
    `    <atom:link href="${escapeXml(docsCanonicalUrl(RELEASE_FEED_PATH))}" rel="self" type="application/rss+xml"/>`,
    "    <description>What changed in each version of Kunai.</description>",
    "    <language>en</language>",
    ...items,
    "  </channel>",
    "</rss>",
    "",
  ].join("\n");
}
