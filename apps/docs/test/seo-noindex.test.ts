import { describe, expect, test } from "bun:test";
import path from "node:path";

import { metadata as homeMetadata } from "../app/(home)/page";
import { metadata as analyticsMetadata } from "../app/analytics/page";
import { metadata as feedbackMetadata } from "../app/feedback/page";
import sitemap from "../app/sitemap";
import { buildPageMetadata } from "../lib/page-metadata";
import { docsCanonicalUrl, docsSiteUrl } from "../lib/site";
import { createDocLastModified } from "../scripts/doc-last-modified";

describe("noindex utility pages", () => {
  test("/analytics and /feedback declare noindex but stay followable", () => {
    for (const metadata of [analyticsMetadata, feedbackMetadata]) {
      expect(metadata.robots).toMatchObject({ index: false, follow: true });
    }
  });

  test("/analytics and /feedback are out of the sitemap", async () => {
    const urls = (await sitemap()).map((entry) => entry.url);
    expect(urls).not.toContain(`${docsSiteUrl}/analytics`);
    expect(urls).not.toContain(`${docsSiteUrl}/feedback`);
    // Reachable neighbours keep their entries.
    expect(urls).toContain(`${docsSiteUrl}/support`);
    expect(urls).toContain(`${docsSiteUrl}/privacy`);
  });
});

describe("canonical + robots through buildPageMetadata", () => {
  test("sitemap URLs are unique public canonicals and home carries only the date of its own words", async () => {
    const entries = await sitemap();
    expect(new Set(entries.map((entry) => entry.url)).size).toBe(entries.length);
    expect(
      entries.every(
        (entry) => entry.url.startsWith(`${docsSiteUrl}/`) || entry.url === docsSiteUrl,
      ),
    ).toBe(true);
    const root = path.resolve(import.meta.dir, "../../..");
    const dateOf = createDocLastModified(root);
    const own = await Promise.all(
      ["lib/home-content.ts", "app/(home)/home-page-shell.tsx"].map((file) =>
        dateOf(`apps/docs/${file}`),
      ),
    );
    const home = entries.find((entry) => entry.url === docsSiteUrl)?.lastModified;
    // A shallow clone knows no dates, and then the page claims none.
    expect(home).toEqual(
      own.filter((date) => date !== undefined).toSorted((a, b) => b.getTime() - a.getTime())[0],
    );
  });

  test("every page metadata carries its own canonical URL", () => {
    const metadata = buildPageMetadata({
      title: "Troubleshooting",
      description: "Fix things.",
      path: "/docs/users/troubleshooting",
    });
    expect(metadata.alternates?.canonical).toBe(docsCanonicalUrl("/docs/users/troubleshooting"));
  });

  test("noindex flows to robots while follow stays on", () => {
    const metadata = buildPageMetadata({
      title: "Withdrawn",
      description: "Withdrawn release.",
      path: "/releases/v0.0.0",
      noindex: true,
    });
    expect(metadata.robots).toMatchObject({ index: false, follow: true });
  });
});

describe("home title", () => {
  test("stays within the 60 character SERP budget", () => {
    const absolute =
      typeof homeMetadata.title === "object" && homeMetadata.title !== null
        ? (homeMetadata.title as { absolute?: string }).absolute
        : undefined;
    expect(absolute).toBeDefined();
    expect(absolute!.length).toBeLessThanOrEqual(60);
  });
});
