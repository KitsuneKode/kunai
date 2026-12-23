import { codeMetadata } from "./code-metadata";
import { docsGithubRepoUrl } from "./docs-github";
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
  { title: "Anime", line: "Sub or dub, with openings skipped when timings exist.", art: "moth" },
  { title: "Series", line: "Opens where you stopped, then lines up the next.", art: "bus" },
  { title: "Films", line: "Choose the quality, audio and subtitles.", art: "salt" },
  { title: "YouTube", line: "Videos, Shorts and playlists.", art: "bridge" },
] as const;

export const homeHero = {
  title: "Type a title, watch it in mpv",
  description:
    "Anime, films, series and YouTube, from your terminal. Kunai finds a stream on third-party sites and checks that it plays.",
  installCommands: { unix: CANONICAL_INSTALL, windows: NATIVE_INSTALL_PS1 },
  fine: "Free, open source, no account. Plays in mpv or VLC.",
  credit: "Recorded in Kitty, waits trimmed. Films by Blender Studio, CC BY.",
} as const;

/**
 * The opening, in the words the app uses for it. `art` is the painting each
 * answer turns to, and the title the drawn terminal then searches for.
 */
export const homeOpening = {
  button: "Play the opening",
  name: "Kunai",
  line: "Type a title, watch it.",
  start: "Start",
  question: "What do you watch?",
  answers: [
    { label: "Films and series", art: "bus", command: 'kunai -S "Dune"' },
    { label: "Anime", art: "moth", command: 'kunai -a -S "Frieren"' },
    { label: "YouTube", art: "bridge", command: "kunai -y" },
  ],
  computer: { title: "Paste this in your terminal", next: "Then run" },
  phone: {
    title: "Kunai runs on a computer",
    line: "Send yourself this page and open it there.",
    android: "Set it up on Android (experimental)",
  },
  tryHere: "Try it here first",
} as const;

export const homeSend = {
  label: "Send it to your computer",
  sent: "Link copied",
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

/** Why it is safe to paste a command from a stranger, each with its proof. */
export const homeTrust = [
  {
    title: "Open source",
    line: "MIT licensed. Every line is public.",
    link: { label: "Read the code", href: docsGithubRepoUrl() },
  },
  {
    title: "No account",
    line: "History stays on your machine. Usage counting is off until you say yes.",
    link: { label: "What it sends", href: "/privacy" },
  },
  {
    title: "Checked download",
    line: "The installer compares the file with its published checksum before it runs.",
    link: { label: "Read the script", href: "/install.sh" },
  },
] as const;

export const homeTry = {
  title: "Go on, type in it",
  line: "Keys, mouse or thumb. It draws the best pictures your terminal can show, in any of twelve themes.",
  note: "A preview. Its titles are invented.",
} as const;

export const homeShare = {
  title: "Send someone this exact moment",
  line: "Press Ctrl+Shift+S in mpv to copy a link that opens at that second.",
} as const;

export const homeOffline = {
  title: "Download now, watch on the train",
  line: "Downloads run in the background and play with no connection.",
} as const;

export type HomeQuestion = {
  readonly question: string;
  readonly answer: string;
  readonly link: { readonly label: string; readonly href: string };
};

export const homeQuestions: readonly HomeQuestion[] = [
  {
    question: "What do I need?",
    answer:
      "Linux, macOS or Windows, and mpv or VLC. YouTube needs mpv and yt-dlp, and downloads need yt-dlp. Android is experimental.",
    link: { label: "Set up your system", href: "/docs/users/platforms" },
  },
  {
    question: "Where does the video come from?",
    answer:
      "Sites Kunai does not run. It hosts nothing: it looks a title up, finds a stream and hands it to your player.",
    link: { label: "What works and what does not", href: "/docs/users/supported-and-unsupported" },
  },
  {
    question: "How is it different from ani-cli?",
    answer:
      "ani-cli is a small script for anime. Kunai also plays films, series and YouTube, and changes source when one fails.",
    link: { label: "Compare them", href: "/docs/users/kunai-and-ani-cli" },
  },
  {
    question: "What does it cost?",
    answer: "Nothing. Every feature is free for everyone.",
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
