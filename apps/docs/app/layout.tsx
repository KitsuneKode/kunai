/* eslint-disable import/no-unassigned-import */
import "./global.css";
import { PrivacyAnalytics } from "@/components/analytics/privacy-analytics";
import { PrivacySpeedInsights } from "@/components/analytics/privacy-speed-insights";
import { Kanna } from "@/components/brand/kanna";
import { LOOK_SCRIPT } from "@/components/layout/look-switch";
import { NavCompact } from "@/components/layout/nav-compact";
import { Shortcuts } from "@/components/layout/shortcuts";
import { SiteFooter } from "@/components/layout/site-footer";
import { fontClassNames } from "@/lib/fonts";
/* eslint-enable import/no-unassigned-import */
import { docsSiteUrl } from "@/lib/site";
import { siteVerification } from "@/lib/site-verification";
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
      "Watch films, series, anime and YouTube from your terminal. Kunai finds a stream and opens it in mpv or VLC.",
  };
  const verification = siteVerification(process.env);
  if (verification) metadata.verification = verification;
  if (process.env.VERCEL_ENV === "preview") metadata.robots = { index: false, follow: true };
  return metadata;
}

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  interactiveWidget: "resizes-content",
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#fffdfa" },
    { media: "(prefers-color-scheme: dark)", color: "#170d14" },
  ],
};

export default function RootLayout({ children }: { readonly children: ReactNode }) {
  return (
    // The look script may add `data-look` before React arrives.
    <html lang="en" className={fontClassNames} suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: LOOK_SCRIPT }} />
      </head>
      <body className="bg-fd-background text-fd-foreground flex min-h-screen flex-col antialiased">
        {children}
        {/* A direct child of body, so `mt-auto` pins it to the fold on short pages. */}
        <SiteFooter />
        <NavCompact />
        <Shortcuts />
        <Kanna />
        <PrivacyAnalytics />
        <PrivacySpeedInsights />
      </body>
    </html>
  );
}
