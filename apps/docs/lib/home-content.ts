import { codeMetadata } from "./code-metadata";
import { CANONICAL_INSTALL, NATIVE_INSTALL_PS1 } from "./install-commands";

/**
 * Every word on the home page, in the order it is read.
 *
 * The page sells one action, copying the install command, so a line earns its
 * place by helping someone decide that. Numbers and names come from code
 * metadata, never from memory.
 */

/** Films and shows share one search mode; the page still names all four kinds. */
export const homeKinds = [
  {
    title: "Anime",
    line: "Sub or dub. Openings are skipped when timings exist.",
    art: "moth",
  },
  { title: "Series", line: "Opens where you stopped, then lines up the next.", art: "bus" },
  { title: "Films", line: "Pick the quality, audio and subtitles.", art: "salt" },
  { title: "YouTube", line: "Videos, Shorts and playlists.", art: "bridge" },
] as const;

export const homeHero = {
  title: "Type a title, watch it in mpv",
  description:
    "Kunai finds anime, films, series and YouTube on third-party sites, and checks the stream plays before it opens.",
  installCommands: { unix: CANONICAL_INSTALL, windows: NATIVE_INSTALL_PS1 },
  fine: "Free and open source. Plays in mpv or VLC.",
} as const;

export const homeRecording = {
  title: "This is a terminal. Your browser stays closed.",
  credit: "Recorded in Kitty. Waits are trimmed. Films by Blender Studio, CC BY.",
} as const;

/** Real source names, so the race on the page is between sources Kunai ships. */
export function raceSources(count = 4): readonly string[] {
  // The order Kunai tries films and series in, from the shipped defaults.
  const names = new Map<string, string>(
    codeMetadata.providers.map((provider) => [provider.id, provider.displayName]),
  );
  return codeMetadata.providerDefaults.series.order
    .slice(0, count)
    .map((id) => names.get(id) ?? id);
}

export const homeRace = {
  title: "Sources race. The first that plays wins.",
  line: "More than ten sources. If one is down or stalls, Kunai moves to the next.",
} as const;

export const homeShare = {
  title: "Send someone this exact moment",
  line: "Press Ctrl+Shift+S while you watch. The link opens at that second.",
} as const;

export const homeOffline = {
  title: "Download now, watch on the train",
  line: "Downloads run in the background and play with no connection.",
} as const;

export const homeTerminals = {
  title: "Works in any terminal, shines in Kitty and Ghostty",
  line: "Arrow keys, mouse or touchpad. Kunai uses the best pictures your terminal can draw.",
} as const;

export type HomeQuestion = {
  readonly question: string;
  readonly answer: string;
  readonly link: { readonly label: string; readonly href: string };
};

export const homeQuestions: readonly HomeQuestion[] = [
  {
    question: "What does the installer do?",
    answer:
      "It checks the download against its checksum and puts one program in ~/.local/bin. It refuses to run as root.",
    link: { label: "Read the script", href: "/install.sh" },
  },
  {
    question: "What do I need?",
    answer:
      "Linux, macOS or Windows, and mpv or VLC. YouTube and downloads also need yt-dlp. Android in Termux is experimental.",
    link: { label: "See supported platforms", href: "/docs/users/platforms" },
  },
  {
    question: "What does it send about me?",
    answer:
      "Usage counting is off unless you say yes, and never includes titles, searches or sources. History stays on your machine. Searches and streams still reach the sites that serve them.",
    link: { label: "Read about privacy", href: "/privacy" },
  },
  {
    question: "What does it cost?",
    answer:
      "Nothing. Every feature is free for everyone, and sponsors help keep the sources working.",
    link: { label: "Support Kunai", href: "/support" },
  },
  {
    question: "How do I remove it?",
    answer:
      "Run kunai uninstall. Add --purge to also delete settings, history and the default downloads folder.",
    link: { label: "Install and update guide", href: "/docs/users/install-and-update" },
  },
];

export const homeEnd = { title: "Pick something to watch tonight" } as const;
