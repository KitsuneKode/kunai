import { existsSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join, posix, win32 } from "node:path";
import { pathToFileURL } from "node:url";

import { whichLive } from "../../os/which";
import { toMpvLanguageToken } from "../mpv-stream-http-headers";

/**
 * How Kunai drives desktop VLC. Measured against VLC 3.0.24 (see
 * `.docs/player-dossiers/vlc.md`): the Lua HTTP interface on 127.0.0.1 reports
 * state, position and decode counters, and accepts pause/seek/stop. Everything
 * here is pure or filesystem-only so it is testable without VLC.
 */

export type VlcDiscoveryDeps = {
  readonly which?: (command: string) => string | null;
  readonly exists?: (path: string) => boolean;
  readonly platform?: NodeJS.Platform;
  readonly env?: Readonly<Record<string, string | undefined>>;
  readonly homeDir?: string;
};

/** The VLC executable to run, or null when none is installed where we look. */
export function discoverVlcBinary(deps: VlcDiscoveryDeps = {}): string | null {
  const which = deps.which ?? whichLive;
  const exists = deps.exists ?? existsSync;
  const platform = deps.platform ?? process.platform;
  const env = deps.env ?? process.env;
  const onPath = which("vlc");
  if (onPath) return onPath;
  if (platform === "darwin") {
    const home = deps.homeDir ?? homedir();
    // The app bundle is not on PATH for a drag-to-Applications install.
    const candidates = [
      "/Applications/VLC.app/Contents/MacOS/VLC",
      posix.join(home, "Applications/VLC.app/Contents/MacOS/VLC"),
    ];
    return candidates.find((path) => exists(path)) ?? null;
  }
  if (platform === "win32") {
    const roots = [env.ProgramFiles, env["ProgramFiles(x86)"]].filter((root): root is string =>
      Boolean(root),
    );
    const candidates = roots.map((root) => win32.join(root, "VideoLAN", "VLC", "vlc.exe"));
    return candidates.find((path) => exists(path)) ?? null;
  }
  // Flatpak VLC is not used: its sandbox has a private /tmp, so the session
  // config Kunai writes would be invisible to it.
  return null;
}

const LINUX_PLUGINS = "/usr/lib/vlc/plugins";

/**
 * What an installed VLC cannot show because its plugins are separate packages,
 * as on Arch. Null when both are there, or when VLC keeps its plugins elsewhere,
 * where they come with VLC itself.
 */
export function missingVlcPlugin(
  exists: (path: string) => boolean = existsSync,
): "video" | "text" | null {
  if (!exists(LINUX_PLUGINS)) return null;
  if (!exists(posix.join(LINUX_PLUGINS, "codec/libavcodec_plugin.so"))) return "video";
  if (!exists(posix.join(LINUX_PLUGINS, "text_renderer/libfreetype_plugin.so"))) return "text";
  return null;
}

/** Where the user's own VLC preferences live, so a session can keep them. */
export function userVlcConfigPath(
  input: {
    readonly platform?: NodeJS.Platform;
    readonly env?: Readonly<Record<string, string | undefined>>;
    readonly homeDir?: string;
  } = {},
): string {
  const platform = input.platform ?? process.platform;
  const env = input.env ?? process.env;
  const home = input.homeDir ?? homedir();
  if (platform === "darwin") {
    return posix.join(home, "Library/Preferences/org.videolan.vlc/vlcrc");
  }
  if (platform === "win32") {
    return win32.join(env.APPDATA ?? win32.join(home, "AppData", "Roaming"), "vlc", "vlcrc");
  }
  return posix.join(env.XDG_CONFIG_HOME || posix.join(home, ".config"), "vlc", "vlcrc");
}

/**
 * Write the config file a VLC session starts with: a copy of the user's own
 * vlcrc, so their skins, hotkeys and audio settings survive, plus the HTTP
 * interface password in a trailing `[lua]` section. VLC applies the last value
 * of a key, so this wins over any password the user set. The password never
 * appears in argv; the file is owner-only inside a private temp directory.
 */
export async function writeVlcSessionConfig(input: {
  readonly dir: string;
  readonly password: string;
  readonly userConfigPath: string;
}): Promise<string> {
  let base = "";
  try {
    base = await readFile(input.userConfigPath, "utf8");
  } catch {
    // No user config yet (VLC never run, or never saved settings).
  }
  const path = join(input.dir, "vlcrc");
  const suffix = base.length === 0 || base.endsWith("\n") ? "" : "\n";
  await writeFile(path, `${base}${suffix}\n[lua]\nhttp-password=${input.password}\n`, {
    mode: 0o600,
  });
  return path;
}

/** One file VLC plays: its URL and the options that belong to it alone. */
export type VlcItem = {
  readonly url: string;
  readonly title: string;
  readonly startAtSeconds?: number;
  /** One subtitle, attached to this input only (a global one leaks into the next). */
  readonly subtitle?: string;
  /** Sound that lives at its own address, as YouTube's does. */
  readonly audioUrl?: string;
  /** The saved audio and subtitle choices, in the words mpv's options take. */
  readonly audioPreference?: string;
  readonly subtitlePreference?: string;
  /** Play sound only without decoding video. */
  readonly audioOnly?: boolean;
};

