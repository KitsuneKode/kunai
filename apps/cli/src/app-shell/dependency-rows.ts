// =============================================================================
// dependency-rows.ts — what the machine has, as a pure row model
//
// Shared by the setup dependency screen and the shell's startup issue strip, so
// the two can never disagree about what is wrong or how to fix it.
// =============================================================================

import {
  resolveInstallCommand,
  type InstallProbe,
  type PlatformInstall,
} from "@/infra/os/install-commands";
import type { CapabilitySnapshot } from "@/ui";

export type DependencyState = "ok" | "degraded" | "blocking";

export type DependencyRow = {
  readonly id: string;
  /** The name of the thing a user installs, not the binary we probe for. */
  readonly name: string;
  readonly state: DependencyState;
  /** What it does here, in three words or so. */
  readonly role: string;
  /** Resolved path, or what is wrong. */
  readonly detail: string;
  /** The one command for this machine. `null` when nothing to install. */
  readonly fix: string | null;
  /** Longer explanation shown under the row when it needs attention. */
  readonly consequence?: string;
};

/** Which modes a row is relevant to. Used to keep the startup strip honest. */
export type DependencyScope = "always" | "downloads" | "youtube" | "anime";

export type ScopedDependencyRow = DependencyRow & { readonly scope: DependencyScope };

/** The probes behind "the one command for this machine", stubbable together. */
export type InstallTarget = {
  readonly which?: InstallProbe;
  readonly platform?: NodeJS.Platform;
};

function fixFor(install: PlatformInstall, target: InstallTarget): string | null {
  return resolveInstallCommand(install, target);
}

/**
 * Build the row model from a probe result.
 *
 * `which` and `platform` are threaded through only so the install-command
 * choice can be stubbed — a test that pins one package manager must pin the OS
 * too, or macOS and Windows answer with their own command. Everything else
 * already comes from the snapshot.
 */
