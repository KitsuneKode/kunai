/* eslint-disable import/no-unassigned-import */
import "./global.css";
import { PrivacyAnalytics } from "@/components/analytics/privacy-analytics";
import { PrivacySpeedInsights } from "@/components/analytics/privacy-speed-insights";
import { KannaMount } from "@/components/layout/kanna-mount";
import { NavCompact } from "@/components/layout/nav-compact";
import { SiteFooter } from "@/components/layout/site-footer";
import { fontClassNames } from "@/lib/fonts";
/* eslint-enable import/no-unassigned-import */
import { docsSiteUrl } from "@/lib/site";
import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";

export function generateMetadata(): Metadata {
  const metadata: Metadata = {
    metadataBase: new URL(docsSiteUrl),
    title: {
      default: "Kunai",
      template: "%s | Kunai",
    },
    description:
      "Install Kunai and play anime, films, series and YouTube in mpv. Find guides for search, subtitles, source recovery, offline downloads and privacy.",
  };
  if (process.env.VERCEL_ENV === "preview") metadata.robots = { index: false, follow: true };
  return metadata;
}

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  interactiveWidget: "resizes-content",
  themeColor: "#090a2a",
  colorScheme: "dark",
};

export default function RootLayout({ children }: { readonly children: ReactNode }) {
  return (
    <html lang="en" className={`dark ${fontClassNames}`}>
      <body className="bg-fd-background text-fd-foreground flex min-h-screen flex-col antialiased">
        {children}
        {/* A direct child of body, so `mt-auto` pins it to the fold on short pages. */}
        <SiteFooter />
        <KannaMount />
        <NavCompact />
        <PrivacyAnalytics />
        <PrivacySpeedInsights />
      </body>
    </html>
  );
}
