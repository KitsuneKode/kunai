import { docsGithubIssueTemplateUrl, docsGithubRepoUrl } from "./docs-github";

/**
 * Everything the support surfaces say about backing Kunai, in one place.
 *
 * The home page, the `/support` page and the footer all read from here, so a
 * changed sponsor link is one edit. The sponsors themselves are in `sponsors.ts`. `.github/FUNDING.yml`
 * cannot import this, which is why `apps/docs/test/support.test.tsx` pins the
 * two together.
 */

export const SPONSOR_URL = "https://github.com/sponsors/KitsuneKode";

/** The site path `.github/FUNDING.yml` points its custom button at. */
export const SUPPORT_PATH = "/support";

export type SupportWay = {
  readonly title: string;
  readonly body: string;
  readonly href: string;
  readonly cta: string;
  readonly external: boolean;
};

/** Ways to help that cost nothing. */
export function supportWays(): readonly SupportWay[] {
  return [
    {
      title: "Report a broken source",
      body: "Include the source, the title, the command, your system and what went wrong. Leave out private links and sign-in details.",
      href: docsGithubIssueTemplateUrl("provider_issue.yml"),
      cta: "Report a source",
      external: true,
    },
    {
      title: "Help others find Kunai",
      body: "A star on GitHub puts it in front of more people.",
      href: docsGithubRepoUrl(),
      cta: "Star Kunai",
      external: true,
    },
    {
      title: "Improve a guide or fix a bug",
      body: "Start with a step that confused you or an error you can reproduce.",
      href: "/docs/developer/contribute",
      cta: "Read the contributor guide",
      external: false,
    },
  ];
}

/** What sponsorship pays for, stated as work rather than as a target, each with something to check. */
export const SPONSOR_FUNDS = [
  {
    title: "Fixing broken sources",
    body: "When a streaming site changes, the maintainer checks what broke and updates how Kunai finds the video.",
    proof: { label: "Latest source check", href: "/docs/users/provider-status" },
  },
  {
    title: "The usage counter",
    body: "A small server counts installs, only for people who said yes.",
    proof: { label: "What gets counted", href: "/analytics" },
  },
  {
    title: "Testing releases and guides",
    body: "Checking playback and keeping instructions current for Linux, macOS and Windows.",
    proof: { label: "What each release fixed", href: "/releases" },
  },
] as const;
