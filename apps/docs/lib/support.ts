import { docsGithubIssueTemplateUrl, docsGithubRepoUrl } from "./docs-github";

/**
 * Everything the support surfaces say about backing Kunai, in one place.
 *
 * The home page, the `/support` page and the footer all read from here, so a
 * changed sponsor link or a new sponsor is one edit. `.github/FUNDING.yml`
 * cannot import this, which is why `apps/docs/test/support.test.tsx` pins the
 * two together.
 */

export const SPONSOR_URL = "https://github.com/sponsors/KitsuneKode";

/** The site path `.github/FUNDING.yml` points its custom button at. */
export const SUPPORT_PATH = "/support";

export type Sponsor = {
  readonly name: string;
  /** Where the name links. Omit for a sponsor who prefers a plain name. */
  readonly url?: string;
};

/**
 * Who has sponsored, by their own choice.
 *
 * A committed list rather than a live fetch: a sponsor's name on a public page
 * is something they agree to, so it is added by hand, and the page never goes
 * blank or leaks a private sponsor because an API call failed. Empty is the
 * true state today and the page says so instead of hiding the section.
 */
export const sponsors: readonly Sponsor[] = [];

export type SupportWay = {
  readonly title: string;
  readonly body: string;
  readonly href: string;
  readonly cta: string;
  readonly external: boolean;
};

/** Ways to help that cost nothing, ahead of the one that costs money. */
export function supportWays(): readonly SupportWay[] {
  return [
    {
      title: "Report a broken source",
      body: "Say which one and what you saw. It is the most useful thing you can send.",
      href: docsGithubIssueTemplateUrl("provider_issue.yml"),
      cta: "Open a report",
      external: true,
    },
    {
      title: "Star the repository",
      body: "It helps other people find Kunai.",
      href: docsGithubRepoUrl(),
      cta: "Star on GitHub",
      external: true,
    },
    {
      title: "Fix something",
      body: "A guide, an unclear message or a source. Small changes are welcome.",
      href: "/docs/developer/contribute",
      cta: "Read the contributor guide",
      external: false,
    },
  ];
}

/** What sponsorship pays for, stated as work rather than as a target. */
export const SPONSOR_FUNDS = [
  {
    title: "Keeping sources working",
    body: "Streaming sites change their keys and layouts often. Someone has to notice and fix it.",
  },
  {
    title: "A small server",
    body: "It counts the people who opted in to usage counting, and nothing else.",
  },
  {
    title: "Testing and guides",
    body: "Kunai runs on Linux, macOS and Windows, so changes are tested on all three.",
  },
] as const;

/** What it does not buy. Said plainly because the absence is the promise. */
export const SPONSOR_PROMISES = [
  "Every feature stays free for everyone. There is no paid tier.",
  "Sponsoring collects nothing about you beyond what GitHub already holds.",
] as const;