export function buildDependencyRows(
  snapshot: CapabilitySnapshot,
  options: InstallTarget & { readonly dataDir?: string } = {},
): readonly ScopedDependencyRow[] {
  const target: InstallTarget = options;
  const issue = (id: string) => snapshot.issues.find((candidate) => candidate.id === id);

  const rows: ScopedDependencyRow[] = [];

  const mpvIssue = issue("mpv-missing");
  const mpvRequired = snapshot.mpvRequired;
  rows.push({
    id: "mpv",
    name: "mpv",
    scope: "always",
    // Degraded, not blocking: browsing, the watchlist, and the calendar all
    // work without it. Calling it blocking would be a lie about what is broken.
    state: mpvRequired && !snapshot.mpv ? "degraded" : "ok",
    role: "Plays the video",
    detail: snapshot.mpv
      ? "found on PATH"
      : mpvRequired
        ? "not found"
        : "not required by selected player",
    fix: mpvIssue ? fixFor(mpvIssue.install, target) : null,
    ...(mpvRequired && !snapshot.mpv
      ? { consequence: "Nothing can play until this is installed." }
      : null),
  });

  const hw = snapshot.mpvHardwareAccel;
  const hwMode = snapshot.mpvHwdecMode ?? "mpv-default";
  // Probe evidence gates playback only for Kunai's opt-in `auto`. In every
  // other mode the row is informational: mpv.conf, an explicit backend, or
  // mpv's own automatic policy decides without waiting for this probe.
  const hwProbeGuidesPlayback = hwMode === "auto";
  const hwUnavailable = !snapshot.mpv || hw.status === "mpv-not-found";
  const hwDegraded = hw.status === "no-hardware" || hw.status === "probe-failed";
  rows.push({
    id: "mpv-hwaccel",
    name: "mpv hwdec",
    scope: "always",
    state: hwUnavailable
      ? snapshot.mpvRequired
        ? "degraded"
        : "ok"
      : hw.status === "hardware" || hw.status === "not-probed"
        ? "ok"
        : hwDegraded && hwProbeGuidesPlayback
          ? "degraded"
          : "ok",
    role: "Plays on the graphics card",
    detail: !snapshot.mpvRequired
      ? "not used by the selected player"
      : hwUnavailable
        ? "skipped, mpv not found"
        : hw.status === "hardware"
          ? `auto-safe ok (${hw.autoSafeDriver})${hw.fromCache ? ", checked earlier" : ""}`
          : hw.status === "no-hardware"
            ? hwProbeGuidesPlayback
              ? hw.drivers.length
                ? `no usable auto-safe path, help lists ${hw.drivers.join(", ")}`
                : "no usable auto-safe path"
              : `no auto-safe hardware evidence, unused by mpv-hwdec=${hwMode}`
            : hw.status === "probe-failed"
              ? hwProbeGuidesPlayback
                ? "probe failed or timed out, so mpv decides"
                : `probe incomplete, unused by mpv-hwdec=${hwMode}`
              : hwProbeGuidesPlayback
                ? "not checked yet, r checks again"
                : `not checked, unused by mpv-hwdec=${hwMode}`,
    fix: null,
    ...(hwProbeGuidesPlayback && (hw.status === "no-hardware" || hw.status === "probe-failed")
      ? {
          consequence:
            "Hardware decoding is optional; playback falls back to mpv's software/default decode path.",
        }
      : null),
  });

  const vlcPluginIssue = issue("vlc-plugin-missing");
  const vlcIssue = issue("vlc-missing") ?? vlcPluginIssue;
  const vlcRequired = snapshot.vlcRequired;
  rows.push({
    id: "vlc",
    name: "VLC",
    scope: "always",
    state: vlcIssue ? "degraded" : "ok",
    role: "Plays the video",
    detail: vlcPluginIssue
      ? "a plugin is missing"
      : snapshot.vlc
        ? "found"
        : vlcRequired
          ? "not found"
          : "not required by selected player",
    fix: vlcIssue ? fixFor(vlcIssue.install, target) : null,
    ...(vlcRequired && !snapshot.vlc
      ? { consequence: "Nothing can play until this is installed." }
      : vlcPluginIssue
        ? { consequence: vlcPluginIssue.message }
        : null),
  });

  const ytDlpIssue = issue("yt-dlp-missing");
  rows.push({
    id: "yt-dlp",
    name: "yt-dlp",
    scope: "youtube",
    state: snapshot.ytDlp ? "ok" : "degraded",
    role: "YouTube and downloads",
    detail: snapshot.ytDlp ? "found on PATH" : "not found",
    fix: ytDlpIssue ? fixFor(ytDlpIssue.install, target) : null,
    ...(snapshot.ytDlp ? null : { consequence: "YouTube playback and downloads need it." }),
  });

  // Named ffmpeg, because that is the package. `ffprobe` is only the binary we
  // can probe for, and no platform ships it separately.
  const ffmpegIssue = issue("ffmpeg-missing");
  rows.push({
    id: "ffmpeg",
    name: "ffmpeg",
    scope: "downloads",
    state: snapshot.ffprobe ? "ok" : "degraded",
    role: "Best quality and downloads",
    detail: snapshot.ffprobe ? "found on PATH" : "not found",
    fix: ffmpegIssue ? fixFor(ffmpegIssue.install, target) : null,
    ...(snapshot.ffprobe
      ? null
      : {
          consequence: "Without it yt-dlp cannot merge streams, so quality quietly caps lower.",
        }),
  });

  const curlIssue =
    issue("curl-invocation-failed") ?? issue("curl-impersonate-missing") ?? issue("curl-missing");
  const curlBroken = Boolean(issue("curl-invocation-failed"));
  rows.push({
    id: "curl-impersonate",
    name: "curl-impersonate",
    scope: "anime",
    state: snapshot.curl.impersonates && !curlBroken ? "ok" : "degraded",
    role: "Anime search",
    detail: curlBroken
      ? `${snapshot.curl.profile ?? "curl"} found, but it won't run`
      : snapshot.curl.impersonates
        ? `matching ${snapshot.curl.profile}`
        : snapshot.curl.present
          ? "only plain curl"
          : "no curl at all",
    fix: curlIssue ? fixFor(curlIssue.install, target) : null,
    ...(snapshot.curl.impersonates && !curlBroken
      ? null
      : {
          consequence:
            "Some anime sites turn plain curl away, so anime search can come back empty.",
        }),
  });

  rows.push({
    id: "posters",
    name: "posters",
    scope: "always",
    state: snapshot.image.renderer !== "none" ? "ok" : "degraded",
    role: "Pictures",
    detail:
      snapshot.image.renderer !== "none"
        ? `${snapshot.image.renderer} in ${snapshot.image.terminal}`
        : snapshot.image.terminal && snapshot.image.terminal !== "unknown"
          ? `${snapshot.image.terminal} has no image support`
          : "this terminal has no image support",
    // Nothing to install: every renderer consumes one natively prepared image
    // and half-block is the universal floor.
    fix: null,
  });

  if (options.dataDir) {
    rows.push({
      id: "storage",
      name: "data & cache",
      scope: "always",
      state: "ok",
      role: "history and downloads",
      detail: options.dataDir,
      fix: null,
    });
  }

  return rows;
}

/**
 * Rows worth raising at startup, given what this session is actually doing.
 *
 * A blanket warning list is what makes people stop reading warnings. An anime
 * user should not be told about ffmpeg when downloads are off, and a
 * shows-and-movies user should not be told about curl-impersonate at all.
 */
export function selectStartupIssueRows(
  rows: readonly ScopedDependencyRow[],
  context: {
    readonly mode: "series" | "anime" | "youtube";
    readonly downloadsEnabled: boolean;
  },
): readonly ScopedDependencyRow[] {
  return rows.filter((row) => {
    if (row.state === "ok") return false;
    // Posters degrading is a property of the terminal, not something the user
    // did wrong and not something they can fix with a command.
    if (row.fix === null) return false;
    switch (row.scope) {
      case "always":
        return true;
      case "anime":
        return context.mode === "anime";
      case "youtube":
        return context.mode === "youtube" || context.downloadsEnabled;
      case "downloads":
        return context.downloadsEnabled || context.mode === "youtube";
    }
  });
}
