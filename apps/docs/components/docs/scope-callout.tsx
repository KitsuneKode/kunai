import { Callout } from "fumadocs-ui/components/callout";
import type { ReactNode } from "react";

type ScopeCalloutProps = {
  readonly variant?: "beta" | "privacy" | "providers" | "downloads";
  readonly title?: string;
  readonly children?: ReactNode;
};

const copy: Record<
  NonNullable<ScopeCalloutProps["variant"]>,
  { type: "info" | "warn" | "idea"; title: string; body: ReactNode }
> = {
  beta: {
    type: "info",
    title: "Kunai is in beta",
    body: (
      <>
        It plays video in <strong>mpv</strong> or VLC, so you need one of them. Kunai hosts no
        video. Streams come from third-party sites it has no ties to, and those change without
        notice. Follow the law where you live and each site&apos;s terms.
      </>
    ),
  },
  privacy: {
    type: "idea",
    title: "What stays, and what a report leaves out",
    body: (
      <>
        Your history and playlists are kept on this computer. Stream links and caches can be thrown
        away at any time. An exported report leaves out stream links, sign-in tokens and your home
        folder.
      </>
    ),
  },
  providers: {
    type: "warn",
    title: "These are other people's sites",
    body: (
      <>
        Kunai asks each source from your computer. It runs no streaming service, breaks no DRM and
        cannot promise that a title is there. When a source fails, use <code>/recover</code>, then{" "}
        <code>/fallback</code> or <code>Shift+F</code>, then <code>/diagnostics</code>.
      </>
    ),
  },
  downloads: {
    type: "info",
    title: "Two ways to download",
    body: (
      <>
        <code>kunai --download -S &quot;Title&quot;</code> downloads and exits.{" "}
        <code>/downloads</code> inside Kunai shows what is waiting, running or failed.
      </>
    ),
  },
};

export function ScopeCallout({ variant = "beta", title, children }: ScopeCalloutProps) {
  const entry = copy[variant];
  return (
    <Callout type={entry.type} title={title ?? entry.title}>
      {children ?? entry.body}
    </Callout>
  );
}
