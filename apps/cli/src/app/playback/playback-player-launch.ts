// =============================================================================
// Playback player launch
//
// Hands one prepared stream to the player for one iteration: starts the late
// subtitle lookup, opens the history ledger, and wires the session hooks
// (feedback, startup marks, presence, status, track changes, share copy).
// Resolves with the player's result when the file ends.
// =============================================================================

import { confirmPlaybackStart } from "@/app/playback/confirmed-playback-start";
import { startLateSubtitleResolver } from "@/app/playback/late-subtitle-resolver";
import { playerAudioPreference } from "@/app/playback/original-audio";
import type { EpisodeAttempt } from "@/app/playback/playback-episode-attempt";
import { episodeIdentityForHistory } from "@/app/playback/playback-history-identity";
import type { PlaybackLedgerSlot } from "@/app/playback/playback-ledger-slot";
import type { NextEpisodePrefetch } from "@/app/playback/playback-next-episode-prefetch";
import {
  updatePlaybackFeedback,
  applyPlaybackStatusSignal,
  transitionPlaybackSession,
} from "@/app/playback/playback-phase-feedback";
import type {
  PlaybackIterationStep,
  PlaybackLoopState,
} from "@/app/playback/playback-phase-session";
import { updatePresenceInBackground } from "@/app/playback/playback-presence-writer";
import {
  playbackAudioPreference,
  playbackQualityPreference,
  playbackSubtitlePreference,
} from "@/app/playback/playback-profile-context";
import { didPlaybackFailToStart } from "@/app/playback/playback-session-controller";
import { startAtResumePoint, startFromBeginning } from "@/app/playback/playback-start-intent";
import type { ReadyEpisodeStream } from "@/app/playback/playback-stream-ready";
import { runPlaybackSession } from "@/app/playback/run-playback-session";
import { describePlaybackSubtitleStatus } from "@/app/playback/subtitle-status";
import type { PhaseContext } from "@/app/session/Phase";
import { classifyPersistedKind } from "@/domain/media/content-kind";
import { enrichExternalIdsWithVideoMeta } from "@/domain/media/video-meta";
import { rejectPlaceholderClip } from "@/domain/playback/placeholder-clip";
import {
  type TitleInfo,
  type EpisodeInfo,
  type PlaybackTimingMetadata,
  type StreamInfo,
  type PlaybackResult,
  isDetachedHandoffResult,
} from "@/domain/types";
import { PlaybackAbortedError } from "@/infra/player/playback-aborted";
import { PlaybackHistoryLedger } from "@/services/continuation/playback-history-ledger";
import type { DiagnosticCorrelation } from "@/services/diagnostics/correlation";
import { buildPlaybackDiagnosticEvent } from "@/services/diagnostics/diagnostic-event-helpers";
import type { LocalPlaybackSource } from "@/services/offline/local-playback-source";
import type { PlaybackStartupStage } from "@/services/playback/playback-startup-timeline";

export type PlayerLaunchInput = {
  readonly startupWindow?: import("./startup-window").StartupWindow;
  readonly stream: StreamInfo;
  readonly title: TitleInfo;
  readonly episode: EpisodeInfo;
  readonly context: PhaseContext;
  /** The phase's ledger slot; filled when the player reports progress events. */
  readonly ledger: PlaybackLedgerSlot;
  readonly startAt?: number;
  readonly resumePromptAt?: number;
  readonly resumeOfferOverlayOnly?: boolean;
  readonly playbackMode?: "manual" | "autoplay-chain";
  readonly timing?: PlaybackTimingMetadata | null;
  readonly onNearEof?: () => void;
  readonly suppressResumePrompt?: boolean;
  readonly correlation?: DiagnosticCorrelation;
  readonly onStartupMark?: (stage: PlaybackStartupStage) => void;
  readonly successfulProviderId?: string;
  /** Aborted when the phase loop moves past this iteration. */
  readonly playbackIterationSignal?: AbortSignal;
  readonly onConfirmedPlaybackStart?: () => void;
  readonly localPlaybackSource?: LocalPlaybackSource;
};

