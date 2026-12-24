import { mkdir } from "node:fs/promises";
import { join } from "node:path";

import { requiredManagedPlayer, type PlayerMode } from "@/domain/playback/player-choice";
import type { ImageCapability } from "@/image";
import { detectImageCapability } from "@/image";
import {
  buildRemediationLines,
  CURL_IMPERSONATE_INSTALL,
  CURL_INSTALL,
  FFMPEG_INSTALL,
  MPV_INSTALL,
  VLC_INSTALL,
  YT_DLP_INSTALL,
  type PlatformInstall,
} from "@/infra/os/install-commands";
import { discoverMpvInvocation } from "@/infra/player/mpv-discovery";
import {
  emptyMpvHardwareAccelProbe,
  probeMpvHardwareAcceleration,
  readCachedMpvHardwareAcceleration,
  type MpvHardwareAccelProbe,
  type MpvHwaccelProbeDeps,
} from "@/infra/player/mpv-hwaccel-probe";
import { discoverVlcBinary, missingVlcPlugin } from "@/infra/player/vlc/vlc-launch";
import { redactDiagnosticValue, resolveRedactionHomeDir } from "@/services/diagnostics/redaction";
import type { MpvHwdecMode } from "@kunai/config";
import { resolveAnidbCurl } from "@kunai/providers";
import { getKunaiPaths } from "@kunai/storage";
import { isJsonString } from "@kunai/types";

import { whichLive } from "./infra/os/which";

// ── Dependency check ───────────────────────────────────────────────────────

export type CapabilitySeverity = "fatal" | "degraded";

export interface CapabilityIssue {
  readonly id:
    | "mpv-missing"
    | "vlc-missing"
    | "vlc-plugin-missing"
    | "yt-dlp-missing"
    | "ffmpeg-missing"
    | "curl-missing"
    | "curl-impersonate-missing"
    | "curl-invocation-failed"
    | "poster-rendering-unavailable";
  readonly severity: CapabilitySeverity;
  readonly message: string;
  /** Every platform's command, labelled. Generated from `install`. */
  readonly remediation: readonly string[];
  /** Structured source for `remediation`, so one surface can show one line. */
  readonly install: PlatformInstall;
}

/**
 * What kind of curl the Cloudflare-backed anime providers can actually drive.
 *
 * A boolean was not enough and the gap was user-visible: plain curl is present
 * on nearly every machine, so `curl: true` reported "anime search ready" while
 * Cloudflare challenged every request and search came back empty with no
 * diagnostic anywhere. Presence and capability are different facts; both are
 * carried.
 */
export interface CurlCapability {
  /**
   * A curl resolved on PATH — plain or impersonating. Executability is a
   * separate fact reported as `curl-invocation-failed`; a resolved path that
   * cannot spawn still sets this true so diagnostics can say what was found.
   */
  readonly present: boolean;
  /** True only when a curl-impersonate build was selected. */
  readonly impersonates: boolean;
  /** Selected browser profile (`chrome150`), or `null` for plain curl / none. */
  readonly profile: string | null;
}

export interface CapabilitySnapshot {
  readonly mpv: boolean;
  /** Whether the selected player mode requires a managed mpv binary. */
  readonly mpvRequired: boolean;
  readonly vlc: boolean;
  /** Whether the selected player mode requires a managed VLC binary. */
  readonly vlcRequired: boolean;
  /** Optional post-download probe (`ffprobe` on PATH); not required for the queue. */
  readonly ffprobe: boolean;
  readonly ytDlp: boolean;
  /**
   * The curl the anime-lane providers can use. HiAnime is the default anime
   * provider and both it and Miruro sit behind Cloudflare, so this is a real
   * dependency of the default route, not a nicety — and plain curl frequently
   * is not enough.
   */
  readonly curl: CurlCapability;
  readonly image: ImageCapability;
  /** mpv `--hwdec=help` plus the compressed auto-safe sample result; cache-only on ordinary startup. */
  readonly mpvHardwareAccel: MpvHardwareAccelProbe;
  /** Effective configured decode policy; probe evidence is actionable only for probe-guided `auto`. */
  readonly mpvHwdecMode?: MpvHwdecMode;
  readonly issues: readonly CapabilityIssue[];
}

type CapabilityNoticeState = {
  readonly version: string;
  readonly fingerprint: string;
};

// Resolved per call, never at module load: a module-level `getKunaiPaths()`
// bakes whatever env happened to be set at import time, which is how this
// file used to write to the developer's real config dir under test isolation.
function capabilityNoticePaths() {
  const dir = getKunaiPaths().configDir;
  return { dir, file: join(dir, "capability-notice.json") };
}