export type VlcLaunchInput = VlcItem & {
  readonly port: number;
  readonly configPath: string;
  /** Kunai's page for VLC's web interface (`vlc-page.ts`). */
  readonly pagesDir: string;
  /** Test and headless hooks (`--intf=dummy`, `--vout=dummy`); empty in normal use. */
  readonly extraArgs?: readonly string[];
};

/**
 * The per-input options for one item. Measured: they apply to that input only,
 * on the command line and through `in_play` alike, and none carries into the
 * next item.
 */
export function vlcItemOptions(item: VlcItem): string[] {
  const options = [`:meta-title=${item.title}`];
  if (item.startAtSeconds !== undefined && item.startAtSeconds > 0) {
    options.push(`:start-time=${Math.floor(item.startAtSeconds)}`);
  }
  // Measured: `:input-slave` loads an HTTP subtitle; `:sub-file` does not. It
  // is one option with a `#` between addresses; a second one replaces the first.
  const webSubtitle = item.subtitle && /^https?:\/\//i.test(item.subtitle);
  const slaves = [item.audioUrl, webSubtitle ? item.subtitle : undefined].filter(Boolean);
  if (slaves.length > 0) options.push(`:input-slave=${slaves.join("#")}`);
  if (item.subtitle && !webSubtitle) options.push(`:sub-file=${item.subtitle}`);
  const audio = toMpvLanguageToken(item.audioPreference, { forSubtitle: false });
  // VLC has no word for "the original": its own first track is that.
  if (audio && audio !== "orig") options.push(`:audio-language=${audio}`);
  const subtitles = toMpvLanguageToken(item.subtitlePreference, { forSubtitle: true });
  if (subtitles === "no") options.push(":no-spu");
  else if (subtitles && subtitles !== "orig") options.push(`:sub-language=${subtitles}`);
  if (item.audioOnly) options.push(":no-video");
  return options;
}

/** A URL as VLC's `in_play` wants it: local paths become `file://` URIs. */
function vlcInputUri(url: string): string {
  return /^[a-z][a-z0-9+.-]*:\/\//i.test(url) ? url : pathToFileURL(url).href;
}

/** The query that plays `item` in a running VLC (`/requests/status.json?…`). */
export function buildVlcInPlayQuery(item: VlcItem): string {
  const options = vlcItemOptions(item)
    .map((option) => `&option=${encodeURIComponent(option)}`)
    .join("");
  return `command=in_play&input=${encodeURIComponent(vlcInputUri(item.url))}${options}`;
}

function usesDummyVout(args: readonly string[]): boolean {
  return args.some(
    (arg, index) =>
      arg === "--vout=dummy" ||
      arg === "--vout=vdummy" ||
      ((arg === "--vout" || arg === "-V") &&
        (args[index + 1] === "dummy" || args[index + 1] === "vdummy")),
  );
}

/**
 * argv for one VLC session. VLC keeps its own interface (the user's GUI); Kunai
 * only adds a loopback control interface and pins the behaviours that would
 * otherwise break observation.
 */
export function buildVlcArgs(
  input: VlcLaunchInput,
  platform: NodeJS.Platform = process.platform,
): string[] {
  const extra = input.extraArgs ?? [];
  // `--vout=dummy` accepts hardware surfaces (`VDV0`) with no display pipeline,
  // which intermittently deadlocks NVIDIA VDPAU inside libavcodec on Linux
  // (`vlc 3.0.24` / `libavcodec.so.63`). Keep dummy output on software decode
  // unless the caller explicitly asked for a hardware decoder.
  const disableHwForDummyVout =
    usesDummyVout(extra) &&
    !extra.some((arg) => arg === "--avcodec-hw" || arg.startsWith("--avcodec-hw="));
  return [
    "--extraintf=http",
    "--http-host=127.0.0.1",
    `--http-port=${input.port}`,
    `--config=${input.configPath}`,
    `--http-src=${input.pagesDir}`,
    // VLC's own next and previous start this file again; Kunai answers the keys.
    "--key-next=",
    "--key-prev=",
    // Loop/repeat/random from the user's config would keep the file from ending.
    "--no-loop",
    "--no-repeat",
    "--no-random",
    // The window outlives the file, so a file that stopped and a window the user
    // closed are different things. Kunai closes it when nothing follows.
    "--play-and-stop",
    "--no-video-title-show",
    // VLC refuses to start on an option it does not know, and VLC for macOS has
    // no single-instance setting and no Qt interface. Elsewhere, a user's
    // single-instance setting would hand the URL to another VLC and exit at
    // once; Kunai needs its own process to observe and to stop.
    ...(platform === "darwin"
      ? []
      : ["--no-one-instance", "--no-playlist-enqueue", "--no-qt-privacy-ask"]),
    ...(disableHwForDummyVout ? ["--avcodec-hw=none"] : []),
    ...extra,
    input.url,
    ...vlcItemOptions(input),
  ];
}
