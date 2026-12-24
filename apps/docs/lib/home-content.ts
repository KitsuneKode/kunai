import type { Kind } from "./demo/titles";
import { docsGithubRepoUrl } from "./docs-github";

/**
 * The words of the home page that repeat a shape: kinds, reasons, questions.
 *
 * The page sells one action, copying the install command, so a line earns its
 * place by helping someone decide that.
 */

/** Films and series share one search tab; the page still names all four kinds. */
export const homeKinds = [
  {
    kind: "films",
    title: "Films",
    line: "Choose the quality, audio and subtitles the source offers.",
    guide: "/docs/users/films-and-series",
  },
  {
    kind: "series",
    title: "Series",
    line: "Every episode on one page, colored by its rating.",
    guide: "/docs/users/films-and-series#watch-a-series",
  },
  {
    kind: "anime",
    title: "Anime",
    line: "Subtitles or a dub, and openings skipped when the timing is known.",
    guide: "/docs/users/anime",
  },
  {
    kind: "youtube",
    title: "YouTube",
    line: "Videos, Shorts and playlists, played in mpv.",
    guide: "/docs/users/youtube",
  },
] as const satisfies readonly {
  readonly kind: Kind;
  readonly title: string;
  readonly line: string;
  /** How to watch it, step by step. */
  readonly guide: string;
}[];

/** The keys that make the terminal a remote for the video in the other window. */
export const homeKeys = [
  { keys: ["Space"], does: "Pause or resume" },
  { keys: ["←", "→"], does: "Jump 10 seconds" },
  { keys: ["n"], does: "Play the next episode" },
  { keys: ["w"], does: "See what’s up next" },
  { keys: ["z"], does: "Fall asleep: the sound fades, then the video stops" },
  { keys: ["Ctrl", "G"], does: "Go home from any screen" },
] as const;

type Proof = { readonly label: string; readonly href: string };

/** Why it is safe to paste a command from a stranger, each with its proof. */
export const homeTrust: readonly {
  readonly title: string;
  readonly line: string;
  readonly links: readonly Proof[];
}[] = [
  {
    title: "Read the code",
    line: "Kunai is free to use and change under the MIT license.",
    links: [{ label: "View Kunai on GitHub", href: docsGithubRepoUrl() }],
  },
  {
    title: "Your history stays with you",
    line: "You can watch without an account. Kunai counts your install only if you say yes.",
    links: [{ label: "See what Kunai sends", href: "/privacy" }],
  },
  {
    title: "The download is checked",
    line: "The installer compares it with the published checksum. If they differ, it stops.",
    links: [
      { label: "Linux and macOS script", href: "/install.sh" },
      { label: "Windows script", href: "/install.ps1" },
    ],
  },
];

export type HomeQuestion = {
  readonly question: string;
  readonly answer: string;
  readonly link: Proof;
};

/** Each answer stands on its own, because search engines and assistants quote it alone. */
export const homeQuestions: readonly HomeQuestion[] = [
  {
    question: "What is Kunai, and is it free?",
    answer:
      "Kunai is a free, open-source terminal app for films, series, anime and YouTube. It finds a stream and opens it in a video player. Every feature is free, and you don’t need a Kunai account.",
    link: { label: "See what Kunai can do", href: "/docs/users/what-you-can-do" },
  },
  {
    question: "What do I need to run Kunai?",
    answer:
      "Kunai runs on Linux, macOS and Windows. Use mpv or VLC for films, series and anime. YouTube requires mpv and yt-dlp. Android support through Termux is experimental.",
    link: { label: "Choose your system", href: "/docs/users/platforms" },
  },
  {
    question: "Where does Kunai get videos?",
    answer:
      "Kunai finds streams on third-party sites. Your player connects to the site directly. Kunai neither hosts nor uploads videos. Titles, quality and subtitles depend on the source.",
    link: { label: "Read about sources", href: "/docs/users/supported-and-unsupported#disclaimer" },
  },
  {
    question: "How does Kunai compare with ani-cli?",
    answer:
      "Both apps let you search for anime in a terminal. Kunai also plays films, series and YouTube. It can try another source when a stream fails and keep downloaded episodes in a local library.",
    link: { label: "Compare Kunai and ani-cli", href: "/docs/users/kunai-and-ani-cli" },
  },
  {
    question: "How do I resume a film or series in Kunai?",
    answer:
      "Run kunai --continue to pick up where you stopped. To choose a different title, type /history inside Kunai, select the title and press Enter.",
    link: {
      label: "Continue watching",
      href: "/docs/users/continue-watching-and-new-episodes",
    },
  },
  {
    question: "What can I do if a stream freezes?",
    answer:
      "In the Kunai terminal window, press r to retry the current source. If the picture still doesn’t move, press Shift+F to try another source. In the mpv window, use Ctrl+R to retry.",
    link: { label: "Fix playback", href: "/docs/users/playback-and-recovery" },
  },
  {
    question: "Can I watch offline with Kunai?",
    answer:
      "Kunai can save videos for offline playback with yt-dlp. Type /downloads in Kunai to check progress. Open /library to play completed downloads without a connection.",
    link: { label: "Download a video", href: "/docs/users/downloads-and-offline" },
  },
  {
    question: "How do I uninstall Kunai without losing my history?",
    answer:
      "Run kunai uninstall to remove Kunai and keep your history, settings and downloads. Avoid --purge if you want to keep them. It deletes your settings, history and default download folder.",
    link: { label: "See removal options", href: "/docs/users/install-and-update" },
  },
];
