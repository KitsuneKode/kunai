import { KannaAtHome, KannaBedButton } from "@/components/brand/kanna";
import { KunaiFox } from "@/components/brand/kunai-fox";
import { codeMetadata } from "@/lib/code-metadata";
import { docsGithubIssuesUrl, docsGithubRepoUrl } from "@/lib/docs-github";
import { HELP_PATH } from "@/lib/help-content";
import { SUPPORT_PATH } from "@/lib/support";
import { workshop, type WorkshopProject } from "@/lib/workshop";
import Link from "next/link";

import { FooterWordmark } from "./footer-wordmark";
import { ProjectLinkPreview } from "./project-link-preview";

// Copyright follows the deployed server's year, never the viewer's clock.
const COPYRIGHT_YEAR = new Date().getUTCFullYear();

/**
 * The site footer — every surface's last read.
 *
 * Four columns, each answering a different "where next": the docs themselves,
 * the project's own surfaces, the trust pages, and the sibling tools. External
 * entries open in a new tab and are marked as such for assistive tech; internal
 * entries go through `Link` so they ride the app router.
 *
 * It lives in the root layout rather than a fumadocs slot because fumadocs has
 * no site-footer slot — `slots.footer` is the per-page edit block, not this.
 * One placement covers the landing page, the docs tree, and the standalone
 * surfaces (analytics, releases, feedback) identically.
 */

type FooterLink = {
  readonly href: string;
  readonly label: string;
  readonly external?: boolean;
  readonly project?: WorkshopProject;
};

const DOCS_LINKS: readonly FooterLink[] = [
  { href: "/docs/users/getting-started", label: "Getting started" },
  { href: "/docs/users/install-and-update", label: "Install & update" },
  { href: "/docs/users/cli-reference", label: "CLI reference" },
  { href: "/docs/users/troubleshooting", label: "Troubleshooting" },
  { href: "/docs", label: "All documentation" },
];

const PROJECT_LINKS: readonly FooterLink[] = [
  { href: "/releases", label: "Releases" },
  { href: "/analytics", label: "Usage analytics" },
  { href: HELP_PATH, label: "Help" },
  { href: "/feedback", label: "Feedback" },
  { href: "/docs/users/kanna", label: "Kanna, the fox" },
  { href: SUPPORT_PATH, label: "Support Kunai" },
];

const TRUST_LINKS: readonly FooterLink[] = [
  { href: "/privacy", label: "Privacy" },
  { href: "/docs/users/reliability-and-privacy", label: "Reliability & data" },
  { href: "/docs/users/supported-and-unsupported#disclaimer", label: "Disclaimer" },
  { href: docsGithubIssuesUrl(), label: "Report an issue", external: true },
  { href: docsGithubRepoUrl(), label: "GitHub", external: true },
  {
    href: "https://www.npmjs.com/package/@kitsunekode/kunai",
    label: "npm package",
    external: true,
  },
];

/**
 * Sibling projects from the same workshop, from the shared curated list.
 *
 * The list lives in `lib/workshop.ts` (also used by the home page) and contains
 * only the maintainer's own original work: forks are excluded on purpose, so a
 * fork is never presented here as something KitsuneKode made.
 */
const ECOSYSTEM_LINKS: readonly FooterLink[] = workshop.map((project) => ({
  href: project.siteUrl ?? project.repoUrl,
  label: project.name,
  external: true,
  project,
}));

function FooterLinkItem({ link }: { readonly link: FooterLink }) {
  if (link.project) return <ProjectLinkPreview project={link.project} />;
  const className =
    "text-fd-muted-foreground hover:text-fd-foreground text-[0.9375rem] transition-colors duration-150";
  if (link.external) {
    return (
      <a href={link.href} rel="noreferrer" target="_blank" className={className}>
        {link.label}
        <span className="sr-only"> (opens in a new tab)</span>
      </a>
    );
  }
  return (
    <Link href={link.href} className={className}>
      {link.label}
    </Link>
  );
}

function FooterColumn({
  title,
  links,
}: {
  readonly title: string;
  readonly links: readonly FooterLink[];
}) {
  return (
    <nav aria-label={title} className="flex flex-col gap-2.5">
      <h2 className="text-fd-foreground font-sans text-[0.9375rem] font-semibold">{title}</h2>
      <ul className="m-0 flex list-none flex-col gap-2 p-0">
        {links.map((link) => (
          <li key={link.href}>
            <FooterLinkItem link={link} />
          </li>
        ))}
      </ul>
    </nav>
  );
}

export function SiteFooter() {
  return (
    <footer className="kunai-site-footer relative mt-auto">
      <KannaAtHome />
      <div className="mx-auto flex w-full max-w-[80rem] flex-col gap-12 px-5 pt-20 pb-8">
        <div className="grid grid-cols-2 gap-x-6 gap-y-10 sm:grid-cols-3 lg:grid-cols-5">
          <div className="col-span-2 flex max-w-xs flex-col gap-3 sm:col-span-3 lg:col-span-1">
            <Link
              href="/"
              className="text-fd-foreground inline-flex w-fit items-center gap-2.5"
              aria-label="Kunai home"
            >
              <KunaiFox pose="idle" size={28} compact />
              <span className="text-[1.05rem] font-medium tracking-tight">Kunai</span>
            </Link>
            <p className="text-fd-muted-foreground m-0 text-sm leading-6 text-pretty">
              Watch anime, movies, TV series and YouTube from your terminal with mpv.
            </p>
          </div>
          <FooterColumn title="Docs" links={DOCS_LINKS} />
          <FooterColumn title="Project" links={PROJECT_LINKS} />
          <FooterColumn title="Trust" links={TRUST_LINKS} />
          <FooterColumn title="Also by KitsuneKode" links={ECOSYSTEM_LINKS} />
        </div>
        <div className="text-fd-muted-foreground flex flex-col gap-2 text-sm sm:flex-row sm:items-center sm:justify-between">
          <p className="m-0">
            © {COPYRIGHT_YEAR} KitsuneKode. Docs for Kunai v{codeMetadata.cliVersion}.
          </p>
          <KannaBedButton />
        </div>
      </div>
      <FooterWordmark />
    </footer>
  );
}
