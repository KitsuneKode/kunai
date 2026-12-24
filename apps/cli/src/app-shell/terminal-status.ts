import type { Container } from "@/container";
import { seasonEpisodeCode } from "@/domain/media/spoken-episode";
import type { PlaybackStatsSnapshot } from "@/domain/playback/playback-stats-snapshot";
import type { SessionState } from "@/domain/session/SessionState";
import { isMultiplexed } from "@/image/capability";

import { plainModeEnabled } from "./plain-mode";

/** What the tab says, and the bar the tab or taskbar draws. */
export type TerminalStatus = {
  readonly title: string;
  readonly bar: TerminalBar | null;
  readonly about: "playback" | "downloads" | null;
};

type TerminalBar =
  | { readonly kind: "busy" | "error" }
  | { readonly kind: "moving" | "paused"; readonly percent: number };

type RunningDownload = { readonly status: string; readonly progressPercent: number };

const ESC = "\x1b";
const BEL = "\x07";
const IDLE_TITLE = "Kunai";
const POLL_MS = 2_000;
/** Terminals drop a bar that goes quiet, so a slow one is sent again. */
const REPEAT_MS = 10_000;

const SAVE_TITLE = `${ESC}[22;2t`;
const RESTORE_TITLE = `${ESC}[23;2t`;
const HIDE_BAR = `${ESC}]9;4;0;0${BEL}`;

/**
 * Which bars to send this terminal. Unknown ones get none, because the same
 * bytes can come up as a desktop notification there. Kitty, Ghostty and iTerm2
 * draw the bar across the top of the window, over the player's own, so they
 * only get it for downloads.
 */
export function barsFor(env: NodeJS.ProcessEnv): "all" | "downloads" | "none" {
  if (isMultiplexed(env)) {
    const passesOn = env.TERM_PROGRAM === "tmux" && versionAtLeast(env.TERM_PROGRAM_VERSION, 3, 7);
    return passesOn ? "downloads" : "none";
  }
  const program = env.TERM_PROGRAM?.toLowerCase();
  if (
    env.KITTY_WINDOW_ID ||
    program === "ghostty" ||
    env.TERM === "xterm-ghostty" ||
    env.TERM_FEATURES?.includes("P")
  ) {
    return "downloads";
  }
  const inTheTab =
    env.WT_SESSION ||
    env.ConEmuANSI === "ON" ||
    program === "wezterm" ||
    versionAtLeast(env.PTYXIS_VERSION, 48, 0) ||
    Number(env.KONSOLE_VERSION ?? 0) >= 260_400;
  return inTheTab ? "all" : "none";
}

function versionAtLeast(version: string | undefined, major: number, minor: number): boolean {
  const [have = 0, haveMinor = 0] = (version ?? "").split(".").map((part) => Number.parseInt(part));
  return have > major || (have === major && haveMinor >= minor);
}

export function describeTerminalStatus(
  state: Pick<SessionState, "playbackStatus" | "currentTitle" | "currentEpisode">,
  stats: PlaybackStatsSnapshot | null,
  downloads: () => readonly RunningDownload[],
): TerminalStatus {
  const playing = playingBar(state.playbackStatus, stats);
  if (playing !== undefined) {
    return { title: titleOf(state), bar: playing, about: "playback" };
  }
  const running = downloads().filter((job) => job.status === "running");
  if (running.length === 0) return { title: IDLE_TITLE, bar: null, about: null };
  const total = running.reduce((sum, job) => sum + job.progressPercent, 0);
  const percent = whole(total / running.length);
  return { title: IDLE_TITLE, bar: { kind: "moving", percent }, about: "downloads" };
}

/** `undefined` when nothing is playing; `null` when it is, with no known length. */
function playingBar(
  status: SessionState["playbackStatus"],
  stats: PlaybackStatsSnapshot | null,
): TerminalBar | null | undefined {
  if (status === "idle" || status === "finished") return undefined;
  if (status === "error") return { kind: "error" };
  const { positionSeconds, durationSeconds } = stats ?? {};
  if (status === "loading" || status === "ready" || positionSeconds === undefined) {
    return { kind: "busy" };
  }
  if (!durationSeconds) return null;
  const percent = whole((positionSeconds / durationSeconds) * 100);
  return { kind: status === "paused" ? "paused" : "moving", percent };
}

function whole(percent: number): number {
  return Math.min(100, Math.max(0, Math.round(percent)));
}

