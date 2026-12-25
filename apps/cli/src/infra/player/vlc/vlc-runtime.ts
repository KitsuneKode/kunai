import { rm } from "node:fs/promises";

import type { StreamInfo } from "@/domain/types";
import { createPrivateTempDir } from "@/infra/fs/temp-dir";
import { scrubbedChildEnv } from "@/infra/os/child-env";
import { copyShareLinkForContext, type ShareLinkContext } from "@/infra/share/copy-share-link";
import type { LocalPlaybackSource } from "@/services/offline/local-playback-source";
import { streamStillAnswers } from "@/services/playback/stream-health-check";
import type { JsonValue } from "@kunai/types";

import { isAllowedMpvUrl } from "../mpv-playback-url";
import type { createPlaybackOutputGate } from "../playback-output-gate";
import type { SubtitleFiles } from "../subtitle-files";
import { discoverVlcBinary, userVlcConfigPath } from "./vlc-launch";

/** Raised before VLC owns playback, with the remediation the user needs. */
export class VlcLaunchError extends Error {
  override readonly name = "VlcLaunchError";
  constructor(
    readonly kind: "dependency" | "unsupported-stream" | "no-control",
    message: string,
  ) {
    super(message);
  }
}

export type VlcProcess = {
  readonly exited: Promise<number>;
  readonly signalCode?: NodeJS.Signals | number | null;
  kill(signal?: NodeJS.Signals | number): void;
};

/** Every outside effect, injectable so the whole lifecycle is testable without VLC. */
export type VlcRuntime = {
  readonly discover: () => string | null;
  readonly spawn: (argv: readonly string[]) => VlcProcess;
  /** GET a JSON document from VLC's control interface; null on any failure. */
  readonly getJson: (url: string, headers: Record<string, string>) => Promise<JsonValue | null>;
  readonly freePort: () => Promise<number>;
  readonly makeSessionDir: () => Promise<string>;
  readonly removeSessionDir: (dir: string) => Promise<void>;
  readonly userConfigPath: () => string;
  readonly setTimeout: (callback: () => void, ms: number) => ReturnType<typeof setTimeout>;
  readonly clearTimeout: (handle: ReturnType<typeof setTimeout>) => void;
  readonly now: () => number;
  /** False only when the address clearly no longer serves the stream. */
  readonly streamAnswers: (stream: StreamAddress) => Promise<boolean>;
  /** Null when the title cannot be put in a link. */
  readonly copyShareLink: (
    moment: ShareLinkContext,
  ) => Promise<{ readonly url: string; readonly copied: boolean } | null>;
  readonly downloadSubtitle?: ConstructorParameters<typeof SubtitleFiles>[0];
  /** Extra argv for headless runs (`--intf=dummy`, `--vout=dummy`); empty normally. */
  readonly extraArgs?: readonly string[];
  /** One output gate per playback; native tests inject a short decode grace. */
  readonly createPlaybackOutputGate?: typeof createPlaybackOutputGate;
};

export type StreamAddress = { readonly url: string; readonly headers: Record<string, string> };

async function freeLoopbackPort(): Promise<number> {
  const listener = Bun.listen({ hostname: "127.0.0.1", port: 0, socket: { data() {} } });
  const { port } = listener;
  listener.stop(true);
  return port;
}

/**
 * The same target rule as mpv: provider URLs are HTTP(S) only, and a file only
 * when it is exactly the verified library file this playback names. A deferred
 * stream (AllManga Ak) carries its locator in `url`; VLC never sees it, since
 * the gateway serves the materialized document, whose own URLs it validates.
 */
export function isSafeVlcTarget(
  stream: Pick<StreamInfo, "url" | "subtitle" | "deferredLocator">,
  local: LocalPlaybackSource | undefined,
): boolean {
  const deferred = !local && Boolean(stream.deferredLocator?.trim());
  if (
    !deferred &&
    !isAllowedMpvUrl(stream.url, local?.filePath === stream.url ? "local" : "remote")
  ) {
    return false;
  }
  const subtitle = stream.subtitle?.trim();
  return (
    !subtitle || isAllowedMpvUrl(subtitle, local?.subtitlePath === subtitle ? "local" : "remote")
  );
}

export const defaultVlcRuntime: VlcRuntime = {
  discover: () => discoverVlcBinary(),
  // Shell secrets never reach VLC or its Lua extensions, as with mpv.
  spawn: (argv) =>
    Bun.spawn([...argv], {
      stdin: "ignore",
      stdout: "ignore",
      stderr: "ignore",
      env: scrubbedChildEnv(),
    }),
  getJson: async (url, headers) => {
    try {
      const response = await fetch(url, { headers, signal: AbortSignal.timeout(1_500) });
      if (!response.ok) return null;
      const body: JsonValue = JSON.parse(await response.text());
      return body;
    } catch {
      return null;
    }
  },
  freePort: freeLoopbackPort,
  makeSessionDir: async () => await createPrivateTempDir("vlc"),
  removeSessionDir: async (dir) => await rm(dir, { recursive: true, force: true }),
  userConfigPath: () => userVlcConfigPath(),
  setTimeout: (callback, ms) => setTimeout(callback, ms),
  clearTimeout: (handle) => clearTimeout(handle),
  now: () => Date.now(),
  streamAnswers: streamStillAnswers,
  copyShareLink: async (moment) => await copyShareLinkForContext(moment),
};
