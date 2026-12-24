import type { PlaybackGeneration } from "@/domain/playback/playback-generation";
import { VLC_CAPABILITIES } from "@/domain/playback/player-capabilities";
import { emitPlayerKeyRequest } from "@/domain/playback/player-key-requests";
import type { PlaybackResult, StreamInfo } from "@/domain/types";
import { formatTimestamp } from "@/services/continuation/history-progress";
import type { LocalPlaybackSource } from "@/services/offline/local-playback-source";
import { materializeDeferredMediaDocument } from "@/services/playback/deferred-media-materializer";
import {
  checkStremioPlaybackPreflight,
  isStremioPlayback,
} from "@/services/playback/stream-health-check";
import { isJsonString, type JsonValue } from "@kunai/types";

import { unrecoverableStallEvent } from "../mpv-in-process-reconnect";
import {
  createPlaybackProgressThrottleState,
  shouldEmitPlaybackProgress,
} from "../mpv-playback-kernel";
import {
  applyEndFileEvent,
  applyObservedPropertySample,
  createPlayerStatsState,
  finalizePlaybackResult,
  noteTrustedSeek,
  recordPlayerExit,
} from "../mpv-stats";
import { resolveNearEofPrefetchTriggerSeconds } from "../persistent-ready-work-policy";
import { createPlaybackOutputDriver } from "../playback-output-gate";
import { createPlaybackWatchdog } from "../playback-watchdog";
import { buildPlaybackStatsSnapshot } from "../PlaybackStatsSnapshot";
import type { ActivePlayerControl, PlayerControlService } from "../PlayerControlService";
import type {
  PlayerOptions,
  PlayerPlaybackEvent,
  PlayerPlaybackEventEnvelope,
  PlayerService,
} from "../PlayerService";
import { promptlessResumeStartAt } from "../promptless-resume-start";
import { getSharedStreamGateway, type GatewaySession } from "../stream-gateway";
import { resolvePlayerSubtitle, SubtitleFiles } from "../subtitle-files";
import { createVlcSkipTracker, vlcSeekTarget } from "./vlc-auto-skip";
import {
  buildVlcArgs,
  buildVlcInPlayQuery,
  writeVlcSessionConfig,
  type VlcItem,
} from "./vlc-launch";
import { vlcMenuItems } from "./vlc-menu";
import { buildVlcSayQuery, vlcKeyIn, writeVlcPages, type VlcMessagePlace } from "./vlc-page";
import { createVlcPrompts } from "./vlc-prompts";
import { createVlcRemote } from "./vlc-remote";
import {
  defaultVlcRuntime,
  isSafeVlcTarget,
  VlcLaunchError,
  type StreamAddress,
  type VlcProcess,
  type VlcRuntime,
} from "./vlc-runtime";
import {
  applyVlcStatus,
  isVlcSeek,
  parseVlcStatus,
  vlcTrackList,
  type VlcStatus,
} from "./vlc-status";

const POLL_INTERVAL_MS = 500;
/** VLC lists a subtitle file shortly after it is told to load it. */
const SUBTITLE_LOAD_POLL_MS = 200;
const SUBTITLE_LOAD_POLLS = 10;
/** VLC must answer its control interface within this, or Kunai cannot observe it. */
const CONTROL_READY_TIMEOUT_MS = 15_000;
/** Within this of the end, a file that stops on its own finished. */
const NATURAL_END_SLACK_SECONDS = 3;
/**
 * A file VLC was told to play but that stays "stopped" this long never opened.
 * Right after `in_play` the status can still describe the stopped previous
 * file, so one stopped poll is not yet a failure.
 */
const OPEN_GRACE_MS = 3_000;
/**
 * mpv asks "resume or start over" before it plays. VLC cannot hold a file back,
 * so it resumes, and the picture offers the start for a while.
 */
function resumedUnasked(options: PlayerOptions, startedAt: number | undefined): number | undefined {
  const asked = (options.startAt ?? 0) > 0 || options.resumeStartChoicePrompt === false;
  return !asked && startedAt !== undefined && startedAt > 0 ? startedAt : undefined;
}

