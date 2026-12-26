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
    description: "Install Kunai, watch something, and fix it when it stops.",
    group: "overview",
    surfaces: ["hub"],
  },
  {
    title: "Developer",
    href: "/docs/developer",
    description: "Set up the code, debug playback and prepare a release.",
    group: "overview",
    surfaces: ["hub"],
  },
  {
    title: "Command reference",
    href: "/docs/users/cli-reference",
    description: "Every option for the kunai command in your terminal.",
    group: "reference",
    surfaces: ["hub"],
  },
  {
    title: "Play your first film",
    href: "/docs/users/getting-started",
    description: "Start a search and open the film in your player.",
    group: "setup",
    surfaces: ["hub"],
  },
  {
    title: "What you can do",
    href: "/docs/users/what-you-can-do",
    description: "Find a task, from searching to saving a title.",
    group: "daily",
    surfaces: ["hub"],
  },
  // Setup
  {
    title: "Install or update Kunai",
    href: "/docs/users/install-and-update",
    description: "Install, update, return to an earlier version or uninstall.",
    group: "setup",
    surfaces: ["hub"],
  },
  {
    title: "Supported systems",
    href: "/docs/users/platforms",
    description: "Check which features work on your computer or phone.",
    group: "setup",
    surfaces: ["hub"],
  },
  {
    title: "Windows",
    href: "/docs/users/windows",
    description: "Run Kunai in PowerShell with Windows Terminal.",
    group: "systems",
    surfaces: ["hub"],
  },
  {
    title: "macOS",
    href: "/docs/users/macos",
    description: "Install on an Apple silicon or Intel Mac.",
    group: "systems",
    surfaces: ["hub"],
  },
  {
    title: "Linux",
    href: "/docs/users/linux",
    description: "Find steps for Arch, Debian, Ubuntu, Fedora and Alpine.",
    group: "systems",
    surfaces: ["hub"],
  },
  {
    title: "Android",
    href: "/docs/users/android",
    description: "Try the experimental setup with Termux and a video player.",
    group: "systems",
    surfaces: ["hub"],
  },
  {
    title: "Watch on a phone",
    href: "/docs/users/phone",
    description: "Open Kunai from your computer in an iPhone or Android browser.",
    group: "systems",
    surfaces: ["hub"],
  },
  {
    title: "Set up mpv",
    href: "/docs/users/mpv-setup",
    description: "Install the player and check that Kunai can find it.",
    group: "setup",
    surfaces: ["hub"],
  },
  {
    title: "mpv or VLC",
    href: "/docs/users/mpv-or-vlc",
    description: "See what each player does with Kunai and switch between them.",
    group: "setup",
    surfaces: ["hub"],
  },
  {
    title: "Compare terminal video apps",
    href: "/docs/users/terminal-apps-compared",
    description: "See what similar apps play and which are still maintained.",
    group: "setup",
    surfaces: ["hub"],
  },
  {
    title: "Compare Kunai and ani-cli",
    href: "/docs/users/kunai-and-ani-cli",
    description: "Compare anime searches, players and downloads.",
    group: "setup",
    surfaces: ["hub"],
  },
  {
    title: "Change settings",
    href: "/docs/users/customization",
    description: "Pick a theme, change source order or adjust mpv.",
    group: "setup",
    surfaces: ["hub"],
  },
  {
    title: "Features and limits",
    href: "/docs/users/supported-and-unsupported",
    description: "See what works in the beta and what depends on the source.",
    group: "setup",
    surfaces: ["hub"],
  },
  // Daily
  {
    title: "Films and series",
    href: "/docs/users/films-and-series",
    description: "Search for a film, or go straight to an episode.",
    group: "daily",
    surfaces: ["hub"],
  },
  {
    title: "Anime",
    href: "/docs/users/anime",
    description: "Choose a dub or subtitles and skip openings when available.",
    group: "daily",
    surfaces: ["hub"],
  },
  {
    title: "YouTube",
    href: "/docs/users/youtube",
    description: "Play videos, Shorts, playlists and live streams in mpv.",
    group: "daily",
    surfaces: ["hub"],
  },
  {
    title: "Share a link",
    href: "/docs/users/share-links",
    description: "Send a title, episode or start time.",
    group: "daily",
    surfaces: ["hub"],
  },
  {
    title: "Watch together",
    href: "/docs/users/watch-together",
    description: "Play, pause and jump with friends far away.",
    group: "daily",
    surfaces: ["hub"],
  },
  {
    title: "Commands and sources",
    href: "/docs/users/feature-tour",
    description: "Look up what each command and source supports.",
    group: "daily",
    surfaces: ["hub"],
  },
  {
    title: "Keyboard shortcuts",
    href: "/docs/users/commands-and-shortcuts",
    description: "Find a key or a command to type inside Kunai.",
    group: "daily",
    surfaces: ["hub"],
  },
  {
    title: "Fix playback",
    href: "/docs/users/playback-and-recovery",
    description: "Retry a frozen stream or change sources.",
    group: "daily",
    surfaces: ["hub"],
  },
  {
    title: "Continue watching",
    href: "/docs/users/continue-watching-and-new-episodes",
    description: "Resume a title, play the next episode or follow a series.",
    group: "daily",
    surfaces: ["hub"],
  },
  {
    title: "Choose what plays",
    href: "/docs/users/media-selection",
    description: "Pick a season, episode, quality, language or subtitle track.",
    group: "daily",
    surfaces: ["hub"],
  },
  {
    title: "Messages on screen",
    href: "/docs/users/runtime-feedback",
    description: "See what Kunai is doing while you wait.",
    group: "daily",
    surfaces: ["hub"],
  },
  {
    title: "Sources",
    href: "/docs/users/providers",
    description: "Learn how Kunai picks a stream and when it switches.",
    group: "daily",
    surfaces: ["hub"],
  },
  {
    title: "Source status",
    href: "/docs/users/provider-status",
    description: "See the latest check and try a source from your computer.",
    group: "daily",
    surfaces: ["hub"],
  },
  {
    title: "Troubleshooting",
    href: "/docs/users/troubleshooting",
    description: "Start with the error or symptom you see.",
    group: "daily",
    surfaces: ["hub"],
  },
  // Offline
  {
    title: "Download a film or episode",
    href: "/docs/users/downloads-and-offline",
    description: "Track a download and find finished videos in your library.",
    group: "offline",
    surfaces: ["hub"],
  },
  // Trust
  {
    title: "Your data",
    href: "/docs/users/reliability-and-privacy",
    description:
      "Find your history and settings, see what leaves your computer and learn how to delete local data.",
    group: "trust",
    surfaces: ["hub"],
  },
  {
    title: "Report a problem",
    href: "/docs/users/diagnostics-and-reporting",
    description: "Save a report and review it before you share it.",
    group: "trust",
    surfaces: ["hub"],
  },
  // Developer
  {
    title: "Debug playback",
    href: "/docs/developer/debugging-workflow",
    description: "Trace a failed search or stream.",
    group: "develop",
    surfaces: ["hub"],
  },
  {
    title: "Contribute",
    href: "/docs/developer/contribute",
    description: "Set up the code, run tests and propose a change.",
    group: "develop",
    surfaces: ["hub"],
  },
  {
    title: "Update the docs",
    href: "/docs/developer/docs-maintenance",
    description: "Add a guide or correct a step.",
    group: "develop",
    surfaces: ["hub"],
  },
  {
    title: "Prepare a release",
    href: "/docs/developer/release-checklist",
    description: "Check what needs to happen before publishing.",
    group: "develop",
    surfaces: ["hub"],
  },
  {
    title: "Glossary",
    href: "/docs/users/glossary",
    description: "What the words in these guides mean.",
    group: "reference",
    surfaces: ["hub"],
  },
  {
    title: "Releases",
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
  { id: "setup", title: "Set up Kunai" },
  { id: "systems", title: "Choose your system" },
  { id: "daily", title: "Watch a video" },
  { id: "offline", title: "Watch offline" },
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
