import { codeMetadata } from "./code-metadata";
import { CANONICAL_INSTALL, CANONICAL_SETUP } from "./install-commands";

export type HomeLink = {
  readonly title: string;
  readonly href: string;
  readonly description: string;
};

export type HomeSection = {
  readonly title: string;
  readonly eyebrow: string;
  readonly description: string;
  readonly items: readonly HomeLink[];
};

export type HomeFlowStep = {
  readonly title: string;
  readonly description: string;
};

/**
 * The four content types. Movies and series share one of three search modes.
 *
 * These live in the server-rendered hero on purpose. The terminal simulator is
 * the only other place on this page that names what Kunai plays, and it is
 * loaded with `ssr: false` after an interaction — so before this row existed,
 * neither a crawler nor a visitor skimming for two seconds could learn that
 * Kunai plays anime at all.
 */
export const homeKinds = ["Anime", "Series", "Movies", "YouTube"] as const;

export const homeHero = {
  title: "Watch anime, movies, series and YouTube from your terminal.",
  description:
    "Search a title, choose an available source and play in mpv, with local resume, offline downloads and playback recovery. v0.4.0 still ships transitional built-in providers; the way forward is a clean core for local files, Jellyfin-class servers, public-domain catalogs and Stremio add-ons you add yourself. Kunai hosts no media.",
  kinds: homeKinds,
  /** Earns its place by teaching a real hotkey rather than labelling the row. */
  kindsHint: { key: "Tab", label: "switches search mode" },
  installCommands: [CANONICAL_INSTALL, CANONICAL_SETUP],
  primaryCta: {
    label: "Get started",
    href: "/docs/users/getting-started",
  },
  secondaryCta: {
    label: "See what it can do",
    href: "/docs/users/what-you-can-do",
  },
} as const;

const providerCount = codeMetadata.providerIds.length;

export const homeHighlights = [
  {
    label: "Three search modes",
    detail:
      "Movies and TV series share series mode. Tab switches between series, anime and YouTube; /series, /anime and /youtube open one directly.",
  },
  {
    label: "Add-ons are the way forward",
    detail: `v0.4.0 still ships ${providerCount} transitional built-in providers. The clean-core direction is user-added Stremio add-ons, local files, Jellyfin-class servers and public-domain catalogs — never bundled scrapers or hosted media.`,
  },
  {
    label: "Continue watching",
    detail:
      "History, calendar, recommendations, and offline downloads stay one command away after playback ends.",
  },
  {
    label: "Recovery built in",
    detail:
      "Recover, recompute, and fallback each handle a different stall, with diagnostics that stay redacted by default.",
  },
] as const;

export const homeFlow: readonly HomeFlowStep[] = [
  {
    title: "Search or continue",
    description:
      "Find an episode, a film or a YouTube video, or pick up where you left off from history, the release calendar or your offline library.",
  },
  {
    title: "Resolve locally",
    description:
      "Kunai resolves the source you chose — today a transitional provider or an add-on — and probes the candidate before handing its URL to mpv.",
  },
  {
    title: "Play in mpv",
    description:
      "The shell supervises playback, resume offers, auto-skip, and post-play routing when the session ends or stalls.",
  },
] as const;

export const homeStartCards: readonly HomeLink[] = [
  {
    title: "Getting started",
    href: "/docs/users/getting-started",
    description: "Install Kunai and mpv, run setup, and launch your first playback session.",
  },
  {
    title: "What you can do",
    href: "/docs/users/what-you-can-do",
    description: "See the daily shell workflows for search, playback, downloads, and recovery.",
  },
  {
    title: "Troubleshooting",
    href: "/docs/users/troubleshooting",
    description:
      "Fix stalled streams, provider failures, and setup issues with symptom-first steps.",
  },
  {
    title: "CLI reference",
    href: "/docs/users/cli-reference",
    description:
      "Browse the full command list, launch flags, and provider tables synced from the CLI.",
  },
] as const;
