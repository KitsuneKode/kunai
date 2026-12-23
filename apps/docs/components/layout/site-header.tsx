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
  { text: "Support Kunai", href: SUPPORT_PATH },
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
    <header className="site-bar">
      <a className="site-skip" href="#content">
        Skip to the page
      </a>
      <div className="site-bar__in">
        <Link href="/" className="site-bar__home">
          <NavTitle />
        </Link>
        <nav aria-label="Main">
          <ul className="site-bar__links">
            <Links />
          </ul>
        </nav>
        <SiteSearch />
        <a className="site-bar__install" href="/#install">
          Install
        </a>
        <button
          type="button"
          className="site-bar__menu"
          popoverTarget="site-menu"
          aria-label="Menu"
        />
        <nav id="site-menu" popover="auto" aria-label="Menu" className="site-menu">
          <ul>
            <Links />
          </ul>
        </nav>
      </div>
    </header>
  );
}
