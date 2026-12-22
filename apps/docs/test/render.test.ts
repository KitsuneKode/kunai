import { describe, expect, test } from "bun:test";

import { isValidElement } from "react";

import { baseOptions } from "../lib/layout.shared";

/**
 * Exact host match, not a substring. `url.includes("github.com")` also matches
 * `https://github.com.evil.test/` and `https://evil.test/?q=github.com`, which
 * is why CodeQL flags that shape. Relative nav URLs like `/docs` are not links
 * off-site at all, so a parse failure is a legitimate `false`.
 */
function isGithubUrl(url: string | undefined): boolean {
  if (!url) return false;
  try {
    return new URL(url).hostname === "github.com";
  } catch {
    return false;
  }
}

describe("docs shell", () => {
  test("keeps stable product navigation for the generated docs app", () => {
    const options = baseOptions();
    const links = options.links ?? [];

    expect(isValidElement(options.nav?.title)).toBe(true);
    expect(options.nav?.url).toBe("/");
    // `githubUrl` must stay unset: fumadocs would add a bare icon to the docs
    // sidebar, right above the labelled star button.
    expect(options.githubUrl).toBeUndefined();
    const sidebar = links.filter((link) => link.on !== "nav");
    expect(sidebar.some((link) => "url" in link && isGithubUrl(link.url))).toBe(false);

    const topBar = links.filter((link) => link.on !== "menu");
    expect(topBar.map((link) => ("url" in link ? link.url : ""))).toEqual([
      "/docs",
      "/help",
      "/releases",
      "/support",
      "https://github.com/KitsuneKode/kunai",
    ]);
  });

  /**
   * The docs sidebar renders every link whose `on` is not "nav" above its own
   * page tree. Showing the whole list there repeated "Overview", "Guides" and
   * "Debug" a screen below themselves and pushed the first real doc link under
   * the fold. Only destinations the tree does not contain may appear there.
   */
  test("the docs sidebar carries only destinations outside the page tree", () => {
    const sidebarLinks = (baseOptions().links ?? [])
      .filter((link) => !("on" in link) || link.on !== "nav")
      .map((link) => ("text" in link ? link.text : null));

    expect(sidebarLinks).toEqual(["Releases", "Analytics"]);
  });
});
