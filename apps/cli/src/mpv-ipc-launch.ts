import { rm, writeFile } from "node:fs/promises";
import { join } from "node:path";

import type { SubtitleTrack } from "@/domain/types";
import { createPrivateTempDir } from "@/infra/fs/temp-dir";
import type { MpvIpcSession } from "@/infra/player/mpv-ipc";
import type { createMpvIpcEndpoint } from "@/infra/player/mpv-ipc-endpoint";
import type { MpvNetworkBackend } from "@/infra/player/mpv-network-backend";
import { isAllowedMpvUrl, type MpvUrlKind } from "@/infra/player/mpv-playback-url";
import {
  buildPersistentLoadfileCommand,
  guardedYtdlRawOptions,
  normalizeStreamHttpHeaders,
} from "@/infra/player/mpv-stream-http-headers";
import { describeSubtitleTrackForMpv } from "@/infra/player/mpv-subtitle-tracks";
import { isYoutubeWatchUrl } from "@kunai/providers/youtube";

export function collectSensitiveMpvOptions(opts: {
  readonly url: string;
  readonly headers?: Record<string, string>;
  readonly requiresYtdl?: boolean;
  readonly ytdlRawOptions?: string;
  readonly audioUrl?: string;
}): string[] {
  const lines: string[] = [];
  const { origin, extraFields } = normalizeStreamHttpHeaders(opts.headers);
  const headerFields = [...(origin ? [`Origin: ${origin}`] : []), ...extraFields];
  if (headerFields.length > 0) {
    lines.push(`http-header-fields=${headerFields.join(",")}`);
  }
  if (opts.audioUrl && isAllowedMpvUrl(opts.audioUrl, "remote")) {
    lines.push(`audio-files-append=${opts.audioUrl}`);
  }
  if (isYoutubeWatchUrl(opts.url) || opts.requiresYtdl) {
    lines.push(`ytdl-raw-options=${guardedYtdlRawOptions(opts.ytdlRawOptions)}`);
  }
  return lines;
}

/** mpv's length-quoting — `%<byteLen>%<value>` — keeps `#`, commas, and spaces intact in conf files. */
function quoteMpvConfValue(value: string): string {
  return `%${new TextEncoder().encode(value).length}%${value}`;
}

/**
 * Write credential-bearing options into an owner-only conf file next to the IPC
 * socket (or a private temp dir on Windows).
 */
export async function writeMpvSensitiveConf(
  opts: {
    readonly url: string;
    readonly headers?: Record<string, string>;
    readonly requiresYtdl?: boolean;
    readonly ytdlRawOptions?: string;
    readonly audioUrl?: string;
  },
  ipcEndpoint: ReturnType<typeof createMpvIpcEndpoint>,
): Promise<{ readonly path: string; readonly cleanup: () => Promise<void> } | null> {
  const lines = collectSensitiveMpvOptions(opts);
  if (lines.length === 0) return null;
  const body = `${lines
    .map((line) => {
      const eq = line.indexOf("=");
      return `${line.slice(0, eq)}=${quoteMpvConfValue(line.slice(eq + 1))}`;
    })
    .join("\n")}\n`;

  if (ipcEndpoint.kind === "unix_socket") {
    const path = `${ipcEndpoint.path}.conf`;
    await writeFile(path, body, { mode: 0o600 });
    return {
      path,
      cleanup: async () => {
        await rm(path, { force: true }).catch(() => {});
      },
    };
  }
  const dir = await createPrivateTempDir("mpv-conf");
  const path = join(dir, "kunai-mpv.conf");
  await writeFile(path, body, { mode: 0o600 });
  return {
    path,
    cleanup: async () => {
      await rm(dir, { recursive: true, force: true }).catch(() => {});
    },
  };
}

export async function attachOneShotLaunchSubtitles(
  ipcSession: MpvIpcSession,
  opts: {
    readonly subtitle?: string | null;
    readonly subtitlePreference?: string;
    readonly subtitleTracks?: readonly SubtitleTrack[];
  },
  files: readonly string[],
  onAttached: (trackCount: number) => void,
): Promise<void> {
  const selectPrimary = opts.subtitlePreference?.trim().toLowerCase() !== "none";
  let attached = 0;
  for (const [index, file] of files.entries()) {
    const meta = describeSubtitleTrackForMpv(file, opts.subtitleTracks);
    const mode = index === 0 && selectPrimary ? "select" : "auto";
    const result = await ipcSession.send(["sub-add", file, mode, meta.title, meta.language]);
    if (result.ok) attached += 1;
  }
  if (!selectPrimary) {
    await ipcSession.send(["set_property", "sid", "no"], 1_000);
  }
  if (attached > 0) onAttached(attached);
}

export function loadOneShotStreamViaIpc(
  ipcSession: MpvIpcSession,
  opts: {
    readonly url: string;
    readonly headers: Record<string, string>;
    readonly startAt?: number;
    readonly requiresYtdl?: boolean;
    readonly ytdlFormat?: string;
    readonly ytdlRawOptions?: string;
    readonly isLive?: boolean;
    readonly audioOnly?: boolean;
    readonly audioUrl?: string;
    readonly urlKind?: MpvUrlKind;
    readonly audioPreference?: string;
    readonly subtitlePreference?: string;
  },
  chaptersFile: string | null,
  networkBackend?: MpvNetworkBackend,
) {
  return ipcSession.send(
    buildPersistentLoadfileCommand(opts.url, opts.isLive ? undefined : opts.startAt, opts.headers, {
      requiresYtdl: opts.requiresYtdl,
      ytdlFormat: opts.ytdlFormat,
      ytdlRawOptions: opts.ytdlRawOptions,
      isLive: opts.isLive,
      audioOnly: opts.audioOnly,
      audioUrl: opts.audioUrl,
      urlKind: opts.urlKind,
      audioPreference: opts.audioPreference,
      subtitlePreference: opts.subtitlePreference,
      chaptersFile,
      networkBackend,
    }),
    3_000,
  );
}