export async function launchPlayback(input: PlayerLaunchInput): Promise<PlaybackResult> {
  const {
    title,
    episode,
    context,
    ledger: ledgerSlot,
    startAt = 0,
    resumePromptAt = 0,
    resumeOfferOverlayOnly = false,
    playbackMode = "manual",
    timing = null,
    onNearEof,
    suppressResumePrompt = false,
    correlation,
    onStartupMark,
    successfulProviderId,
    playbackIterationSignal,
    onConfirmedPlaybackStart,
    localPlaybackSource,
  } = input;
  let { stream } = input;
  const {
    player,
    stateManager,
    config,
    historyRepository,
    playbackEventRepository,
    playerControl,
    diagnosticsService,
  } = context.container;

  if (stream.playbackSubtitle) {
    stream = { ...stream, playbackSubtitle: undefined };
    stateManager.dispatch({ type: "SET_STREAM", stream });
  }
  const subtitleStatus = describePlaybackSubtitleStatus(
    stream,
    playbackSubtitlePreference({
      overrides: stateManager.getState().playbackTrackPreferences,
      mode: stateManager.getState().mode,
      title,
      config,
    }),
  );

  if (player.capabilities.externalSubtitles && !localPlaybackSource)
    startLateSubtitleResolver({
      stream,
      title,
      episode,
      context,
      playbackIterationSignal,
    });

  const playbackProviderId = successfulProviderId ?? stateManager.getState().provider;
  // One cycle has one start instant. Recomputing it per update made every
  // queued presence write claim playback had just begun.
  const presenceStartedAtMs = Date.now();
  const presenceBase = () => ({
    mode: stateManager.getState().mode,
    title,
    episode,
    providerId: playbackProviderId,
    stream,
    startedAtMs: presenceStartedAtMs,
  });

  const ledgerProviderId = playbackProviderId;
  const persistedKind = classifyPersistedKind(title, stateManager.getState().mode, {
    providerId: ledgerProviderId,
  });
  if (player.capabilities.progressEvents) {
    const ledger = new PlaybackHistoryLedger(historyRepository, playbackEventRepository, (error) =>
      context.container.diagnosticsService.record({
        category: "playback",
        operation: "playback.history.persist",
        level: "warn",
        message: "Playback history write dropped after a persistence failure",
        context: { error: error instanceof Error ? error.message : String(error) },
      }),
    );
    // Shutdown flushes this before releasing mpv, so the latest resume
    // position survives a Ctrl+C mid-playback. Null-safe once finalized.
    ledgerSlot.attach(ledger, (checkpoint) =>
      context.container.activePlaybackCheckpoint.register(checkpoint),
    );
    ledger.start(
      {
        title: {
          id: title.id,
          kind: persistedKind,
          title: title.name,
          externalIds: enrichExternalIdsWithVideoMeta(
            title.externalIds,
            stateManager.getState().videoMeta,
          ),
        },
        episode: episodeIdentityForHistory(title, episode),
        providerId: ledgerProviderId,
        posterUrl: title.posterUrl,
        mediaKind: persistedKind,
      },
      startAt,
    );
  }

  const audioPreference = playbackAudioPreference({
    overrides: stateManager.getState().playbackTrackPreferences,
    mode: stateManager.getState().mode,
    title,
    config,
  });

  return runPlaybackSession({
    stream,
    title,
    episode,
    player,
    subtitleStatus,
    startAt,
    startupWindow: input.startupWindow,
    sessionAborted: context.signal.aborted,
    iterationAborted: playbackIterationSignal?.aborted ?? false,
    correlation,
    timing,
    localPlaybackSource,
    shareLinkContext: {
      mode: stateManager.getState().mode,
      title,
      episode:
        title.type === "series" ? { season: episode.season, episode: episode.episode } : undefined,
      providerId: playbackProviderId,
    },
    playOptions: {
      abortSignal: context.signal,
      audioPreference: localPlaybackSource
        ? audioPreference
        : await playerAudioPreference({
            mode: stateManager.getState().mode,
            title,
            audioPreference,
          }),
      subtitlePreference: playbackSubtitlePreference({
        overrides: stateManager.getState().playbackTrackPreferences,
        mode: stateManager.getState().mode,
        title,
        config,
      }),
      qualityPreference: playbackQualityPreference({
        overrides: stateManager.getState().playbackTrackPreferences,
        mode: stateManager.getState().mode,
        title,
        config,
      }),
      resumePromptAt,
      resumeOfferOverlayOnly,
      attach: false,
      playbackMode,
      resumeStartChoicePrompt: suppressResumePrompt ? false : config.resumeStartChoicePrompt,
      autoSkipEnabled: !stateManager.getState().autoskipSessionPaused,
      skipRecap: config.skipRecap,
      skipIntro: config.skipIntro,
      skipPreview: config.skipPreview,
      skipCredits: config.skipCredits,
      onNearEof,
    },
    hooks: {
      onFeedback: (update) => updatePlaybackFeedback(context, update),
      onStartupMark,
      onConfirmedPlaybackStart,
      onStallAbort: (reason) => {
        const notDecoding = reason.kind === "video-not-decoding" ? reason.evidence : null;
        const streamDead = reason.kind === "stream-dead" ? reason : null;
        diagnosticsService.record(
          buildPlaybackDiagnosticEvent({
            operation: streamDead
              ? "playback.mid-stream.failover"
              : notDecoding
                ? "playback.startup.video-not-decoding"
                : reason.kind === "no-bytes"
                  ? "playback.startup-stall.no-bytes"
                  : "playback.startup-stall.aborted",
            status: "failed",
            severity: "degraded",
            failureClass: notDecoding ? "unknown" : "timeout",
            message: streamDead
              ? "Mid-episode stream death after the in-place reload"
              : notDecoding
                ? "Video track played without a decoded frame; aborting for source recovery"
                : reason.kind === "no-bytes"
                  ? "No data from the server; aborting startup early for source recovery"
                  : "Startup stall watchdog aborted mpv",
            correlation,
            context: {
              timeoutMs:
                reason.kind === "no-progress" || reason.kind === "no-bytes"
                  ? reason.timeoutMs
                  : null,
              positionSeconds: streamDead?.positionSeconds ?? null,
              stallKind: streamDead?.evidence.stallKind ?? null,
              videoCodec: notDecoding?.codec ?? null,
              secondsWithoutVideo: notDecoding?.secondsWithoutVideo ?? null,
              streamHost: (() => {
                try {
                  return new URL(stream.url).hostname;
                } catch {
                  return null;
                }
              })(),
            },
          }),
        );
        const active = playerControl.getActive();
        if (!active) return;
        const stopReason = streamDead ? "stream-dead" : "startup-stall";
        // End the file, not mpv: recovery loads the next source into this window.
        void (active.stopCurrentFile?.(stopReason) ?? active.stop(stopReason)).catch(() => {
          /* best-effort abort; suspectedDeadStream is set on return */
        });
      },
      onPresenceLaunch: ({ positionSeconds, subtitleCount }) => {
        updatePresenceInBackground(
          context,
          "presence.updatePlaybackLaunch",
          { ...presenceBase(), positionSeconds, subtitleCount },
          null,
          correlation,
        );
      },
      onPresenceStarted: ({ positionSeconds, durationSeconds, snapshot }) => {
        updatePresenceInBackground(
          context,
          "presence.updatePlaybackStarted",
          {
            ...presenceBase(),
            positionSeconds,
            durationSeconds,
            subtitleCount: undefined,
          },
          snapshot,
          correlation,
        );
      },
      onPresenceProgress: ({ positionSeconds, durationSeconds, snapshot }) => {
        ledgerSlot.current?.onProgress(positionSeconds, durationSeconds);
        updatePresenceInBackground(
          context,
          "presence.updatePlaybackProgress",
          { ...presenceBase(), positionSeconds, durationSeconds },
          snapshot,
          correlation,
        );
      },
      onPresenceSubtitles: ({ positionSeconds, durationSeconds, trackCount, snapshot }) => {
        updatePresenceInBackground(
          context,
          "presence.updatePlaybackSubtitles",
          {
            ...presenceBase(),
            positionSeconds,
            durationSeconds,
            subtitleCount: trackCount,
          },
          snapshot,
          correlation,
        );
      },
      onPresencePaused: ({ positionSeconds, durationSeconds, snapshot }) => {
        ledgerSlot.current?.onPaused(positionSeconds, durationSeconds);
        updatePresenceInBackground(
          context,
          "presence.updatePlaybackPaused",
          {
            ...presenceBase(),
            positionSeconds,
            durationSeconds,
            paused: true,
          },
          snapshot,
          correlation,
        );
      },
      onPresenceResumed: ({ positionSeconds, durationSeconds, snapshot }) => {
        ledgerSlot.current?.onResumed(positionSeconds, durationSeconds);
        updatePresenceInBackground(
          context,
          "presence.updatePlaybackResumed",
          { ...presenceBase(), positionSeconds, durationSeconds },
          snapshot,
          correlation,
        );
      },
      applyPlaybackStatusSignal: (signal) => applyPlaybackStatusSignal(context, signal),
      onTrackChanged: (event) => {
        const currentStream = stateManager.getState().stream;
        if (event.trackType === "audio" && event.audioLanguage) {
          stateManager.dispatch({
            type: "SET_SESSION_TRACK_PREFERENCES",
            preferences: { audio: event.audioLanguage },
          });
        } else if (currentStream && event.trackType === "sub" && event.subtitleState) {
          const observedStream = { ...currentStream, playbackSubtitle: event.subtitleState };
          if (event.id === 0) observedStream.subtitle = undefined;
          stateManager.dispatch({ type: "SET_STREAM", stream: observedStream });
        } else if (currentStream && event.trackType === "sub" && event.id === 0) {
          stateManager.dispatch({
            type: "SET_STREAM",
            stream: { ...currentStream, subtitle: undefined },
          });
        }
        context.container.diagnosticsService.record({
          category: "playback",
          message: "Track changed from mpv",
          context: {
            trackType: event.trackType,
            id: event.id,
          },
        });
      },
      onShareCopied: (shareCopy) => {
        updatePlaybackFeedback(context, {
          note: shareCopy?.copied
            ? "Link copied."
            : shareCopy
              ? `Share link (copy manually): ${shareCopy.url}`
              : "Could not build a share link for this title.",
        });
      },
      onPlayerReady: () => {},
    },
  });
}

