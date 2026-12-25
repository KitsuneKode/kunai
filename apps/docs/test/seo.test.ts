import { describe, expect, test } from "bun:test";
import fs from "node:fs";
import path from "node:path";

import { docNavEntries } from "../lib/doc-navigation";
import { navGroupForHref } from "../lib/doc-page-nav";
import { source } from "../lib/source";

const DOCS_APP_ROOT = path.resolve(import.meta.dir, "..");
const PUBLISHED_DOCS_ROOT = path.resolve(DOCS_APP_ROOT, "../../docs");

function docFilePath(page: { readonly data: { readonly info: { readonly path: string } } }) {
  return path.resolve(PUBLISHED_DOCS_ROOT, page.data.info.path);
}

function readDocFile(page: { readonly data: { readonly info: { readonly path: string } } }) {
  return fs.readFileSync(docFilePath(page), "utf-8");
}

function readFrontmatter(filePath: string): { title?: string; description?: string } {
  const content = fs.readFileSync(filePath, "utf-8");
  const match = content.match(/^---\r?\n([\s\S]*?)\r?\n---/);
  if (!match?.[1]) return {};
  const block = match[1];
  const title = block.match(/^title:\s*(.+)$/m)?.[1]?.trim();
  const description = block.match(/^description:\s*(.+)$/m)?.[1]?.trim();
  return { title, description };
}

function readYamlSymptoms(): { id: string; anchor: string }[] {
  const yamlPath = path.resolve(DOCS_APP_ROOT, "../../docs/troubleshooting-symptoms.yaml");
  const content = fs.readFileSync(yamlPath, "utf-8");
  const anchors: { id: string; anchor: string }[] = [];
  let currentId = "";
  for (const line of content.split("\n")) {
    const idMatch = line.match(/^\s*- id:\s*(.+)$/);
    if (idMatch?.[1]) {
      currentId = idMatch[1];
      continue;
    }
    const anchorMatch = line.match(/^\s*anchor:\s*(.+)$/);
    if (anchorMatch?.[1] && currentId) {
      anchors.push({ id: currentId, anchor: anchorMatch[1] });
    }
  }
  return anchors;
}

describe("docs SEO drift", () => {
  test("sitemap pages have unique titles and descriptions in frontmatter", () => {
    const pages = source.getPages();
    const titles = new Set<string>();
    const descriptions = new Set<string>();

    for (const page of pages) {
      const { title, description } = readFrontmatter(docFilePath(page));

      expect(title && title.length > 0).toBe(true);
      expect(description && description.length > 0).toBe(true);
      expect(titles.has(title!)).toBe(false);
      titles.add(title!);
      expect(descriptions.has(description!)).toBe(false);
      descriptions.add(description!);
    }
  });

  test("search titles fit a results page and are never shared by two pages", () => {
    const seen = new Set<string>();
    for (const page of source.getPages()) {
      const searchTitle = readDocFile(page).match(/^searchTitle: "?(.*?)"?$/m)?.[1];
      if (searchTitle === undefined) continue;
      expect(searchTitle.length, searchTitle).toBeLessThanOrEqual(60);
      expect(seen.has(searchTitle), searchTitle).toBe(false);
      seen.add(searchTitle);
    }
    expect(seen.size).toBeGreaterThan(5);
  });

  test("every sitemap page has internal doc links in body, a related-guides grid, or is a hub", () => {
    const pages = source.getPages();
    for (const page of pages) {
      const content = readDocFile(page);
      const internalLinks = (content.match(/\/docs\/[^\s")]+/g) ?? []).length;
      const isHub = page.data.info.path.endsWith("index.mdx");
      // `RelatedDocLinks` renders same-group nav entries as internal links on
      // every grouped page, so a grouped page satisfies the rule even when its
      // prose carries few inline links.
      const group = navGroupForHref(page.url);
      const hasRelatedGrid =
        group !== null &&
        docNavEntries.some((entry) => entry.group === group && entry.href !== page.url);
      expect(internalLinks >= 2 || isHub || hasRelatedGrid).toBe(true);
    }
  });

  test("llms.txt page lines use title link description format", async () => {
    const { GET } = await import("../app/llms.txt/route");
    const response = await GET();
    const text = await response.text();
    const pageLines = text
      .split("\n")
      .filter((line) => line.startsWith("- [") && line.includes("]("));

    expect(pageLines.length).toBeGreaterThan(10);
    const linePattern = /^- \[.+\]\(.+\): .+$/;
    for (const line of pageLines) {
      expect(linePattern.test(line)).toBe(true);
    }
  });

  test("troubleshooting FAQ anchors exist in MDX", () => {
    const troubleshooting = readDocFile(
      source.getPages().find((page) => page.data.info.path === "users/troubleshooting.mdx")!,
    );
    for (const symptom of readYamlSymptoms()) {
      expect(troubleshooting.toLowerCase()).toContain(symptom.anchor.toLowerCase());
    }
  });
});