/** A released VLC that ignores SIGTERM this long is killed. */
const RELEASE_KILL_AFTER_MS = 2_000;

/**
 * One VLC process. Its window outlives a file. In autoplay-chain mode the next
 * episode plays in it through `in_play`; otherwise Kunai closes it.
 */
type VlcSession = {
  readonly proc: VlcProcess;
  readonly process: number;
  cycle: number;
  readonly keepOpen: boolean;
  readonly statusUrl: string;
  readonly headers: Record<string, string>;
  connected: boolean;
  exited: boolean;
  exitCode: number | null;
  readonly dispose: () => Promise<void>;
};

/** VLC cannot run yt-dlp, so someone else must find the video and its sound. */
export type FindYoutubeMedia = (input: {
  readonly watchUrl: string;
  readonly format?: string;
  readonly mpvRawOptions?: string;
  readonly signal?: AbortSignal;
}) => Promise<{ readonly url: string; readonly audioUrl?: string } | null>;

/**
 * Desktop VLC as an observed player. Kunai adds a loopback HTTP control
 * interface and otherwise leaves VLC's own window, hotkeys and settings alone.
 * Streams that need provider headers or a generated manifest go through the
 * same loopback gateway Android handoff uses, so the request VLC makes is the
 * request the resolve gate probed.
 */
export class VlcPlayerService implements PlayerService {
  readonly capabilities = VLC_CAPABILITIES;
  private shuttingDown = false;
  private process = 0;
  private session: VlcSession | null = null;
  private fileInFlight = false;
  private mpv: PlayerService | null = null;

  constructor(
    private readonly deps: {
      readonly playerControl: Pick<
        PlayerControlService,
        | "setActive"
        | "getActive"
        | "nextCurrentPlayback"
        | "previousCurrentPlayback"
        | "pickSourceCurrentPlayback"
        | "pickQualityCurrentPlayback"
        | "cycleAudioCurrentPlayback"
        | "refreshCurrentPlayback"
      >;
      readonly runtime?: VlcRuntime;
      /** Asks yt-dlp where a YouTube video is; null when it cannot say. */
      readonly findYoutubeMedia: FindYoutubeMedia;
      /** Plays a YouTube video yt-dlp cannot place for VLC. Made when first needed. */
      readonly mpv?: () => PlayerService;
    },
  ) {}

  private get runtime(): VlcRuntime {
    return this.deps.runtime ?? defaultVlcRuntime;
  }

  async isAvailable(): Promise<boolean> {
    return this.runtime.discover() !== null;
  }

  /** Close the window kept open for the next episode (post-play, exit, a new title). */
  async releasePersistentSession(): Promise<void> {
    await this.mpv?.releasePersistentSession();
    await this.releaseWindow();
  }

  private async releaseWindow(): Promise<void> {
    const session = this.session;
    if (!session || this.fileInFlight) return;
    this.session = null;
    await this.endSession(session);
  }

  killActiveMpvProcessesSync(): void {
    this.session?.proc.kill("SIGKILL");
    this.mpv?.killActiveMpvProcessesSync();
  }

  beginShutdown(): void {
    this.shuttingDown = true;
    this.mpv?.beginShutdown();
  }

  async playLocal(options: {
    source: LocalPlaybackSource;
    startAt?: number;
    onPlayerReady?: () => void;
    onGenerationActivated?: (generation: PlaybackGeneration) => void;
    onPlaybackEvent?: (input: PlayerPlaybackEventEnvelope) => void;
  }): Promise<PlaybackResult> {
    const stream: StreamInfo = {
      url: options.source.filePath,
      headers: {},
      subtitle: options.source.subtitlePath,
      timestamp: this.runtime.now(),
    };
    return await this.play(stream, {
      url: stream.url,
      displayTitle: options.source.titleName,
      localPlaybackSource: options.source,
      startAt: options.startAt,
      onPlayerReady: options.onPlayerReady,
      onGenerationActivated: options.onGenerationActivated,
      onPlaybackEvent: options.onPlaybackEvent,
    });
  }

