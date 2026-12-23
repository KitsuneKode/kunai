import { describe, expect, test } from "bun:test";

import { renderToStaticMarkup } from "react-dom/server";

import { SiteFooter } from "../components/layout/site-footer";
import { shouldCompactNav } from "../lib/nav-compact";
import { workshop } from "../lib/workshop";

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
