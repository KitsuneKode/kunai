// What the failed screen says, and which button is selected
//
// Pure. One headline in human words, a line only when it helps someone act,
// and the best next step first. What Kunai tried stays one key away.

import type { PlaybackProblem } from "@/domain/playback/playback-problem";

import type { ErrorDebugExcerpt } from "./error-debug-excerpt";
import type { PlaybackFailureWaterfallModel } from "./playback-failure-waterfall";
import { sanitizeTerminalText } from "./shell-text";

export type FailureActionId =
  | "retry"
  | "source"
  | "add-source"
  | "tracks"
  | "report-issue"
  | "export-diagnostics"
  | "back";

export type FailureView = {
  readonly headline: string;
  readonly line?: string;
  /** The one command that fixes this machine. */
  readonly command?: string;
  /** Short plain hint shown below the recovery actions. */
  readonly hint?: string;
  /** Best next step first; it is the one Enter runs. */
  readonly actions: readonly FailureActionId[];
};

export const FAILURE_ACTION_LABELS = {
  retry: "Try again",
  source: "Another source",
  "add-source": "Add a source",
  tracks: "Pick a stream",
  "report-issue": "Report issue",
  "export-diagnostics": "Export diagnostics",
  back: "Back",
} as const satisfies Record<FailureActionId, string>;

export type FailureViewInput = {
  readonly problem: PlaybackProblem | null | undefined;
  /** What the phase reported, for a failure without a known cause. */
  readonly message?: string | null;
  /** The source that failed last. */
  readonly source?: string;
  /** Every source that was asked, by name. */
  readonly asked?: readonly string[];
  readonly can: Readonly<Record<"retry" | "source" | "tracks", boolean>> & {
    readonly "add-source"?: boolean;
    readonly "report-issue"?: boolean;
    readonly "export-diagnostics"?: boolean;
  };
  /** The single install command for this machine, per tool; absent when unknown. */
  readonly commands?: {
    readonly player?: string | null;
    readonly ytDlp?: string | null;
    readonly curlImpersonate?: string | null;
  };
  /** False when anime requests leave here without a browser-like handshake. */
  readonly curlImpersonates?: boolean;
};

type Words = Omit<FailureView, "actions"> & {
  /** Changing the source is likelier to help than asking the same one again. */
  readonly sourceFirst?: boolean;
  /** Another source cannot fix this. */
  readonly local?: boolean;
};

const NOTHING = { retry: false, source: false, tracks: false } as const;
const INSTALL_THEN_RETRY = "Install it, then try again.";

function words(input: FailureViewInput): Words {
  const { problem, commands } = input;
  const source = input.source?.trim() || "The source";
  switch (problem?.cause) {
    case "mpv-missing":
      return missing("mpv", `Kunai plays video with it. ${INSTALL_THEN_RETRY}`, commands?.player);
    case "vlc-missing":
      return missing("VLC", INSTALL_THEN_RETRY, commands?.player);
    case "yt-dlp-missing":
      return missing("yt-dlp", `YouTube needs it. ${INSTALL_THEN_RETRY}`, commands?.ytDlp);
    case "android-intent-launcher-missing":
      return missing("termux-am", INSTALL_THEN_RETRY, "pkg install termux-am");
    case "runtime-missing":
      return {
        headline: "This source needs a tool you don't have",
        line: "Type /setup from search to see which.",
        sourceFirst: true,
      };
    case "network-offline":
      return {
        headline: "You're offline",
        line: "What you downloaded still plays, in /library.",
        local: true,
      };
    case "network":
      return { headline: `Could not reach ${source}`, line: "Your connection may have dropped." };
    case "provider-timeout":
      return { headline: `${source} did not answer` };
    case "provider-session":
      return {
        headline: `${source} needs you to sign in`,
        line: "Add the session in /settings, or use another source.",
        sourceFirst: true,
      };
    case "provider-access": {
      const fix = input.curlImpersonates === false ? commands?.curlImpersonate : null;
      return {
        headline: `${source} refused the request`,
        ...(fix ? { line: "Installing this often helps:", command: fix } : null),
        sourceFirst: true,
      };
    }
    case "no-stream":
      return nothingFound(input.asked ?? []);
    case "expired-stream":
    case "seek-stuck":
    case "ipc-stuck":
    case "player-exited":
    case "network-buffering":
      return { headline: "The stream stopped" };
    case "offline-file-unavailable":
      return {
        headline: "This download is missing",
        line: "Download it again from /library.",
        local: true,
      };
    case "local-playback-failed":
      return {
        headline: "This file would not open",
        line: "The player could not read it. Try again, or download it again.",
        local: true,
      };
    default:
      return { headline: "It did not start", line: input.message?.trim() || undefined };
  }
}

