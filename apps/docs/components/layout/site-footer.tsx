import { KannaAtHome, KannaBedButton } from "@/components/brand/kanna";
import { codeMetadata } from "@/lib/code-metadata";
import { docsGithubIssuesUrl, docsGithubRepoUrl } from "@/lib/docs-github";
import { HELP_PATH } from "@/lib/help-content";
import { SUPPORT_PATH } from "@/lib/support";
import { workshop } from "@/lib/workshop";
import Link from "next/link";

import { LookSwitch } from "./look-switch";

// Copyright follows the deployed server's year, never the viewer's clock.
const COPYRIGHT_YEAR = new Date().getUTCFullYear();

type FooterLink = {
  readonly href: string;
  readonly label: string;
  readonly external?: boolean;
};

type FooterGroup = { readonly title: string; readonly links: readonly FooterLink[] };

/**
 * The ways out of every page. The root layout renders it, so the home page, the
 * docs and the standalone pages all end the same way.
 *
 * The last group holds only the maintainer's own projects: see `lib/workshop.ts`.
 */
const GROUPS: readonly FooterGroup[] = [
  {
    title: "Guides",
    links: [
      { href: "/docs/users/getting-started", label: "Play your first film" },
      { href: "/docs/users/install-and-update", label: "Install or update" },
      { href: "/docs/users/cli-reference", label: "Command reference" },
      { href: "/docs/users/troubleshooting", label: "Troubleshooting" },
      { href: "/docs/users/provider-status", label: "Source status" },
      { href: "/docs", label: "All guides" },
    ],
  },
  {
    title: "Project",
    links: [
      { href: "/releases", label: "Releases" },
      { href: "/analytics", label: "Usage counts" },
      { href: HELP_PATH, label: "Help" },
      { href: "/feedback", label: "Send feedback" },
      { href: "/docs/users/kanna", label: "Meet Kanna" },
      { href: SUPPORT_PATH, label: "Sponsor Kunai" },
    ],
  },
  {
    title: "Privacy and code",
    links: [
      { href: "/privacy", label: "Privacy" },
      { href: "/docs/users/reliability-and-privacy", label: "Your data" },
      { href: "/docs/users/supported-and-unsupported#disclaimer", label: "Disclaimer" },
      { href: docsGithubIssuesUrl(), label: "Report an issue", external: true },
      { href: docsGithubRepoUrl(), label: "GitHub", external: true },
      {
        href: "https://www.npmjs.com/package/@kitsunekode/kunai",
        label: "npm package",
        external: true,
      },
    ],
  },
  {
    title: "Also by KitsuneKode",
    links: workshop.map((project) => ({
      href: project.siteUrl ?? project.repoUrl,
      label: project.name,
      external: true,
    })),
  },
];

function Way({ link }: { readonly link: FooterLink }) {
  if (!link.external) {
    return (
      <Link href={link.href} prefetch={false}>
        {link.label}
      </Link>
    );
  }
  return (
    <a href={link.href} rel="noreferrer" target="_blank">
      {link.label}
      <span className="sr-only"> (opens in a new tab)</span>
    </a>
  );
}

export function SiteFooter() {
  return (
    <footer className="foot">
      <KannaAtHome />
      <div className="foot__strip" aria-hidden="true">
        <i />
        <i />
        <i />
        <i />
      </div>
      <div className="foot__in">
        <Link href="/" className="foot__name" aria-label="Kunai home" prefetch={false}>
          Kunai
        </Link>
        <div className="foot__ways">
          {GROUPS.map((group) => (
            <nav key={group.title} aria-label={group.title}>
              <h2>{group.title}</h2>
              <ul>
                {group.links.map((link) => (
                  <li key={link.href}>
                    <Way link={link} />
                  </li>
                ))}
              </ul>
            </nav>
          ))}
        </div>
        <div className="foot__last">
          <p>
            © {COPYRIGHT_YEAR} KitsuneKode. Guides for Kunai {codeMetadata.cliVersion}.
          </p>
          <KannaBedButton />
          <LookSwitch />
        </div>
      </div>
    </footer>
  );
}