  async play(stream: StreamInfo, options: PlayerOptions): Promise<PlaybackResult> {
    if (this.shuttingDown) throw new VlcLaunchError("no-control", "The player is shutting down.");
    if (options.abortSignal?.aborted) throw new DOMException("playback aborted", "AbortError");
    if (this.fileInFlight) {
      throw new VlcLaunchError("no-control", "VLC is already playing a file for Kunai.");
    }
    if (stream.requiresYtdl) return await this.playYoutube(stream, options);
    return await this.playFile(stream, options);
  }

  /**
   * VLC cannot run yt-dlp, so Kunai asks it where the video is. A video yt-dlp
   * cannot place that way still plays in mpv, when it is installed.
   */
  private async playYoutube(stream: StreamInfo, options: PlayerOptions): Promise<PlaybackResult> {
    const media = await this.deps.findYoutubeMedia({
      watchUrl: stream.url,
      format: stream.ytdlFormat,
      mpvRawOptions: stream.ytdlRawOptions,
      signal: options.abortSignal,
    });
    if (options.abortSignal?.aborted) throw new DOMException("playback aborted", "AbortError");
    if (media) {
      const direct: StreamInfo = { ...stream, url: media.url, requiresYtdl: false };
      return await this.playFile(direct, options, media.audioUrl);
    }
    const mpv = (this.mpv ??= this.deps.mpv?.() ?? null);
    if (mpv && (await mpv.isAvailable())) {
      await this.releaseWindow();
      return await mpv.play(stream, options);
    }
    throw new VlcLaunchError(
      "unsupported-stream",
      "yt-dlp could not find this video for VLC. Update yt-dlp, or install mpv.",
    );
  }

  private async playFile(
    stream: StreamInfo,
    options: PlayerOptions,
    audioUrl?: string,
  ): Promise<PlaybackResult> {
    if (!isSafeVlcTarget(stream, options.localPlaybackSource)) {
      throw new VlcLaunchError(
        "unsupported-stream",
        "Refusing to open an unsafe stream URL in VLC.",
      );
    }

    const keepOpen = options.playbackMode === "autoplay-chain";
    const previous = this.session;
    const reuse = keepOpen && previous !== null && previous.keepOpen && !previous.exited;
    const binary = reuse ? null : this.runtime.discover();
    if (!reuse && !binary) {
      throw new VlcLaunchError("dependency", "VLC is not installed or was not found.");
    }

    // Publish the generation before the first await, as mpv does: reusing the
    // window keeps the process number and takes the next cycle.
    let generation: PlaybackGeneration;
    if (reuse && previous) {
      previous.cycle += 1;
      generation = { process: previous.process, cycle: previous.cycle };
    } else {
      this.process += 1;
      generation = { process: this.process, cycle: 1 };
    }
    options.onGenerationActivated?.(generation);
    const emit = (event: PlayerPlaybackEvent) => {
      options.onPlaybackEvent?.({ generation, event });
      // VLC has no in-place reload, so a post-start dead stream escalates at once.
      const escalation = unrecoverableStallEvent(event);
      if (escalation) options.onPlaybackEvent?.({ generation, event: escalation });
    };

    this.fileInFlight = true;
    const cleanups: Array<() => Promise<void> | void> = [];
    let session: VlcSession | null = reuse ? previous : null;
    try {
      if (!reuse && previous) {
        this.session = null;
        await this.endSession(previous);
      }
      const target = await this.prepareTarget(stream, options, cleanups);
      const item: VlcItem = {
        url: target.url,
        title: options.displayTitle,
        startAtSeconds: promptlessResumeStartAt({
          startAt: options.startAt,
          resumePromptAt: options.resumePromptAt,
          resumeStartChoicePrompt: options.resumeStartChoicePrompt,
          resumeOfferOverlayOnly: options.resumeOfferOverlayOnly,
        }),
        subtitle: target.subtitle,
        audioUrl,
        audioPreference: options.audioPreference,
        subtitlePreference: options.subtitlePreference,
      };
      if (session) {
        // Without this VLC keeps the old file in its list, and its own Previous
        // button plays that episode again behind Kunai's back.
        await this.runtime.getJson(`${session.statusUrl}?command=pl_empty`, session.headers);
        // A window that closed between the check and this command answers
        // nothing; the file then ends as "could not open" and recovery runs.
        await this.runtime.getJson(
          `${session.statusUrl}?${buildVlcInPlayQuery(item)}`,
          session.headers,
        );
      } else {
        emit({ type: "launching-player" });
        session = await this.launch(binary ?? "", item, keepOpen, generation.process);
        this.session = session;
      }
      const subtitleFiles = new SubtitleFiles(
        this.runtime.downloadSubtitle,
        isStremioPlayback(stream) ? undefined : stream,
      );
      cleanups.push(async () => await subtitleFiles.close());
      return await this.observe({
        session,
        generation,
        emit,
        options,
        subtitleFiles,
        address: target.address,
        resumedAt: resumedUnasked(options, item.startAtSeconds),
      });
    } finally {
      this.fileInFlight = false;
      for (const cleanup of cleanups.reverse()) {
        await Promise.resolve(cleanup()).catch(() => {});
      }
      if (session && (session.exited || !session.keepOpen)) {
        if (this.session === session) this.session = null;
        await this.endSession(session);
      }
    }
  }

