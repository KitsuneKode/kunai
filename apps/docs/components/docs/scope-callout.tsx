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
        Streams come from third-party sites that change without notice, so some titles won’t play.
        Follow each site’s terms and the laws where you live.
      </>
    ),
  },
  privacy: {
    type: "idea",
    title: "What stays on this computer",
    body: (
      <>
        Kunai saves your history and playlists here. A report you export leaves out stream links,
        sign-in tokens and your home folder. Review it before you share it.
      </>
    ),
  },
  providers: {
    type: "warn",
    title: "These are other people’s sites",
    body: (
      <>
        Kunai asks each source from your computer. It runs no streaming service, breaks no DRM and
        can’t promise that a title is there. When a source fails, press <code>r</code>, then{" "}
        <code>Shift+F</code>. <code>/diagnostics</code> shows what each source answered.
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
