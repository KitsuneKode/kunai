import { docsGithubRepoUrl } from "@/lib/docs-github";
import { HELP_PATH } from "@/lib/help-content";
import { SUPPORT_PATH } from "@/lib/support";
import Link from "next/link";

import { ActiveLink } from "./active-link";
import { NavTitle } from "./nav-title";
import { SiteSearch } from "./site-search";

/** The places a visitor looks for, in the order they are asked for. */
export const siteLinks = [
  { text: "Docs", href: "/docs" },
  { text: "Help", href: HELP_PATH },
  { text: "Releases", href: "/releases" },
  { text: "Sponsor", href: SUPPORT_PATH },
] as const;

function Links() {
  return (
    <>
      {siteLinks.map((link) => (
        <li key={link.href}>
          <ActiveLink href={link.href}>{link.text}</ActiveLink>
        </li>
      ))}
      <li>
        <a href={docsGithubRepoUrl()} rel="noreferrer">
          GitHub
        </a>
      </li>
    </>
  );
}

export function SiteHeader() {
  return (
    <header className="bar">
      <div className="bar__in">
        <a className="skip" href="#content">
          Skip to content
        </a>
        <Link href="/" className="bar__home" prefetch={false}>
          <NavTitle />
        </Link>
        <nav aria-label="Main">
          <ul>
            <Links />
          </ul>
        </nav>
        <SiteSearch />
        <a className="bar__install" href="/#install">
          Install
        </a>
        <button type="button" className="bar__menu" popoverTarget="menu" aria-label="Menu" />
        <nav id="menu" popover="auto" aria-label="Menu" className="menu">
          <button
            type="button"
            className="menu__close"
            popoverTarget="menu"
            popoverTargetAction="hide"
            aria-label="Close menu"
          />
          <ul>
            <Links />
          </ul>
        </nav>
      </div>
    </header>
  );
}