  private async launch(
    binary: string,
    item: VlcItem,
    keepOpen: boolean,
    processNumber: number,
  ): Promise<VlcSession> {
    const dir = await this.runtime.makeSessionDir();
    let disposed = false;
    const dispose = async () => {
      if (disposed) return;
      disposed = true;
      await this.runtime.removeSessionDir(dir).catch(() => {});
    };
    try {
      const password = crypto.randomUUID();
      const configPath = await writeVlcSessionConfig({
        dir,
        password,
        userConfigPath: this.runtime.userConfigPath(),
      });
      const pagesDir = await writeVlcPages(dir);
      const port = await this.runtime.freePort();
      const proc = this.runtime.spawn([
        binary,
        ...buildVlcArgs({
          ...item,
          port,
          configPath,
          pagesDir,
          extraArgs: this.runtime.extraArgs,
        }),
      ]);
      const session: VlcSession = {
        proc,
        process: processNumber,
        cycle: 1,
        keepOpen,
        statusUrl: `http://127.0.0.1:${port}/requests/status.json`,
        headers: { authorization: `Basic ${btoa(`:${password}`)}` },
        connected: false,
        exited: false,
        exitCode: null,
        dispose,
      };
      // The user may close a window kept open between episodes; the next file
      // then launches a fresh VLC instead of talking to a dead one.
      void this.watchExit(session);
      return session;
    } catch (error) {
      await dispose();
      throw error;
    }
  }

  /** Mark the session gone when VLC exits; an idle one is cleaned up here. */
  private async watchExit(session: VlcSession): Promise<void> {
    session.exitCode = await session.proc.exited.catch(() => 0);
    session.exited = true;
    if (this.session === session && !this.fileInFlight) {
      this.session = null;
      await session.dispose();
    }
  }

  private async endSession(session: VlcSession): Promise<void> {
    if (!session.exited) {
      session.proc.kill("SIGTERM");
      const runtime = this.runtime;
      const fallback = runtime.setTimeout(() => {
        if (!session.exited) session.proc.kill("SIGKILL");
      }, RELEASE_KILL_AFTER_MS);
      await session.proc.exited.catch(() => 0);
      runtime.clearTimeout(fallback);
    }
    await session.dispose();
  }