export type PlayedEpisode =
  | { readonly kind: "exit"; readonly step: PlaybackIterationStep }
  | { readonly kind: "ended"; readonly result: PlaybackResult };

/**
 * Plays the ready stream once: consumes the pending start (restored when the
 * file never really started), launches the player, and closes the session
 * phase as "playback-ended". A session stop or player abort at any point
 * releases mpv and cancels the phase.
 */
export async function playEpisode(
  loop: PlaybackLoopState,
  attempt: EpisodeAttempt,
  ready: ReadyEpisodeStream,
  prefetch: NextEpisodePrefetch,
): Promise<PlayedEpisode> {
  const { context, host, title, run, queueAttempt } = loop;
  const { container } = context;
  const { stateManager } = container;
  const { currentEpisode, playbackIterationAbort, playbackCorrelation, recordStartupMark } =
    attempt;
  const { providerHandoff, playbackTiming, preparedStream } = ready;
  const { maybePrefetchNext } = prefetch;
  // Play in MPV — consume the pending resume position on the first play only.
  // Pass loading handle so launchPlayback can update it in-place (no shell flicker).
  const roomSeconds = context.container.watchTogether.startHere();
  const startIntent =
    roomSeconds === null
      ? run.pendingStart
      : startAtResumePoint(roomSeconds, { suppressResumePrompt: true });
  run.pendingStart = startFromBeginning();
  run.lastStart = startIntent;

  if (context.signal.aborted) {
    stateManager.dispatch({ type: "SET_PLAYBACK_STATUS", status: "idle" });
    host.ledger.discard();
    await container.player.releasePersistentSession();
    return { kind: "exit", step: { status: "cancelled" } };
  }

  let result: PlaybackResult;
  try {
    queueAttempt?.setStage("player-launch");
    result = await launchPlayback({
      stream: preparedStream,
      title,
      episode: currentEpisode,
      context,
      ledger: host.ledger,
      startAt: startIntent.startAt,
      resumePromptAt: startIntent.resumePromptAt,
      resumeOfferOverlayOnly: startIntent.resumeOfferOverlayOnly,
      playbackMode: run.playbackSession.mode,
      timing: playbackTiming,
      onNearEof: maybePrefetchNext,
      suppressResumePrompt: startIntent.suppressResumePrompt,
      correlation: playbackCorrelation,
      onStartupMark: (stage) => recordStartupMark(stage, preparedStream),
      successfulProviderId: providerHandoff.successfulProviderId,
      playbackIterationSignal: playbackIterationAbort.signal,
      startupWindow:
        run.localPlaybackSource || preparedStream.requiresYtdl ? undefined : run.startupWindow,
      onConfirmedPlaybackStart: () => {
        run.startupWindow = undefined;
        run.failedStartupProviders = undefined;
        run.playbackSession = confirmPlaybackStart({
          session: run.playbackSession,
          transition: (session, event) =>
            transitionPlaybackSession(context, session, event, {
              titleId: title.id,
              season: currentEpisode.season,
              episode: currentEpisode.episode,
              provider: attempt.resolvedProviderId,
            }),
          acknowledgeQueue: () => queueAttempt?.acknowledgeStarted(undefined, currentEpisode),
        });
      },
      localPlaybackSource: run.localPlaybackSource ?? undefined,
    });
    // Videos and local files can honestly be this short; a source's film cannot.
    if (attempt.sourceAuthority.kind === "provider" && stateManager.getState().mode !== "youtube") {
      const played = result;
      result = rejectPlaceholderClip(played);
      if (result !== played) queueAttempt?.withdrawStart();
    }
    if (isDetachedHandoffResult(result)) {
      queueAttempt?.rollbackIfUnacknowledged(
        "playback-aborted",
        "external handoff is not observable",
      );
    }
  } catch (error) {
    run.pendingStart = startIntent;
    if (error instanceof PlaybackAbortedError || context.signal.aborted) {
      stateManager.dispatch({ type: "SET_PLAYBACK_STATUS", status: "idle" });
      host.ledger.discard();
      await container.player.releasePersistentSession();
      return { kind: "exit", step: { status: "cancelled" } };
    }
    throw error;
  }

  const playedProgress = Math.max(result.watchedSeconds, result.lastReliableProgressSeconds ?? 0);
  if (playedProgress <= 0 || (didPlaybackFailToStart(result) && playedProgress <= 10)) {
    run.pendingStart = startIntent;
  }

  if (context.signal.aborted) {
    stateManager.dispatch({ type: "SET_PLAYBACK_STATUS", status: "idle" });
    host.ledger.discard();
    await container.player.releasePersistentSession();
    return { kind: "exit", step: { status: "cancelled" } };
  }
  run.playbackSession = transitionPlaybackSession(context, run.playbackSession, "playback-ended", {
    titleId: title.id,
    season: currentEpisode.season,
    episode: currentEpisode.episode,
    provider: attempt.resolvedProviderId,
    endReason: result.endReason,
    suspectedDeadStream: result.suspectedDeadStream === true,
  });
  return { kind: "ended", result };
}