function nothingFound(asked: readonly string[]): Words {
  const [only, ...more] = asked;
  if (only && more.length === 0)
    return { headline: `No stream found on ${only}`, sourceFirst: true };
  return {
    headline: "No stream found",
    ...(only ? { line: `Asked ${asked.slice(0, -1).join(", ")} and ${asked.at(-1)}.` } : null),
    sourceFirst: true,
  };
}

function missing(name: string, line: string, command: string | null | undefined): Words {
  return {
    headline: `${name} is not installed`,
    line,
    ...(command ? { command } : null),
    local: true,
  };
}

/** The same words in one line, for the screens you go back to. */
export function failureHeadline(problem: PlaybackProblem): string {
  return sanitizeTerminalText(words({ problem, can: NOTHING }).headline);
}

export function buildFailureView(input: FailureViewInput): FailureView {
  const { sourceFirst = false, local = false, ...said } = words(input);
  const offerAddSource = input.problem?.cause === "no-stream" && input.can["add-source"] === true;
  const offerReport = !local && input.can["report-issue"] === true;
  const offerExport = !local && input.can["export-diagnostics"] === true;
  const hint =
    offerReport && offerExport
      ? "Use /report-issue or /export-diagnostics. Nothing is sent automatically."
      : offerReport
        ? "Use /report-issue to report this. Nothing is sent automatically."
        : offerExport
          ? "Use /export-diagnostics to save a local report. Nothing is sent."
          : undefined;
  const order: readonly Exclude<FailureActionId, "back" | "report-issue" | "export-diagnostics">[] =
    sourceFirst
      ? ["source", ...(offerAddSource ? (["add-source"] as const) : []), "retry", "tracks"]
      : ["retry", "source", ...(offerAddSource ? (["add-source"] as const) : []), "tracks"];
  return {
    headline: sanitizeTerminalText(said.headline),
    ...(said.line ? { line: sanitizeTerminalText(said.line) } : null),
    ...(said.command ? { command: said.command } : null),
    ...(hint ? { hint } : null),
    actions: [
      ...order.filter((id) => Boolean(input.can[id]) && (id === "retry" || !local)),
      ...(offerReport ? (["report-issue"] as const) : []),
      ...(offerExport ? (["export-diagnostics"] as const) : []),
      "back",
    ],
  };
}

/** What was tried, for whoever asks: the attempts that failed, then the raw reason. */
export function failureDetailLines(input: {
  readonly message?: string | null;
  readonly waterfall?: PlaybackFailureWaterfallModel | null;
  readonly debugExcerpt?: ErrorDebugExcerpt | null;
}): readonly string[] {
  const attempts = (input.waterfall?.rows ?? []).map(({ label, detail }) =>
    [label, detail].filter(Boolean).join(": "),
  );
  return [
    ...attempts,
    ...(input.waterfall?.truncated ? ["More in /diagnostics"] : []),
    input.message?.trim(),
    input.debugExcerpt?.message,
    input.debugExcerpt?.topFrame,
  ]
    .filter((line): line is string => Boolean(line))
    .map(sanitizeTerminalText)
    .filter((line, index, all) => all.indexOf(line) === index);
}