  /** The URL and subtitle VLC opens: direct, or through the loopback gateway. */
  private async prepareTarget(
    stream: StreamInfo,
    options: PlayerOptions,
    cleanups: Array<() => Promise<void> | void>,
  ): Promise<{
    readonly url: string;
    readonly subtitle?: string;
    /** Where the stream really is, to ask it again when VLC stops partway. None for a file. */
    readonly address?: StreamAddress;
  }> {
    const subtitle = stream.subtitle?.trim() || undefined;
    if (options.localPlaybackSource) {
      return subtitle ? { url: stream.url, subtitle } : { url: stream.url };
    }
    // Addon streams get mpv's strict direct-media check before VLC sees them.
    if (isStremioPlayback(stream)) {
      const preflight = await checkStremioPlaybackPreflight(stream, options.abortSignal);
      if (preflight.status !== "reachable") {
        throw new VlcLaunchError("unsupported-stream", "Addon stream failed playback preflight.");
      }
    }
    let document: Parameters<GatewaySessionFactory>[0]["document"];
    if (stream.deferredLocator?.trim()) {
      const materialized = await materializeDeferredMediaDocument(stream);
      cleanups.push(async () => await materialized.cleanup());
      document = {
        text: materialized.text,
        contentType: materialized.contentType,
        remoteUrls: materialized.remoteUrls,
      };
    }
    const needsHeaders = Object.values(stream.headers).some((value) => value.trim().length > 0);
    // A generated document is ours; the media it names is what can go away.
    const addressUrl = document ? document.remoteUrls[0] : stream.url;
    const address = addressUrl ? { url: addressUrl, headers: stream.headers } : undefined;
    if (!document && !needsHeaders) return { url: stream.url, subtitle, address };
    // Exactly the candidate's headers, injected by the gateway: VLC itself can
    // send only Referer and User-Agent, and the probed request had them all.
    const gateway: GatewaySession = getSharedStreamGateway().registerSession({
      ...(document ? { document } : { url: stream.url }),
      headers: stream.headers,
      subtitles: subtitle ? [subtitle] : [],
    });
    cleanups.push(() => gateway.stop());
    return { url: gateway.mediaUrl, subtitle: gateway.subtitleUrls[0], address };
  }

