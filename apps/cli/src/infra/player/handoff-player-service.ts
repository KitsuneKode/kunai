import type { HandoffBlocker } from "@/domain/playback/handoff-plan";
import { createHandoffPlan } from "@/domain/playback/handoff-plan";
import { DETACHED_HANDOFF_CAPABILITIES } from "@/domain/playback/player-capabilities";
import type { DetachedPlayerTarget } from "@/domain/playback/player-choice";
import type { PlaybackResult, StreamInfo } from "@/domain/types";
import {
  defaultAndroidIntentRuntime,
  launchAndroidIntent,
  resolveAndroidIntentCommand,
  type AndroidIntentFailure,
  type AndroidIntentRuntime,
} from "@/infra/player/android-intent-launcher";
import type { LocalPlaybackSource } from "@/services/offline/local-playback-source";
import { materializeDeferredMediaDocument } from "@/services/playback/deferred-media-materializer";
import { isStremioPlayback } from "@/services/playback/stream-health-check";

import type { PlayerOptions, PlayerService } from "./PlayerService";
import {
  getSharedStreamGateway,
  stopSharedStreamGateway,
  type StreamGatewayDocument,
} from "./stream-gateway";

export type HandoffPlaybackErrorReason =
  | "unsupported-stream"
  | "local-source-unsupported"
  | "addon-source-unsupported"
  | "player-shutting-down"
  | AndroidIntentFailure;

const BLOCKER_COPY = {
  "custom-headers-required": "the stream requires HTTP headers",
  "cookies-required": "the stream requires cookies",
  "yt-dlp-required": "the stream requires yt-dlp",
  "deferred-source": "the provider has not produced a final media URL",
  "unsupported-scheme": "the media URL is not absolute HTTP or HTTPS",
  "external-subtitle-unsupported":
    "the Android chooser cannot pass its external subtitles; pick VLC or mpv in Settings → Playback → Player (or run with --player vlc)",
  "local-source-unsupported": "local files are not supported by Android handoff",
} satisfies Readonly<Record<HandoffBlocker, string>>;

const FAILURE_COPY = {
  "local-source-unsupported": "Android handoff does not support local files yet.",
  "addon-source-unsupported": "Stremio addon streams play only in desktop mpv for now.",
  "player-shutting-down": "The player is shutting down.",
  "intent-launcher-missing":
    "No Android intent launcher was found. Run `pkg install termux-am` and try again.",
  "player-not-installed": "The requested Android player is not installed.",
  "launch-rejected": "Android rejected the external player launch.",
} satisfies Readonly<Record<Exclude<HandoffPlaybackErrorReason, "unsupported-stream">, string>>;

export class HandoffPlaybackError extends Error {
  override readonly name = "HandoffPlaybackError";

  constructor(
    readonly reason: HandoffPlaybackErrorReason,
    readonly blockers: readonly HandoffBlocker[] = [],
    detail?: string,
  ) {
    const message =
      reason === "unsupported-stream"
        ? `This stream cannot be handed off: ${blockers
            .map((blocker) => BLOCKER_COPY[blocker])
            .join("; ")}.`
        : `${FAILURE_COPY[reason]}${detail ? ` ${detail}` : ""}`;
    super(message);
  }
}

export class HandoffPlayerService implements PlayerService {
  readonly capabilities = DETACHED_HANDOFF_CAPABILITIES;
  private shuttingDown = false;
  private readonly shutdown = new AbortController();
  private readonly target: DetachedPlayerTarget;
  private readonly runtime: AndroidIntentRuntime;

  constructor(input: {
    readonly target: DetachedPlayerTarget;
    readonly runtime?: AndroidIntentRuntime;
  }) {
    this.target = input.target;
    this.runtime = input.runtime ?? defaultAndroidIntentRuntime;
  }

