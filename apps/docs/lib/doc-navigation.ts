/**
 * Single source of truth for documentation navigation cards.
 * Consumed by doc-hub.ts and drift tests.
 */

export type DocNavGroup =
  | "setup"
  | "systems"
  | "daily"
  | "offline"
  | "trust"
  | "develop"
  | "reference"
  | "overview";

export type DocNavSurface = "hub" | "sidebar";

export type DocNavEntry = {
  readonly title: string;
  readonly href: string;
  readonly description: string;
  readonly group: DocNavGroup;
  readonly surfaces?: readonly DocNavSurface[];
};

export const docNavEntries: readonly DocNavEntry[] = [
  // Root hub cards
  {
    title: "User guides",
    href: "/docs/users",
    description:
      "Install Kunai, learn the shell, recover playback, manage offline media, and read privacy boundaries.",
    group: "overview",
    surfaces: ["hub"],
  },
  {
    title: "Developer",
    href: "/docs/developer",
    description:
      "Debug sessions with evidence, run live smokes safely, and keep documentation aligned with the CLI.",
    group: "overview",
    surfaces: ["hub"],
  },
  {
    title: "CLI reference",
    href: "/docs/users/cli-reference",
    description: "Every flag and command.",
    group: "reference",
    surfaces: ["hub"],
  },
  {
    title: "Getting started",
    href: "/docs/users/getting-started",
    description: "Install Kunai and watch your first title.",
    group: "setup",
    surfaces: ["hub"],
  },
  {
    title: "What you can do",
    href: "/docs/users/what-you-can-do",
    description: "Everything Kunai does, by task.",
    group: "daily",
    surfaces: ["hub"],
  },
  // Setup
  {
    title: "Install and update",
    href: "/docs/users/install-and-update",
    description: "Every way to install, update, roll back and remove.",
    group: "setup",
    surfaces: ["hub"],
  },
  {
    title: "Platforms",
    href: "/docs/users/platforms",
    description: "Notes for Linux, macOS, Windows, WSL and Termux.",
    group: "setup",
    surfaces: ["hub"],
  },
  {
    title: "Windows",
    href: "/docs/users/windows",
    description: "Windows Terminal and PowerShell. No Git Bash, no WSL.",
    group: "systems",
    surfaces: ["hub"],
  },
  {
    title: "macOS",
    href: "/docs/users/macos",
    description: "Apple silicon and Intel, with Homebrew or one command.",
    group: "systems",
    surfaces: ["hub"],
  },
  {
    title: "Linux",
    href: "/docs/users/linux",
    description: "Arch, Debian, Ubuntu, Fedora and Alpine.",
    group: "systems",
    surfaces: ["hub"],
  },
  {
    title: "Android",
    href: "/docs/users/android",
    description: "In Termux, playing in VLC or mpv. Experimental.",
    group: "systems",
    surfaces: ["hub"],
  },
  {
    title: "Install mpv",
    href: "/docs/users/mpv-setup",
    description: "Install the player and check that Kunai finds it.",
    group: "setup",
    surfaces: ["hub"],
  },
  {
    title: "Kunai and ani-cli",
    href: "/docs/users/kunai-and-ani-cli",
    description: "What each does, and which to choose.",
    group: "setup",
    surfaces: ["hub"],
  },
  {
    title: "Customization",
    href: "/docs/users/customization",
    description: "Settings, sources, mpv options and themes.",
    group: "setup",
    surfaces: ["hub"],
  },
  {
    title: "What works and what does not",
    href: "/docs/users/supported-and-unsupported",
    description: "What works today, and what Kunai will not do.",
    group: "setup",
    surfaces: ["hub"],
  },
  // Daily
  {
    title: "Anime",
    href: "/docs/users/anime",
    description: "Sub or dub, openings, and new episodes.",
    group: "daily",
    surfaces: ["hub"],
  },
  {
    title: "YouTube",
    href: "/docs/users/youtube",
    description: "Videos, Shorts, playlists and live streams.",
    group: "daily",
    surfaces: ["hub"],
  },
  {
    title: "Share links",
    href: "/docs/users/share-links",
    description: "Send a title, an episode or an exact second.",
    group: "daily",
    surfaces: ["hub"],
  },
  {
    title: "Feature tour",
    href: "/docs/users/feature-tour",
    description: "Tables of every command and source.",
    group: "daily",
    surfaces: ["hub"],
  },
  {
    title: "Commands and shortcuts",
    href: "/docs/users/commands-and-shortcuts",
    description: "Keys and slash commands.",
    group: "daily",
    surfaces: ["hub"],
  },
  {
    title: "Playback and recovery",
    href: "/docs/users/playback-and-recovery",
    description: "What to do when a stream stops.",
    group: "daily",
    surfaces: ["hub"],
  },
  {
    title: "Continue watching",
    href: "/docs/users/continue-watching-and-new-episodes",
    description: "Resume, play the next episode, follow a series.",
    group: "daily",
    surfaces: ["hub"],
  },
  {
    title: "Media selection",
    href: "/docs/users/media-selection",
    description: "Seasons, quality, audio and subtitles.",
    group: "daily",
    surfaces: ["hub"],
  },
  {
    title: "Runtime feedback",
    href: "/docs/users/runtime-feedback",
    description: "What the loading and status messages mean.",
    group: "daily",
    surfaces: ["hub"],
  },
  {
    title: "Providers",
    href: "/docs/users/providers",
    description: "Which sources Kunai uses, and how it switches.",
    group: "daily",
    surfaces: ["hub"],
  },
  {
    title: "Troubleshooting",
    href: "/docs/users/troubleshooting",
    description: "Fixes, sorted by what you see.",
    group: "daily",
    surfaces: ["hub"],
  },
  // Offline
  {
    title: "Downloads and offline",
    href: "/docs/users/downloads-and-offline",
    description: "Save episodes and play them with no connection.",
    group: "offline",
    surfaces: ["hub"],
  },
  // Trust
  {
    title: "Reliability and privacy",
    href: "/docs/users/reliability-and-privacy",
    description: "What is stored, where, and how to delete it.",
    group: "trust",
    surfaces: ["hub"],
  },
  {
    title: "Diagnostics and reporting",
    href: "/docs/users/diagnostics-and-reporting",
    description: "Save a report that is safe to share.",
    group: "trust",
    surfaces: ["hub"],
  },
  // Developer
  {
    title: "Debugging workflow",
    href: "/docs/developer/debugging-workflow",
    description: "Find out why playback failed.",
    group: "develop",
    surfaces: ["hub"],
  },
  {
    title: "Contribute",
    href: "/docs/developer/contribute",
    description: "Set up the code, test it and open a pull request.",
    group: "develop",
    surfaces: ["hub"],
  },
  {
    title: "Docs maintenance",
    href: "/docs/developer/docs-maintenance",
    description: "Add a page and keep it in step with the app.",
    group: "develop",
    surfaces: ["hub"],
  },
  {
    title: "Release checklist",
    href: "/docs/developer/release-checklist",
    description: "The steps for a release.",
    group: "develop",
    surfaces: ["hub"],
  },
  {
    title: "Glossary",
    href: "/docs/users/glossary",
    description: "What the words in these docs mean.",
    group: "reference",
    surfaces: ["hub"],
  },
  {
    title: "Changelog",
    href: "/releases",
    description: "What changed in each version.",
    group: "reference",
    surfaces: ["hub", "sidebar"],
  },
  {
    title: "Feedback",
    href: "/feedback",
    description: "Report a problem or suggest something.",
    group: "reference",
    surfaces: ["hub", "sidebar"],
  },
  {
    title: "Usage analytics",
    href: "/analytics",
    description: "Public usage counts, and exactly what is sent.",
    group: "reference",
    surfaces: ["hub", "sidebar"],
  },
] as const;

export function entriesForGroup(group: DocNavGroup): readonly DocNavEntry[] {
  return docNavEntries.filter((entry) => entry.group === group);
}

export function entriesForSurface(surface: DocNavSurface): readonly DocNavEntry[] {
  return docNavEntries.filter((entry) => entry.surfaces?.includes(surface));
}

const HUB_GROUPS: readonly { readonly id: DocNavGroup; readonly title: string }[] = [
  { id: "setup", title: "Set up" },
  { id: "systems", title: "Your system" },
  { id: "daily", title: "Watch" },
  { id: "offline", title: "Offline" },
  { id: "trust", title: "Privacy and reports" },
  { id: "develop", title: "Work on Kunai" },
];

export function hubGroups(): readonly {
  readonly id: DocNavGroup;
  readonly title: string;
  readonly items: readonly DocNavEntry[];
}[] {
  return HUB_GROUPS.map((group) => ({ ...group, items: entriesForGroup(group.id) }));
}