  /** Watch one file until it ends, VLC exits, or Kunai stops it. */
  private async observe(input: {
    readonly session: VlcSession;
    readonly generation: PlaybackGeneration;
    readonly emit: (event: PlayerPlaybackEvent) => void;
    readonly options: PlayerOptions;
    readonly subtitleFiles: SubtitleFiles;
    readonly address: StreamAddress | undefined;
    /** Where playback resumed without asking, to offer the start instead. */
    readonly resumedAt: number | undefined;
  }): Promise<PlaybackResult> {
    const { session, emit, options, subtitleFiles } = input;
    const runtime = this.runtime;
    const stats = createPlayerStatsState();
    const watchdog = createPlaybackWatchdog(emit);
    const throttle = createPlaybackProgressThrottleState();
    const skips = createVlcSkipTracker({
      timing: options.timing,
      autoSkipEnabled: options.autoSkipEnabled,
      skipRecap: options.skipRecap,
      skipIntro: options.skipIntro,
      skipCredits: options.skipCredits,
      // As mpv's player: credits skip whenever auto-skip is on.
      autoNextEnabled: true,
    });
    let ended = false;
    let stopRequested: string | null = null;
    let ready = false;
    // The last status that still described this file; VLC's "stopped" status
    // after the end has no length or position left.
    let lastOpen: VlcStatus | null = null;
    const opened = (): VlcStatus | null => lastOpen;
    let stoppedSince: number | null = null;
    let lastDisplayed = 0;
    let lastReadBytes = 0;
    let lastPaused: boolean | null = null;
    let nearEofFired = false;
    let toldResumed = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const startedAt = runtime.now();
    const fileEnded = Promise.withResolvers<void>();
    const endFile = () => {
      ended = true;
      fileEnded.resolve();
    };

    /** Every answer may carry a key press, and VLC reports each one only once. */
    const ask = async (query?: string): Promise<JsonValue | null> => {
      const url = query ? `${session.statusUrl}?${query}` : session.statusUrl;
      const answer = await runtime.getJson(url, session.headers);
      const key = ended ? null : vlcKeyIn(answer);
      if (key) prompts.press(key, runtime.now());
      return answer;
    };
    const readStatus = async (): Promise<VlcStatus | null> => parseVlcStatus(await ask());
    const command = async (query: string): Promise<void> => {
      await ask(query);
    };
    const say = async (text: string, ms: number, at: VlcMessagePlace): Promise<void> => {
      if (!ended) await command(buildVlcSayQuery(text, ms, at));
    };
    const skipHere = async (): Promise<boolean> => {
      const segment = skips.manual();
      if (!segment) return false;
      await seekTo(segment.endSeconds);
      emit({ type: "segment-skipped", kind: segment.kind, automatic: false });
      prompts.skipped(segment.kind);
      return true;
    };
    const prompts = createVlcPrompts({
      say: (text, ms, at) => void say(text, ms, at),
      skip: () => void skipHere(),
      startOver: () => void seekTo(0),
      episode: (direction) => {
        const { playerControl } = this.deps;
        void (direction === "next"
          ? playerControl.nextCurrentPlayback("vlc-window")
          : playerControl.previousCurrentPlayback("vlc-window"));
      },
      menu: () => vlcMenuItems(options, skips.autoSkipEnabled()),
      choose: (action) => {
        const { playerControl } = this.deps;
        switch (action) {
          case "copy-link":
            void copyLink();
            return;
          case "source":
            prompts.notice("Pick a source in the Kunai window");
            void playerControl.pickSourceCurrentPlayback("vlc-window");
            return;
          case "quality":
            prompts.notice("Pick the quality in the Kunai window");
            void playerControl.pickQualityCurrentPlayback("vlc-window");
            return;
          case "episode":
            prompts.notice("Pick an episode in the Kunai window");
            emitPlayerKeyRequest("player-episode");
            return;
          case "auto-skip":
            emitPlayerKeyRequest("player-autoskip");
            return;
          case "sub-or-dub":
            prompts.notice("Switching between sub and dub");
            void playerControl.cycleAudioCurrentPlayback("vlc-window");
            return;
          case "reload":
            prompts.notice("Reloading the stream");
            void playerControl.refreshCurrentPlayback("vlc-window");
        }
      },
    });
    const copyLink = async (): Promise<void> => {
      const shared = options.shareLinkContext;
      if (!shared) return;
      const position = Math.max(0, Math.round(lastOpen?.positionSeconds ?? 0));
      const result = await runtime.copyShareLink({
        mode: shared.mode,
        title: shared.title,
        episode: shared.episode,
        providerId: shared.providerId,
        ...(position > 0 && { startSeconds: position }),
      });
      shared.onCopied?.(result);
      prompts.notice(result?.copied ? "Link copied" : "The link is in the Kunai window");
    };
    // A skip that ends the file can stop VLC before the next poll, so where it
    // was sent is where it counts as being.
    const seekTo = async (seconds: number) => {
      await command(`command=seek&val=${vlcSeekTarget(seconds)}`);
      if (!lastOpen) return;
      const positionSeconds = Math.min(seconds, lastOpen.durationSeconds);
      noteTrustedSeek(stats, positionSeconds);
      lastOpen = { ...lastOpen, positionSeconds };
    };

    const subtitleTracks = new Map<string, number>();
    const loadSubtitle = async (url: string): Promise<number | null> => {
      const kind = url === options.localPlaybackSource?.subtitlePath ? "local" : "remote";
      const path = await resolvePlayerSubtitle(url, kind, subtitleFiles, options.abortSignal);
      if (!path || ended) return null;
      const listed = (await readStatus()) ?? lastOpen;
      // Not knowing what was there, a track the file came with would pass for the new one.
      if (!listed) return null;
      const before = new Set(listed.subtitleTrackIds);
      await command(`command=addsubtitle&val=${encodeURIComponent(path)}`);
      for (let tries = 0; tries < SUBTITLE_LOAD_POLLS; tries += 1) {
        if (ended) return null;
        const added = (await readStatus())?.subtitleTrackIds.find((id) => !before.has(id));
        if (added !== undefined) return added;
        await new Promise<void>((resolve) => {
          runtime.setTimeout(resolve, SUBTITLE_LOAD_POLL_MS);
        });
      }
      return null;
    };
    /** VLC loads a file without showing it; showing it is a second command. */
    const showSubtitle = async (url: string | null | undefined): Promise<boolean> => {
      const track = url ? (subtitleTracks.get(url) ?? (await loadSubtitle(url))) : -1;
      if (track === null || ended) return false;
      if (url) subtitleTracks.set(url, track);
      await command(`command=subtitle_track&val=${track}`);
      return true;
    };

    const output = createPlaybackOutputDriver({
      gate: runtime.createPlaybackOutputGate?.(),
      stats,
      readVideoOutput: async () => {
        const status = await readStatus();
        if (!status) return null;
        const tracks = vlcTrackList(status);
        return {
          videoOutParams: undefined,
          voConfigured: status.displayedPictures > 0,
          trackList: tracks ? [...tracks] : undefined,
        };
      },
      isCurrent: () => !ended && !session.exited,
      emit,
    });

    const baseControl: ActivePlayerControl = {
      id: `vlc-${input.generation.process}.${input.generation.cycle}`,
      stop: async (reason) => {
        stopRequested = reason ?? "stop";
        await command("command=pl_stop");
        session.proc.kill("SIGTERM");
      },
      getStatsSnapshot: () => buildPlaybackStatsSnapshot(stats),
      skipCurrentSegment: skipHere,
      showOsdMessage: async (text, durationMs) => prompts.notice(text, durationMs),
      move: createVlcRemote({ status: readStatus, command, seekTo }),
      updateTiming: (timing) => skips.setTiming(timing),
      updateAutoSkipEnabled: (enabled) => {
        if (enabled === skips.autoSkipEnabled()) return;
        skips.setAutoSkipEnabled(enabled);
        prompts.notice(enabled ? "Skips intros by itself" : "Skips nothing by itself");
      },
      getTimingSnapshot: () => skips.timing(),
      selectSubtitle: async (selection) => await showSubtitle(selection.subtitleUrl),
      attachSubtitles: async ({ primarySubtitle }) => {
        if (!primarySubtitle || !(await showSubtitle(primarySubtitle))) return 0;
        emit({ type: "late-subtitles-attached", trackCount: 1 });
        return 1;
      },
    };
    // Next/previous/recover stop the file and keep the window for what follows.
    const control: ActivePlayerControl = session.keepOpen
      ? {
          ...baseControl,
          stopCurrentFile: async (reason) => {
            stopRequested = reason ?? "stop";
            await command("command=pl_stop");
            endFile();
          },
        }
      : baseControl;
    this.deps.playerControl.setActive(control);
    const onAbort = () => void control.stop("abort");
    options.abortSignal?.addEventListener("abort", onAbort, { once: true });

    const onStatus = async (status: VlcStatus, observedAt: number): Promise<void> => {
      if (!session.connected) {
        session.connected = true;
        emit({ type: "ipc-connected" });
      }
      if (!ready) {
        ready = true;
        emit({ type: "player-ready" });
        options.onPlayerReady?.();
      }
      if (status.state === "stopped") {
        stoppedSince ??= observedAt;
        // Opened and now stopped means the file ended; never opened gets
        // `in_play` and a slow start their grace.
        if (opened() !== null || observedAt - stoppedSince >= OPEN_GRACE_MS) endFile();
        return;
      }
      stoppedSince = null;
      if (input.address && status.readBytes > lastReadBytes) {
        // Bytes are arriving, so a slow start is not a dead stream.
        if (!output.started) emit({ type: "network-sample", rawInputRate: status.readBytes });
        lastReadBytes = status.readBytes;
      }
      if (vlcTrackList(status) !== undefined) lastOpen = status;
      const seeked = isVlcSeek(stats.latestIpcSample, status, observedAt);
      if (seeked) {
        applyObservedPropertySample(stats, { name: "seeking", value: true, observedAt });
        if (stats.latestIpcSample) watchdog.observe(stats.latestIpcSample);
      }
      applyVlcStatus(stats, status, lastDisplayed, observedAt);
      if (seeked) {
        applyObservedPropertySample(stats, { name: "seeking", value: false, observedAt });
      }
      lastDisplayed = status.displayedPictures;
      const sample = stats.latestIpcSample;
      if (sample) {
        watchdog.observe(sample);
        output.observe(sample);
        if (output.started) {
          if (input.resumedAt !== undefined && !toldResumed) {
            toldResumed = true;
            prompts.offerStartOver(formatTimestamp(Math.floor(input.resumedAt)), observedAt);
          }
          if (shouldEmitPlaybackProgress(throttle, sample, observedAt)) {
            emit({
              type: "playback-progress",
              positionSeconds: sample.positionSeconds,
              durationSeconds: sample.durationSeconds,
            });
          }
          options.onProgress?.(sample.positionSeconds);
          const skip = skips.observe(sample.positionSeconds);
          if (skip.kind === "now") {
            await seekTo(skip.part.endSeconds);
            emit({ type: "segment-skipped", kind: skip.part.kind, automatic: true });
            prompts.skipped(skip.part.kind);
          } else if (skip.kind === "soon") {
            prompts.countDown(skip.part, skip.seconds);
          } else {
            prompts.offerSkip(skips.waiting());
          }
          const trigger = resolveNearEofPrefetchTriggerSeconds(
            sample.durationSeconds,
            skips.timing(),
          );
          if (!nearEofFired && trigger !== null && sample.positionSeconds >= trigger) {
            nearEofFired = true;
            options.onNearEof?.();
          }
        }
      }
      const paused = status.state === "paused";
      if (lastPaused !== null && paused !== lastPaused) {
        emit({ type: paused ? "playback-paused" : "playback-resumed" });
      }
      lastPaused = paused;
    };

    const poll = async (): Promise<void> => {
      timer = null;
      if (ended || session.exited) return;
      const status = await readStatus();
      if (ended || session.exited) return;
      const observedAt = runtime.now();
      if (status) {
        await onStatus(status, observedAt);
      } else if (!session.connected && observedAt - startedAt > CONTROL_READY_TIMEOUT_MS) {
        // VLC is running but its control interface never answered (another
        // process took the port, or the Lua HTTP module is missing).
        emit({
          type: "ipc-command-failed",
          command: "vlc-http",
          error: "VLC's control interface did not answer",
        });
        stopRequested = "no-control";
        session.proc.kill("SIGTERM");
        return;
      }
      if (!ended) timer = runtime.setTimeout(() => void poll(), POLL_INTERVAL_MS);
    };
    timer = runtime.setTimeout(() => void poll(), POLL_INTERVAL_MS);

    const outcome = await Promise.race([
      session.proc.exited.then(
        (code) => ({ exited: true, code }),
        () => ({ exited: true, code: 0 }),
      ),
      fileEnded.promise.then(() => ({ exited: false, code: 0 })),
    ]);
    if (outcome.exited) {
      session.exited = true;
      session.exitCode = outcome.code;
    }
    ended = true;
    if (timer !== null) runtime.clearTimeout(timer);
    watchdog.stop();
    options.abortSignal?.removeEventListener("abort", onAbort);
    if (this.deps.playerControl.getActive() === control) this.deps.playerControl.setActive(null);
    if (session.exited || !session.keepOpen) emit({ type: "player-closed" });

    const final = opened();
    const endedNaturally =
      stopRequested === null &&
      final !== null &&
      final.durationSeconds > 0 &&
      final.positionSeconds >= final.durationSeconds - NATURAL_END_SLACK_SECONDS;
    if (endedNaturally) {
      applyEndFileEvent(stats, "eof", runtime.now());
    } else if (stopRequested === null && final === null) {
      // VLC never opened the input: it could not play it.
      applyEndFileEvent(stats, "error", runtime.now(), {
        fileError: session.connected
          ? "VLC could not open the stream"
          : "VLC exited before it could be controlled",
      });
    } else if (
      stopRequested === null &&
      !session.exited &&
      input.address &&
      !(await runtime.streamAnswers(input.address))
    ) {
      // VLC stops the same way for its Stop button and for a server that went
      // away. Only the server can tell which it was.
      applyEndFileEvent(stats, "error", runtime.now(), {
        fileError: "The stream stopped answering",
      });
    } else {
      // The user closed or stopped VLC, or Kunai stopped the file.
      applyEndFileEvent(stats, "stop", runtime.now());
    }
    if (session.exited) {
      const signal = isJsonString(session.proc.signalCode) ? session.proc.signalCode : null;
      recordPlayerExit(stats, { code: session.exitCode ?? 0, signal });
    }
    return finalizePlaybackResult(stats, { socketPathCleanedUp: true });
  }
}

type GatewaySessionFactory = ReturnType<typeof getSharedStreamGateway>["registerSession"];
