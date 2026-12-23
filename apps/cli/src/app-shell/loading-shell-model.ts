import { MANAGED_MPV_CAPABILITIES } from "@/domain/playback/player-capabilities";
import type { PlaybackStartupStage } from "@/services/playback/playback-startup-timeline";

import { footerKeyFromBinding, KEYBINDINGS, type KeyBinding } from "./keybindings";
import type { FooterAction, LoadingShellState, ShellMode } from "./types";

type LoadingFooterBindingId =
  | "command-palette"
  | "help"
  | "loading-history"
  | "loading-settings"
  | "loading-title-control-menu"
  | "player-autoplay"
  | "player-autoskip"
  | "player-diagnostics"
  | "player-episode"
  | "player-fallback"
  | "player-next"
  | "player-previous"
  | "player-quality"
  | "player-source"
  | "player-stop"
  | "player-stop-after-current"
  | "remote-pause";

function footerActionFromBinding(
  id: LoadingFooterBindingId,
  action: FooterAction["action"],
  bindings: readonly KeyBinding[],
  options: {
    readonly label?: string;
    readonly primary?: boolean;
    readonly disabled?: boolean;
  } = {},
): FooterAction {
  const binding = bindings.find((candidate) => candidate.id === id);
  return {
    key: binding ? (footerKeyFromBinding(binding).split(", ")[0] ?? "") : "",
    label: options.label ?? binding?.hintLabel ?? binding?.label ?? String(action),
    action,
    primary: options.primary,
    disabled: options.disabled,
  };
}

const STARTUP_STAGE_COPY: Record<PlaybackStartupStage, string> = {
  "episode-bootstrap-started": "Preparing episode context",
  "timing-fetch-started": "Fetching skip timing",
  "episode-context-ready": "Loading episode metadata",
  "resolve-started": "Finding a stream",
  "resolve-complete": "Verifying stream availability",
  "timing-wait-started": "Waiting for skip timing",
  "timing-ready": "Skip timing ready",
  "stream-prepared": "Preparing media for player",
  "media-materialized": "Media ready for playback",
  "player-launch": "Launching player",
  "mpv-process-started": "Starting mpv",
  "ipc-connected": "Connected to player",
  "player-ready": "Player ready",
  "subtitle-attached": "Subtitles attached",
  "first-progress": "Buffering playback",
};

const YOUTUBE_STARTUP_STAGE_COPY: Partial<Record<PlaybackStartupStage, string>> = {
  "episode-bootstrap-started": "Preparing YouTube selection",
  "episode-context-ready": "Loading YouTube metadata",
  "resolve-started": "Opening YouTube",
  "resolve-complete": "YouTube stream options ready",
  "stream-prepared": "Preparing yt-dlp playback arguments",
  "media-materialized": "YouTube watch URL ready for mpv",
  "player-launch": "Launching mpv with yt-dlp",
  "mpv-process-started": "Starting mpv with yt-dlp",
  "player-ready": "Player ready for YouTube playback",
  "first-progress": "Buffering YouTube playback",
};

/** User-facing status line for a playback startup timeline stage. */
export function loadingStageCopy(stage: PlaybackStartupStage, mode?: ShellMode): string {
  if (mode === "youtube") return YOUTUBE_STARTUP_STAGE_COPY[stage] ?? STARTUP_STAGE_COPY[stage];
  return STARTUP_STAGE_COPY[stage];
}

/** Prefer explicit playback detail; otherwise derive honest copy from startup stage. */
export function resolveHonestLoadingStageDetail(input: {
  readonly startupStage: PlaybackStartupStage | null;
  readonly playbackDetail?: string | null;
  readonly mode?: ShellMode;
}): string | undefined {
  const explicit = input.playbackDetail?.trim();
  if (explicit) return explicit;
  if (input.startupStage) return loadingStageCopy(input.startupStage, input.mode);
  return undefined;
}