function capabilityFingerprint(snapshot: CapabilitySnapshot): string {
  const issueBits = [...snapshot.issues]
    .map((issue) => `${issue.id}:${issue.severity}`)
    .sort()
    .join(",");
  const curlBits = `${snapshot.curl.present ? "1" : "0"}:${snapshot.curl.profile ?? "plain"}`;
  return `mpv:${snapshot.mpv ? "1" : "0"}:${snapshot.mpvRequired ? "required" : "optional"}|vlc:${snapshot.vlc ? "1" : "0"}:${snapshot.vlcRequired ? "required" : "optional"}|ffprobe:${snapshot.ffprobe ? "1" : "0"}|ytDlp:${snapshot.ytDlp ? "1" : "0"}|curl:${curlBits}|image:${snapshot.image.renderer}|terminal:${snapshot.image.terminal}|issues:${issueBits}`;
}

async function loadCapabilityNoticeState(): Promise<CapabilityNoticeState | null> {
  try {
    const file = Bun.file(capabilityNoticePaths().file);
    if (!(await file.exists())) return null;
    // SAFETY: the file is JSON we wrote; unknown fields are tolerated and the
    // two fields we read are validated by the checks below.
    const parsed = (await file.json()) as Partial<CapabilityNoticeState>;
    if (!isJsonString(parsed.version) || !isJsonString(parsed.fingerprint)) {
      return null;
    }
    return { version: parsed.version, fingerprint: parsed.fingerprint };
  } catch {
    return null;
  }
}

async function saveCapabilityNoticeState(state: CapabilityNoticeState): Promise<void> {
  const { dir, file } = capabilityNoticePaths();
  try {
    await mkdir(dir, { recursive: true });
    await Bun.write(file, JSON.stringify(state, null, 2));
  } catch (error) {
    // The notice is only a "don't nag twice" marker — worst case it reappears
    // on the next launch. A read-only config dir must not kill the shell with
    // an unhandled rejection, and the one line it earns gets the same
    // home-dir redaction the rest of the log surface uses.
    const homeDir = resolveRedactionHomeDir();
    const where = String(redactDiagnosticValue(dir, { homeDir }));
    // The fs error message embeds the raw absolute path — redact it through
    // the same pass before it reaches the terminal.
    const detail = String(
      redactDiagnosticValue(error instanceof Error ? error.message : String(error), { homeDir }),
    );
    console.error(
      `kunai: could not record capability state — ${where} is not writable. ` +
        `Continuing; the dependency notice will reappear until this succeeds. (${detail})`,
    );
  }
}

/**
 * Read-only dependency/capability probe. Never persists notice state.
 * Prefer this for doctor and other inspection-only callers.
 */
