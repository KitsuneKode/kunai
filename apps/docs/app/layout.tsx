/* eslint-disable import/no-unassigned-import */
import "./global.css";
import { PrivacyAnalytics } from "@/components/analytics/privacy-analytics";
import { PrivacySpeedInsights } from "@/components/analytics/privacy-speed-insights";
import { KunaiFoxRoamerIsland } from "@/components/brand/kunai-fox-roamer-island";
import { NavCompact } from "@/components/layout/nav-compact";
import { SiteFooter } from "@/components/layout/site-footer";
import { LazySearchDialog } from "@/components/search/lazy-search-dialog";
import { TooltipProvider } from "@/components/ui/tooltip";
import { fontClassNames } from "@/lib/fonts";
/* eslint-enable import/no-unassigned-import */
import { docsSiteUrl } from "@/lib/site";
import { RootProvider } from "fumadocs-ui/provider/next";
import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";

export function generateMetadata(): Metadata {
  const metadata: Metadata = {
    metadataBase: new URL(docsSiteUrl),
    title: {
      default: "Kunai Docs",
      template: "%s | Kunai",
    },
    description:
      "Install Kunai and play anime, movies, TV series and YouTube in mpv. Find guides for search, subtitles, source recovery, offline downloads and privacy.",
  };
  if (process.env.VERCEL_ENV === "preview") metadata.robots = { index: false, follow: true };
  return metadata;
}

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  interactiveWidget: "resizes-content",
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#fffaf4" },
    { media: "(prefers-color-scheme: dark)", color: "#0b0b0a" },
  ],
  colorScheme: "light dark",
};

export default function RootLayout({ children }: { readonly children: ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning className={fontClassNames}>
      <body className="bg-fd-background text-fd-foreground flex min-h-screen flex-col antialiased">
        <RootProvider
          search={{
            SearchDialog: LazySearchDialog,
            links: [
              ["Getting started", "/docs/users/getting-started"],
              ["Troubleshooting", "/docs/users/troubleshooting"],
              ["CLI Reference", "/docs/users/cli-reference"],
              ["Documentation index", "/docs"],
            ],
            options: {
              api: "/api/search",
            },
          }}
          theme={{
            defaultTheme: "system",
            enableSystem: true,
          }}
        >
          <TooltipProvider>{children}</TooltipProvider>
          {/* Site-wide footer — a direct DOM child of body (the providers
              render no element), so `mt-auto` pins it to the fold on short
              pages and it sits after the page chrome on every route. */}
          <SiteFooter />
        </RootProvider>
        {/* A direct child of <body>, not nested in the provider tree: `position:
            fixed` resolves against the nearest transformed ancestor, and page
            chrome is full of transforms. Here she is always viewport-relative.

            Safe under every rendering mode this site uses. She renders `null`
            until the browser snapshot has checked pointer type, reduced motion and
            the stored dismissal, so static and server output contain nothing of
            her and there is no hydration mismatch to reconcile. She holds no
            server data, so ISR revalidation never invalidates her.

            Living in the root layout also means she survives route changes
            rather than remounting — she keeps walking while you navigate. */}
        <NavCompact />
        <KunaiFoxRoamerIsland />
        <PrivacyAnalytics />
        <PrivacySpeedInsights />
      </body>
    </html>
  );
}
