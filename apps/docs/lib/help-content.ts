import { docsGithubDiscussionsUrl, docsGithubIssueTemplateUrl } from "./docs-github";

export const HELP_PATH = "/help";

export type HelpFix = {
  /** Exactly what to press, type or run. */
  readonly press: string;
  readonly does: string;
};

export type HelpSymptom = {
  /** Also the fragment, so a reply can link straight to one answer. */
  readonly id: string;
  readonly title: string;
  readonly fixes: readonly HelpFix[];
  readonly more: { readonly label: string; readonly href: string };
};

/**
 * The first things to try, in the order that costs the least.
 *
 * Longer explanations live in the troubleshooting guide. This page exists for
 * someone who was about to watch something and wants to get back to it.
 */
export const helpSymptoms: readonly HelpSymptom[] = [
  {
    id: "wont-play",
    title: "A title won’t play, or it stopped",
    fixes: [
      { press: "r", does: "Gets a fresh stream from the same source and picks up where you were." },
      { press: "Shift+F", does: "Tries the next source while it loads or plays." },
      { press: "p", does: "Picks another source once Kunai has stopped trying." },
      { press: "/recompute", does: "Forgets the saved stream for this episode and looks again." },
    ],
    more: {
      label: "More on playback failures",
      href: "/docs/users/troubleshooting#no-stream-found",
    },
  },
  {
    id: "no-player",
    title: "The player never opens",
    fixes: [
      {
        press: "mpv --version",
        does: "If this fails, install mpv with the guide below.",
      },
      { press: "kunai --setup", does: "Checks again for mpv, yt-dlp and the rest." },
    ],
    more: {
      label: "Install mpv on your system",
      href: "/docs/users/mpv-setup",
    },
  },
  {
    id: "no-results",
    title: "A search finds nothing",
    fixes: [
      {
        press: "Tab",
        does: "Switches between series and films, anime, and YouTube. Search again there.",
      },
      { press: "kunai doctor", does: "Says whether an anime site may be refusing your network." },
    ],
    more: {
      label: "Anime searches that find nothing",
      href: "/docs/users/platforms#anime-searches-that-find-nothing",
    },
  },
  {
    id: "subtitles-audio",
    title: "Wrong subtitles, audio or quality",
    fixes: [
      { press: "/tracks", does: "Lists the sources, qualities, audio and subtitles Kunai found." },
      { press: "Shift+F", does: "Tries another source when this one has no subtitles." },
    ],
    more: {
      label: "More on subtitles",
      href: "/docs/users/troubleshooting#no-subtitles-or-the-wrong-ones",
    },
  },
  {
    id: "no-pictures",
    title: "Posters are blocky or missing",
    fixes: [
      { press: "/image", does: "Turns the picture pane on or off." },
      {
        press: "set -g allow-passthrough on",
        does: "If you use tmux, add this to its config. It needs tmux 3.3 or later, inside Kitty or Ghostty.",
      },
    ],
    more: {
      label: "What each terminal can draw",
      href: "/docs/users/platforms#pictures-in-your-terminal",
    },
  },
  {
    id: "install",
    title: "It won’t install, update or start",
    fixes: [
      {
        press: "kunai doctor",
        does: "Finds duplicate installs and PATH problems, and says how to fix them.",
      },
      {
        press: "kunai rollback",
        does: "Goes back to the previous version, if it is still on your computer.",
      },
    ],
    more: {
      label: "More on install problems",
      href: "/docs/users/troubleshooting#kunai-will-not-install-update-or-start",
    },
  },
  {
    id: "still-stuck",
    title: "None of that helped",
    fixes: [
      {
        press: "/export-diagnostics",
        does: "Saves a report without stream links. Read it before you share it.",
      },
      { press: "/report-issue", does: "Opens a report on GitHub." },
    ],
    more: {
      label: "Report a broken source",
      href: docsGithubIssueTemplateUrl("provider_issue.yml"),
    },
  },
];

export const helpQuestionsUrl = docsGithubDiscussionsUrl();
