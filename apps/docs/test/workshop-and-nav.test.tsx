import { describe, expect, test } from "bun:test";

import { renderToStaticMarkup } from "react-dom/server";

import { ProjectCard } from "../components/home/workshop-showcase";
import { SiteFooter } from "../components/layout/site-footer";
import { shouldCompactNav } from "../lib/nav-compact";
import { workshop } from "../lib/workshop";

describe("ProjectCard", () => {
  const sweep = workshop.find((project) => project.repo === "sweep")!;
  const meta = { stars: 12, language: "TypeScript", pushedAt: "2026-09-30T00:00:00Z" };

  test("makes the whole card one link to the project's main page, with source separate", () => {
    const html = renderToStaticMarkup(<ProjectCard project={sweep} meta={meta} />);
    expect(html).toContain(`href="${sweep.siteUrl ?? sweep.repoUrl}"`);
    expect(html).toContain("after:absolute");
    expect(html).toContain(`href="${sweep.repoUrl}"`);
  });

  test("falls back to the repository when a project has no site", () => {
    const themes = workshop.find((project) => project.repo === "nvchad-themes")!;
    const html = renderToStaticMarkup(<ProjectCard project={themes} meta={undefined} />);
    expect(html.match(/<a [^>]*>/)?.[0]).toContain(`href="${themes.repoUrl}"`);
  });

  test("prints stars at the floor and above, not below, and the update date", () => {
    expect(renderToStaticMarkup(<ProjectCard project={sweep} meta={meta} />)).toContain("12");
    const quiet = renderToStaticMarkup(
      <ProjectCard project={sweep} meta={{ ...meta, stars: 1 }} />,
    );
    expect(quiet).not.toContain("stars");
    expect(renderToStaticMarkup(<ProjectCard project={sweep} meta={meta} />)).toContain(
      "Updated Sep 30",
    );
  });

  test("opens externally and says so to assistive tech", () => {
    const html = renderToStaticMarkup(<ProjectCard project={sweep} meta={undefined} />);
    expect(html).toContain('target="_blank"');
    expect(html).toContain('rel="noreferrer noopener"');
    expect(html).toContain("opens in a new tab");
  });
});

describe("footer workshop column", () => {
  const html = renderToStaticMarkup(<SiteFooter />);

  test("lists every curated project and never the fork", () => {
    for (const project of workshop) expect(html).toContain(project.siteUrl ?? project.repoUrl);
    expect(html).not.toContain("portless");
  });
});

describe("shouldCompactNav", () => {
  test("stays full size while the sentinel is on screen", () => {
    expect(shouldCompactNav({ isIntersecting: true, top: 10 })).toBe(false);
  });

  test("shrinks once the sentinel has scrolled up out of view", () => {
    expect(shouldCompactNav({ isIntersecting: false, top: -20 })).toBe(true);
  });

  test("does not shrink for a visitor who has not scrolled: a sentinel below the fold is also not intersecting", () => {
    expect(shouldCompactNav({ isIntersecting: false, top: 900 })).toBe(false);
  });
});