function titleOf({
  currentTitle,
  currentEpisode,
}: Pick<SessionState, "currentTitle" | "currentEpisode">): string {
  if (!currentTitle) return IDLE_TITLE;
  if (currentTitle.type !== "series" || !currentEpisode) return currentTitle.name;
  return `${currentTitle.name} ${seasonEpisodeCode(currentEpisode.season, currentEpisode.episode)}`;
}

function barSequence(bar: TerminalBar | null): string {
  switch (bar?.kind) {
    case "moving":
      return `${ESC}]9;4;1;${bar.percent}${BEL}`;
    case "paused":
      return `${ESC}]9;4;4;${bar.percent}${BEL}`;
    case "busy":
      return `${ESC}]9;4;3;0${BEL}`;
    case "error":
      return `${ESC}]9;4;2;100${BEL}`;
    default:
      return HIDE_BAR;
  }
}

/** Titles come from catalogs, so nothing in one may end or start a sequence. */
function titleSequence(title: string): string {
  return `${ESC}]2;${title.replace(/\p{Cc}+/gu, " ").trim()}${BEL}`;
}

type StatusPorts = {
  readonly bars: ReturnType<typeof barsFor>;
  readonly enabled: () => boolean;
  readonly read: () => TerminalStatus;
  readonly write: (data: string) => void;
  /**
   * Call back whenever the answer of `read` may have changed. "a little" can
   * wait for the timer when one is running.
   */
  readonly subscribe: (changed: (howMuch: "a lot" | "a little") => void) => () => void;
  readonly now?: () => number;
  readonly startTimer?: (tick: () => void, everyMs: number) => () => void;
};

/**
 * Keep the tab in step with what is going on. Only changes are written, and a
 * timer runs only while there is a bar: an idle Kunai sends nothing at all.
 */
export function followTerminalStatus({
  bars,
  enabled,
  read,
  write,
  subscribe,
  now = Date.now,
  startTimer = everyInterval,
}: StatusPorts): () => void {
  let title: string | null = null;
  let bar = HIDE_BAR;
  let sentAt = 0;
  let stopTimer: (() => void) | null = null;

  const clear = () => {
    stopTimer?.();
    stopTimer = null;
    if (bar !== HIDE_BAR) write(HIDE_BAR);
    if (title !== null) write(RESTORE_TITLE);
    bar = HIDE_BAR;
    title = null;
  };

  const sync = () => {
    if (!enabled()) {
      clear();
      return;
    }
    const next = read();
    if (next.title !== title) {
      write(`${title === null ? SAVE_TITLE : ""}${titleSequence(next.title)}`);
      title = next.title;
    }
    const wanted = bars === "all" || bars === next.about ? next.bar : null;
    const nextBar = barSequence(wanted);
    const repeat = nextBar !== HIDE_BAR && now() - sentAt >= REPEAT_MS;
    if (nextBar !== bar || repeat) {
      write(nextBar);
      bar = nextBar;
      sentAt = now();
    }
    if (wanted) {
      stopTimer ??= startTimer(sync, POLL_MS);
    } else {
      stopTimer?.();
      stopTimer = null;
    }
  };

  const unsubscribe = subscribe((howMuch) => {
    if (howMuch === "a lot" || !stopTimer) sync();
  });
  sync();
  return () => {
    unsubscribe();
    clear();
  };
}

function everyInterval(tick: () => void, everyMs: number): () => void {
  const timer = setInterval(tick, everyMs);
  timer.unref();
  return () => clearInterval(timer);
}

/** Start following this session. The tab is put back when the shell closes, however it closes. */
export function startTerminalStatus(container: Container): () => void {
  const { config, stateManager, playerControl, downloadService } = container;
  if (!process.stdout.isTTY || plainModeEnabled()) return () => undefined;
  const stop = followTerminalStatus({
    bars: barsFor(process.env),
    enabled: () => config.terminalStatus,
    read: () =>
      describeTerminalStatus(stateManager.getState(), playerControl.getStatsSnapshot(), () =>
        downloadService.listActive(),
      ),
    write: (data) => {
      process.stdout.write(data);
    },
    subscribe: (changed) => {
      const offState = stateManager.subscribe(() => changed("a lot"));
      const offDownloads = downloadService.onEvent(({ type }) =>
        changed(type === "progress" ? "a little" : "a lot"),
      );
      return () => {
        offState();
        offDownloads();
      };
    },
  });
  const finish = () => {
    process.removeListener("exit", finish);
    stop();
  };
  process.once("exit", finish);
  return finish;
}