export async function probeCapabilities(
  options: {
    /** Runtime-selected player implementation; defaults to the historical managed-mpv floor. */
    playerMode?: PlayerMode;
    requireYtDlp?: boolean;
    /** PATH lookup seam; defaults to the real one. Injected by tests. */
    which?: (command: string) => string | null;
    /** PATH listing seam for curl-impersonate discovery. Injected by tests. */
    listPathEntries?: () => readonly string[];
    /** Curl invocation seam for capability probes. Injected by tests. */
    canExecuteCurlInvocation?: (invocation: {
      readonly path: string;
      readonly prefixArgs: readonly string[];
    }) => boolean;
    /** Filesystem existence seam — flatpak mpv and the Windows curl-impersonate backend check. Injected by tests. */
    exists?: (path: string) => boolean;
    /** Wrapper-content seam for the Windows curl-impersonate forwarder check. Injected by tests. */
    readTextFile?: (path: string) => string | null;
    /** Platform seam for Windows-only curl-impersonate and player discovery paths. Injected by tests. */
    platform?: NodeJS.Platform;
    /** Environment seam for platform-specific player discovery. Injected by tests. */
    env?: Readonly<Record<string, string | undefined>>;
    /** Home-directory seam for macOS app-bundle player discovery. Injected by tests. */
    homeDir?: string;
    /**
     * Run a fresh bounded mpv hardware-decode probe. Default false: ordinary
     * startup/setup reads only the disk cache and never spawns mpv for this.
     */
    probeMpvHwaccel?: boolean;
    /** Hardware probe seam. Injected by tests; receives the same discovery seams. */
    probeMpvHardwareAcceleration?: (deps: MpvHwaccelProbeDeps) => Promise<MpvHardwareAccelProbe>;
    /** Effective configured decode policy, so probe status can be interpreted as relevant or informational. */
    mpvHwdecMode?: MpvHwdecMode;
  } = {},
): Promise<CapabilitySnapshot> {
  const requireYtDlp = options.requireYtDlp ?? false;
  const playerMode = options.playerMode ?? { kind: "managed-mpv" as const };
  const requiredPlayer = requiredManagedPlayer(playerMode);
  const mpvRequired = requiredPlayer === "mpv";
  const vlcRequired = requiredPlayer === "vlc";
  const platform = options.platform ?? process.platform;
  const which = options.which ?? ((command: string) => whichLive(command));
  const issues: CapabilityIssue[] = [];
  // Flatpak io.mpv.Mpv counts as present — a which-only probe reports
  // "not installed" on Steam Deck / Flatpak-only hosts that can play fine.
  const mpv = Boolean(
    discoverMpvInvocation({
      which,
      ...(options.exists && { exists: options.exists }),
    }),
  );
  const vlc = Boolean(
    discoverVlcBinary({
      which,
      ...(options.exists && { exists: options.exists }),
      platform,
      ...(options.env && { env: options.env }),
      ...(options.homeDir && { homeDir: options.homeDir }),
    }),
  );
  const ffprobe = Boolean(which("ffprobe"));
  const ytDlp = Boolean(which("yt-dlp"));
  // Ask the provider which binary it would actually drive rather than probing
  // for the literal "curl": it discovers curl-impersonate builds from PATH and
  // prefers them, so a literal probe both under-reports a capable host and
  // over-reports one carrying only plain curl.
  const canExecuteCurlInvocation =
    options.canExecuteCurlInvocation ??
    ((invocation: { readonly path: string; readonly prefixArgs: readonly string[] }) => {
      try {
        const proc = Bun.spawnSync({
          cmd: [invocation.path, ...invocation.prefixArgs, "--version"],
          stdout: "ignore",
          stderr: "ignore",
          // A hung or AV-held binary must not stall the probe — --version is a
          // sub-second run on any healthy install.
          timeout: 5_000,
        });
        return proc.exitCode === 0;
      } catch {
        return false;
      }
    });
  const resolvedCurl = resolveAnidbCurl({
    which,
    platform,
    ...(options.listPathEntries && { listPathEntries: options.listPathEntries }),
    ...(options.exists && { fileExists: options.exists }),
    ...(options.readTextFile && { readTextFile: options.readTextFile }),
  });
  const curlInvocationRuns = resolvedCurl === null ? false : canExecuteCurlInvocation(resolvedCurl);
  const curl: CurlCapability = {
    present: resolvedCurl !== null,
    impersonates: resolvedCurl?.impersonates ?? false,
    profile: resolvedCurl?.profile ?? null,
  };
  const image = detectImageCapability();
  const hwaccelDeps: MpvHwaccelProbeDeps = {
    which,
    ...(options.exists && { exists: options.exists }),
    platform,
  };
  const mpvHardwareAccel =
    playerMode.kind !== "managed-mpv"
      ? emptyMpvHardwareAccelProbe("not-probed")
      : !mpv
        ? emptyMpvHardwareAccelProbe("mpv-not-found")
        : options.probeMpvHardwareAcceleration
          ? await options.probeMpvHardwareAcceleration(hwaccelDeps)
          : options.probeMpvHwaccel === true
            ? await probeMpvHardwareAcceleration({ ...hwaccelDeps, refreshCache: true })
            : await readCachedMpvHardwareAcceleration(hwaccelDeps);

  if (mpvRequired && !mpv) {
    issues.push({
      id: "mpv-missing",
      // Missing mpv blocks playback only — setup and non-playback shell still mount.
      severity: "degraded",
      message: "mpv not found. You can look around, but nothing will play.",
      install: MPV_INSTALL,
      remediation: buildRemediationLines(MPV_INSTALL),
    });
  }

  if (vlcRequired && !vlc) {
    issues.push({
      id: "vlc-missing",
      // Missing VLC blocks playback only — setup and non-playback shell still mount.
      severity: "degraded",
      message: "VLC not found. You can look around, but nothing will play.",
      install: VLC_INSTALL,
      remediation: buildRemediationLines(VLC_INSTALL),
    });
  }

  const vlcPlugin =
    vlcRequired && vlc && platform === "linux" ? missingVlcPlugin(options.exists) : null;
  if (vlcPlugin) {
    issues.push({
      id: "vlc-plugin-missing",
      severity: "degraded",
      message:
        vlcPlugin === "video"
          ? "VLC has no ffmpeg plugin. Most videos will have no picture."
          : "VLC has no text plugin. Subtitles and Kunai's messages will not show.",
      install: VLC_INSTALL,
      remediation: buildRemediationLines(VLC_INSTALL),
    });
  }

  if (!ytDlp) {
    issues.push({
      id: "yt-dlp-missing",
      severity: requireYtDlp ? "fatal" : "degraded",
      message: requireYtDlp
        ? "yt-dlp not found. YouTube needs it."
        : "yt-dlp not found. YouTube needs it.",
      install: YT_DLP_INSTALL,
      remediation: buildRemediationLines(YT_DLP_INSTALL),
    });
  }

  // Named for the package a user can actually install. `ffprobe` is the binary
  // we probe, but it ships inside ffmpeg and no platform packages it alone.
  //
  // The consequence is also bigger than the old "validates downloaded files"
  // copy admitted: every yt-dlp format selector Kunai uses is a merge
  // (`bv*+ba/b`, `bestvideo[height<=N]+bestaudio`, `--merge-output-format mp4`),
  // and merging needs ffmpeg. Without it yt-dlp silently falls back to a single
  // progressive stream, so quality quietly caps rather than anything failing.
  if (!ffprobe) {
    issues.push({
      id: "ffmpeg-missing",
      severity: "degraded",
      message: "ffmpeg not found. YouTube and downloads stay at a lower quality without it.",
      install: FFMPEG_INSTALL,
      remediation: buildRemediationLines(FFMPEG_INSTALL),
    });
  }

  if (resolvedCurl && !curlInvocationRuns) {
    const install = resolvedCurl.impersonates ? CURL_IMPERSONATE_INSTALL : CURL_INSTALL;
    const remediation = buildRemediationLines(install);
    issues.push({
      id: "curl-invocation-failed",
      severity: "degraded",
      message:
        `curl is installed but does not run (${resolvedCurl.path}). ` +
        "Some anime sources need it, so anime search may come back empty.",
      install,
      remediation:
        resolvedCurl.impersonates && platform === "win32"
          ? ["Re-run `kunai --setup` to repair Kunai-managed curl-impersonate.", ...remediation]
          : remediation,
    });
  } else if (!curl.present) {
    issues.push({
      id: "curl-missing",
      // Anime is one mode, so this degrades that route rather than blocking the
      // shell — but it is the *default* anime route, so silence here means the
      // user sees an empty HiAnime or Miruro search with no explanation.
      severity: "degraded",
      message: "curl not found. Some anime sources need it, so anime search may come back empty.",
      install: CURL_INSTALL,
      remediation: [
        ...buildRemediationLines(CURL_INSTALL),
        "",
        "Better: curl-impersonate, which those sites accept:",
        ...buildRemediationLines(CURL_IMPERSONATE_INSTALL),
      ],
    });
  } else if (!curl.impersonates) {
    issues.push({
      id: "curl-impersonate-missing",
      // Plain curl is present, so this is not "missing a dependency" — it is a
      // capability gap that only shows up as empty anime search results. It was
      // previously invisible: `curl: true` reported ready and the user had no
      // way to learn why the anime providers returned nothing.
      severity: "degraded",
      message:
        "Only plain curl found. Some anime sources turn it away. They accept curl-impersonate.",
      install: CURL_IMPERSONATE_INSTALL,
      remediation: buildRemediationLines(CURL_IMPERSONATE_INSTALL),
    });
  }

  // Posters need no external binary at all now: every renderer consumes one
  // natively prepared image, and half-block is the universal floor. chafa and
  // ImageMagick were retired rather than reported.

  return {
    mpv,
    mpvRequired,
    vlc,
    vlcRequired,
    ffprobe,
    ytDlp,
    curl,
    image,
    mpvHardwareAccel,
    mpvHwdecMode: options.mpvHwdecMode ?? "mpv-default",
    issues,
  };
}

export async function checkDeps(
  appVersion = "0.1.0",
  options: NonNullable<Parameters<typeof probeCapabilities>[0]> & { silent?: boolean } = {},
): Promise<CapabilitySnapshot> {
  const silent = options.silent ?? false;
  const snapshot = await probeCapabilities(options);

  const fingerprint = capabilityFingerprint(snapshot);
  const previous = await loadCapabilityNoticeState();
  const shouldShowRemediation =
    !previous || previous.version !== appVersion || previous.fingerprint !== fingerprint;

  if (shouldShowRemediation && !silent) {
    for (const issue of snapshot.issues) {
      console.log(`${issue.message}\nFix:\n  ${issue.remediation.join("\n  ")}`);
    }
    await saveCapabilityNoticeState({
      version: appVersion,
      fingerprint,
    });
  } else if (shouldShowRemediation && silent) {
    // Suppress console output — TUI onboarding shows system status visually instead.
    await saveCapabilityNoticeState({ version: appVersion, fingerprint });
  }

  return snapshot;
}

export const __testing = {
  capabilityFingerprint,
};
