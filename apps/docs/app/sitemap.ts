import path from "node:path";

import { indexableReleaseNotesArtifacts, releasePath } from "@/lib/release-notes";
import { docsSiteUrl } from "@/lib/site";
import { source } from "@/lib/source";
import { createDocLastModified } from "@/scripts/doc-last-modified";
import type { MetadataRoute } from "next";

export const dynamic = "force-static";

/** The files whose words make each hand-written page, relative to the repo root. */
const PAGE_FILES = {
  "": ["apps/docs/lib/home-content.ts", "apps/docs/app/(home)/home-page-shell.tsx"],
  "/support": [
    "apps/docs/app/support/page.tsx",
    "apps/docs/lib/support.ts",
    "apps/docs/lib/sponsors.ts",
  ],
  "/help": ["apps/docs/lib/help-content.ts"],
  "/phone": ["apps/docs/app/phone/page.tsx"],
  "/privacy": ["apps/docs/app/privacy/page.tsx"],
} as const;

type LastModified = ReturnType<typeof createDocLastModified>;

/** The newest commit to any of a page's files, or nothing when history is missing. */
async function newestChange(
  lastModified: LastModified,
  files: readonly string[],
): Promise<Date | undefined> {
  const dates = (await Promise.all(files.map(lastModified))).filter((date) => date !== undefined);
  return dates.toSorted((a, b) => b.getTime() - a.getTime())[0];
}

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const pages = source.getPages();
  const lastModified = createDocLastModified(
    path.resolve(/* turbopackIgnore: true */ process.cwd(), "../.."),
  );
  // Withdrawn releases keep their page but leave the sitemap: the point of a
  // withdrawal is to stop people arriving at that version.
  const releases = indexableReleaseNotesArtifacts();

  // lastModified only carries dates with a real source of truth: release
  // pages get their publishedAt, and every other page the last commit to the
  // files its words live in. No history, no date. /analytics and /feedback carry noindex and stay
  // out of the sitemap entirely. No priority/changefreq: crawlers ignore both.
  const releaseDates = releases
    .map((release) => release.publishedAt ?? release.date)
    .filter((date): date is string => Boolean(date))
    .map((date) => new Date(date).getTime())
    .filter((time) => Number.isFinite(time));
  const latestRelease = releaseDates.length ? Math.max(...releaseDates) : null;

  const pagesByHand = await Promise.all(
    Object.entries(PAGE_FILES).map(async ([url, files]) => ({
      url: `${docsSiteUrl}${url}`,
      lastModified: await newestChange(lastModified, files),
    })),
  );

  return [
    ...pagesByHand,
    {
      url: `${docsSiteUrl}/releases`,
      lastModified: latestRelease ? new Date(latestRelease) : undefined,
    },
    ...releases.map((release) => ({
      url: `${docsSiteUrl}${releasePath(release.tag)}`,
      lastModified: release.publishedAt ?? release.date ?? undefined,
    })),
    ...pages.map((page) => ({
      url: `${docsSiteUrl}${page.url}`,
      lastModified: page.data.lastModified,
    })),
  ];
}
