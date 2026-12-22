import { KannaBedButton } from "@/components/brand/kanna";
import { DocsSidebarBanner } from "@/components/layout/docs-sidebar-banner";
import { GithubStarCta } from "@/components/layout/github-star-cta";
import { NavTitle } from "@/components/layout/nav-title";
import { docsGithubRepoUrl } from "@/lib/docs-github";
import { HELP_PATH } from "@/lib/help-content";
import { SUPPORT_PATH } from "@/lib/support";
import { IconClockHour4, IconRadar2 } from "@tabler/icons-react";
import type { DocsLayoutProps } from "fumadocs-ui/layouts/docs";
import type { BaseLayoutProps } from "fumadocs-ui/layouts/shared";

export function baseOptions(): BaseLayoutProps {
  return {
    nav: {
      title: <NavTitle />,
      url: "/",
      transparentMode: "top",
    },
    themeSwitch: {
      enabled: false,
    },
    searchToggle: {
      enabled: true,
    },
    // No `githubUrl`: fumadocs would also put a bare icon in the docs sidebar,
    // where `GithubStarCta` already lives.
    // The top bar holds the four places a visitor looks for. The docs sidebar
    // shows only what its own page tree does not have: releases and analytics.
    links: [
      { text: "Docs", url: "/docs", active: "nested-url", on: "nav" },
      { text: "Help", url: HELP_PATH, active: "url", on: "nav" },
      {
        text: "Releases",
        url: "/releases",
        icon: <IconClockHour4 className="size-4" stroke={1.5} />,
        active: "nested-url",
      },
      {
        text: "Analytics",
        url: "/analytics",
        icon: <IconRadar2 className="size-4" stroke={1.5} />,
        active: "url",
        on: "menu",
      },
      { text: "Support Kunai", url: SUPPORT_PATH, active: "url", on: "nav" },
      { text: "GitHub", url: docsGithubRepoUrl(), external: true, on: "nav" },
    ],
  };
}

export const docsSidebar: NonNullable<DocsLayoutProps["sidebar"]> = {
  collapsible: true,
  defaultOpenLevel: 1,
  banner: <DocsSidebarBanner />,
  footer: (
    <>
      <GithubStarCta />
      <KannaBedButton className="text-fd-muted-foreground hover:text-fd-accent-foreground hover:bg-fd-accent mt-1 w-fit rounded-md px-2 py-1 text-xs transition-colors" />
    </>
  ),
};