export function buildLoadingFooterActions(state: LoadingShellState): readonly FooterAction[] {
  const bindings = KEYBINDINGS;
  const fallbackLabel = state.fallbackProviderName
    ? `next: ${state.fallbackProviderName}`
    : "another source";
  const isSeriesPlayback =
    state.titleType !== "movie" &&
    Boolean(state.isSeriesPlayback || state.hasNextEpisode || state.hasPreviousEpisode);

  if (state.autoNext) {
    return state.autoNext.answer || state.autoNext.secondsLeft <= 0
      ? []
      : [
          // Starting now and stopping are beside the countdown itself.
          footerActionFromBinding("player-autoplay", "toggle-autoplay", bindings, {
            label: "autoplay off",
          }),
        ];
  }

  if (state.operation === "playing") {
    const player = state.playerCapabilities ?? MANAGED_MPV_CAPABILITIES;
    const reachable = player.observation !== "detached";
    return [
      ...(reachable
        ? [
            footerActionFromBinding("remote-pause", undefined, bindings, {
              label: state.paused ? "play" : "pause",
            }),
          ]
        : []),
      ...(reachable && state.hasNextEpisode
        ? [footerActionFromBinding("player-next", "next", bindings, { primary: true })]
        : []),
      // Ahead of the rest: a narrow row drops keys from the end.
      footerActionFromBinding("player-stop", "quit", bindings, { label: "stop" }),
      ...(isSeriesPlayback
        ? [footerActionFromBinding("player-episode", "pick-episode", bindings)]
        : []),
      ...(reachable
        ? [
            footerActionFromBinding("player-source", "source", bindings, {
              label: "source",
              primary: !state.hasNextEpisode,
            }),
          ]
        : []),
      ...(reachable ? [footerActionFromBinding("player-quality", "quality", bindings)] : []),
      ...(reachable && state.hasPreviousEpisode
        ? [footerActionFromBinding("player-previous", "previous", bindings)]
        : []),
      footerActionFromBinding("command-palette", "command-mode", bindings),
    ];
  }

  return [
    ...(state.cancellable
      ? [
          // Esc cancels everywhere else, so it is the key to name. q still works.
          { key: "Esc", label: "cancel", action: "quit", primary: true } as const,
        ]
      : []),
    ...(state.commands?.some((command) => command.id === "provider")
      ? [{ key: "/provider", label: "all sources", action: "provider" } as const]
      : []),
    ...(state.fallbackAvailable
      ? [footerActionFromBinding("player-fallback", "fallback", bindings, { label: fallbackLabel })]
      : []),
    ...(state.hasStreamCandidates
      ? [footerActionFromBinding("player-source", "source", bindings, { label: "source" })]
      : []),
    footerActionFromBinding("command-palette", "command-mode", bindings),
  ];
}

export function buildPlaybackSignalRail(
  state: Pick<LoadingShellState, "qualityLabel" | "downloadStatus" | "subtitleTrack">,
): string[] {
  const lines: string[] = [];
  if (state.qualityLabel?.trim()) {
    const fpsMatch = state.qualityLabel.match(/(\d+)\s*fps\b/i);
    const resolution = state.qualityLabel
      .replace(/\s*[·|,]\s*\d+\s*fps\b/gi, "")
      .replace(/\d+\s*fps\b/gi, "")
      .trim();
    if (resolution) {
      lines.push(fpsMatch ? `${resolution}, ${fpsMatch[1]}fps` : resolution);
    } else if (fpsMatch) {
      lines.push(`${fpsMatch[1]}fps`);
    }
  }
  if (state.downloadStatus?.trim()) {
    const speed = state.downloadStatus.replace(/^dl:\s*/i, "").trim();
    if (speed) lines.push(speed.includes("↓") ? speed : `${speed} ↓`);
  }
  if (state.subtitleTrack?.trim()) {
    const track = state.subtitleTrack.trim();
    lines.push(/^sub\b/i.test(track) ? track : `sub ${track}`);
  }
  return lines;
}