  async play(stream: StreamInfo, options: PlayerOptions): Promise<PlaybackResult> {
    if (this.shuttingDown) throw new HandoffPlaybackError("player-shutting-down");
    const signal = options.abortSignal
      ? AbortSignal.any([options.abortSignal, this.shutdown.signal])
      : this.shutdown.signal;
    if (signal.aborted) throw new DOMException("playback aborted", "AbortError");
    if (isStremioPlayback(stream)) throw new HandoffPlaybackError("addon-source-unsupported");

    // A deferred locator becomes an in-memory MPD the gateway can serve; when
    // it is expired or unknown the plan reports deferred-source as before.
    let document: StreamGatewayDocument | undefined;
    let deferredCleanup: (() => Promise<void>) | undefined;
    if (stream.deferredLocator?.trim()) {
      try {
        const materialized = await materializeDeferredMediaDocument(stream);
        document = {
          text: materialized.text,
          contentType: materialized.contentType,
          remoteUrls: materialized.remoteUrls,
        };
        deferredCleanup = materialized.cleanup;
      } catch {
        // Fall through: the plan still reports the deferred blocker.
      }
    }

    const subtitles = collectHandoffSubtitles(stream);
    const needsGateway =
      Boolean(document) ||
      Object.values(stream.headers).some((value) => value.trim().length > 0) ||
      subtitles.length > 0;

    const plan = createHandoffPlan({
      stream,
      player: this.target,
      capabilities: this.capabilities,
      localSource: Boolean(options.localPlaybackSource),
      gateway: needsGateway
        ? {
            serveHeaders: true,
            serveExternalSubtitles: this.target !== "chooser",
            serveDocument: Boolean(document),
          }
        : undefined,
    });
    if (!plan.ok) {
      await deferredCleanup?.();
      throw new HandoffPlaybackError("unsupported-stream", plan.blockers);
    }

    try {
      signal.throwIfAborted();
      let url = plan.url;
      let subtitleExtras: readonly string[] = [];
      if (needsGateway) {
        const gateway = getSharedStreamGateway();
        const session = gateway.registerSession({
          url: document ? undefined : stream.url,
          headers: stream.headers,
          subtitles,
          document,
        });
        url = session.mediaUrl;
        subtitleExtras = session.subtitleUrls;
      }

      const launched = await launchAndroidIntent({
        target: plan.player,
        url,
        subtitles: subtitleExtras,
        runtime: this.runtime,
        signal,
      });
      if (!launched.ok) {
        throw new HandoffPlaybackError(launched.reason, [], launched.detail);
      }

      return Object.freeze({
        watchedSeconds: 0,
        duration: 0,
        endReason: "unknown",
        resultSource: "handoff",
        handoff: Object.freeze({
          accepted: true,
          player: plan.player,
          launcher: launched.launcher,
        }),
      });
    } catch (error) {
      if (needsGateway) stopSharedStreamGateway();
      await deferredCleanup?.();
      throw error;
    }
  }

  async releasePersistentSession(): Promise<void> {}

  killActiveMpvProcessesSync(): void {}

  beginShutdown(): void {
    this.shuttingDown = true;
    this.shutdown.abort(new DOMException("playback aborted", "AbortError"));
    stopSharedStreamGateway();
  }

  async isAvailable(): Promise<boolean> {
    return resolveAndroidIntentCommand({
      target: this.target,
      url: "https://example.invalid/kunai-player-check",
      runtime: this.runtime,
    }).ok;
  }

  async playLocal(_options: { readonly source: LocalPlaybackSource }): Promise<PlaybackResult> {
    throw new HandoffPlaybackError("local-source-unsupported");
  }
}

function collectHandoffSubtitles(stream: StreamInfo): readonly string[] {
  const seen = new Set<string>();
  const urls: string[] = [];
  const primary = stream.subtitle?.trim();
  if (primary) {
    seen.add(primary);
    urls.push(primary);
  }
  for (const track of stream.subtitleList ?? []) {
    if (track.sourceKind === "embedded") continue;
    const url = track.url.trim();
    if (url && !seen.has(url)) {
      seen.add(url);
      urls.push(url);
    }
  }
  return urls;
}
