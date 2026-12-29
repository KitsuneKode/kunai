import { buildPlaybackBootstrapPresentation } from "@/app/playback/playback-bootstrap-presenter";
import { isLocalPlaybackStream } from "@/app/playback/playback-source-ui";
import { formatPlaybackSourceLine } from "@/app/playback/source-quality";
import {
  compactPlaybackSubtitleStatus,
  describePlaybackSubtitleStatus,
} from "@/app/playback/subtitle-status";
import type { PostPlaybackRecommendationRail } from "@/app/post-play/post-playback-recommendations";
import { postPlaybackRecommendationItemsToRailItems } from "@/app/post-play/post-playback-recommendations";
import type { Container } from "@/container";
import { effectiveFooterHints } from "@/container";
import {
  mediaLanguageProfileFor,
  resolveContentKind,
  showsEpisodeLabel,
} from "@/domain/media/content-kind";
import type { MediaItemIdentity } from "@/domain/media/media-item-identity";
import { seasonEpisodeCode, spokenSeasonEpisode } from "@/domain/media/spoken-episode";
import { isPlaybackFailureClass } from "@/domain/playback/playback-failure-class";
import {
  describePlaybackStatsSnapshot,
  type PlaybackStatsSnapshot,
} from "@/domain/playback/playback-stats-snapshot";
import type { DecodedTrackSelection } from "@/domain/playback/track-capabilities";
import { providerMetadataMatchesLane, shellModeToProviderLane } from "@/domain/provider-lane";
import { formatQueueEntryLabel } from "@/domain/queue/queue-entry-label";
import type { SessionState } from "@/domain/session/SessionState";
import { isPlaybackSessionActive } from "@/domain/session/SessionState";
import { peekTitleDetail } from "@/services/catalog/TitleDetailService";
import { buildRuntimeHealthSnapshot } from "@/services/diagnostics/runtime-health";
import { createContainerMediaActionRouter } from "@/services/media-actions/create-container-media-action-router";
import { isEpisodeDownloaded } from "@/services/offline/offline-episode-index";
import { collectLocalTitleEntries } from "@/services/palette/collect-local-titles";
import { sleepWords } from "@/services/playback/sleep-timer";
import type { ProviderId } from "@kunai/types";
import React, { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from "react";

import { COMMAND_CONTEXTS, resolveCommandContext } from "./commands";
import { companionMode } from "./companion-policy";
import { notePaletteCommand, noteTipMoment } from "./contextual-tips";
import { episodeNotes } from "./episode-notes";
import { kannaText, stablePick } from "./kanna-voice";
import { isUndoKey } from "./keybinding-runtime";
import { LoadingShell } from "./loading-shell";
import { pickPaletteTitle } from "./palette-title-launch";
import { buildPostPlayFooterActions } from "./post-play-footer-actions";
import { PostPlayShell } from "./post-play-shell";
import {
  buildPostPlayView,
  isPostPlayPlaybackRestartResult,
  resolvePostPlayMenuAction,
  resolvePostPlayUnhandledInput,
} from "./post-play-view";
import { mountRootContent } from "./root-content-state";
import { fallbackCommandState } from "./shell-command-model";
import { ShellFrame } from "./shell-frame";
import { ResizeBlocker } from "./shell-primitives";
import { APP_LABEL } from "./shell-theme";
import type { SendMove } from "./stage/use-player-remote";
import { togetherLabel } from "./together-label";
import type {
  LoadingShellState,
  PlaybackRecommendationRailItem,
  PlaybackShellResult,
  PlaybackShellState,
  ShellAction,
} from "./types";
import { useSessionSelector } from "./use-session-selector";
import { useDebouncedViewportPolicy } from "./use-viewport-policy";

export type PlaybackRootContentHandlers = {
  readonly onCommandAction: (action: ShellAction) => void;
  readonly onCancel: () => void;
  readonly onStop: () => void;
  readonly onNext?: () => void;
  readonly onPrevious?: () => void;
  readonly onRecover: () => void;
  readonly onFallback: () => void;
  readonly onPickStreams: () => void;
  readonly onPickEpisode?: () => void;
  readonly onReloadSubtitles: () => void;
  readonly onSkipSegment: () => void;
  readonly onToggleAutoplay?: () => void;
  readonly onToggleAutoskip: () => void;
  readonly onStopAfterCurrent?: () => void;
  readonly onPickSource: () => void;
  readonly onPickQuality: () => void;
  readonly onReturnToSearch: () => void;
};

export type PlaybackRootContentInput = {
  readonly container: Container;
  readonly state: SessionState;
  readonly playbackSubtitle: string | undefined;
  readonly playbackSubtitleStatus: string;
  readonly playbackBootstrapPresentation: ReturnType<typeof buildPlaybackBootstrapPresentation>;
  readonly playbackBootstrapStageDetail: string | undefined;
  readonly downloadStatus: string | null;
  readonly playbackCanCancel: boolean;
  readonly playbackTrace: string | undefined;
  readonly fallbackProvider: { metadata: { name?: string; id: string } } | undefined;
  readonly activeProvider: { metadata: { name: string } } | undefined;
  readonly hasStreamCandidates: boolean;
  readonly isSeriesPlayback: boolean;
  readonly activePlaybackStatsSnapshot?: PlaybackStatsSnapshot | null;
  readonly canGoNext: boolean;
  readonly canGoPrevious: boolean;
  readonly canToggleAutoplay: boolean;
  readonly canStopAfterCurrent: boolean;
  readonly playingTitleDetail: ReturnType<typeof peekTitleDetail>;
  readonly handlers: PlaybackRootContentHandlers;
};

export function buildPlaybackRootLoadingShellState(
  input: PlaybackRootContentInput,
): LoadingShellState {
  const {
    container,
    state,
    playbackSubtitle,
    playbackSubtitleStatus,
    playbackBootstrapPresentation,
    playbackBootstrapStageDetail,
    downloadStatus,
    playbackCanCancel,
    playbackTrace,
    fallbackProvider,
    activeProvider,
    hasStreamCandidates,
    isSeriesPlayback,
    activePlaybackStatsSnapshot,
    playingTitleDetail,
    handlers,
  } = input;

  const isActivePlayback =
    state.playbackStatus === "playing" ||
    state.playbackStatus === "buffering" ||
    state.playbackStatus === "seeking" ||
    state.playbackStatus === "stalled";

  const queued = container.queueService.getUnplayed().filter(({ status }) => status === "pending");
  const queueNextLabel = formatQueueEntryLabel(queued[0]);

  return {
    title: state.currentTitle?.name || "Resolving...",
    subtitle: playbackSubtitle,
    // The countdown takes the player's keys, though nothing is playing.
    operation: state.autoNext ? "playing" : playbackBootstrapPresentation.operation,
    autoNext: state.autoNext,
    paused: state.playbackStatus === "paused",
    stopAfterCurrent: state.stopAfterCurrent,
    stage: playbackBootstrapPresentation.stage,
    stageDetail: playbackBootstrapStageDetail,
    dominantPhaseLabel: playbackBootstrapPresentation.dominantPhaseLabel,
    details: state.playbackDetail ?? `Source: ${state.provider}`,
    providerName: activeProvider?.metadata.name ?? state.provider,
    providerId: state.provider,
    // Bootstrap subtitle row lives in the !isPlaying branch — gate would starve it.
    subtitleStatus: playbackSubtitleStatus ?? undefined,
    downloadStatus: downloadStatus ?? undefined,
    cancellable: playbackCanCancel,
    trace: playbackTrace,
    showMemory: container.config.showMemory,
    posterUrl: state.currentTitle?.posterUrl,
    getRuntimeHealth: () => {
      const persisted = state.provider
        ? container.providerHealth.get(state.provider as ProviderId)
        : undefined;
      const snapshot = buildRuntimeHealthSnapshot({
        recentEvents: container.diagnosticsService.getRecent(25),
        currentProvider: state.provider,
        persistedProviderHealth: persisted,
      });
      return isActivePlayback ? snapshot.network : snapshot.provider;
    },
    fallbackAvailable: Boolean(fallbackProvider),
    fallbackProviderName: fallbackProvider?.metadata.name ?? fallbackProvider?.metadata.id,
    hasStreamCandidates,
    autoskipPaused: state.autoskipSessionPaused,
    autoplayPaused: state.autoplaySessionPaused,
    isSeriesPlayback,
    // `playbackNote` is advisory copy ("Recoverable provider failures retry
    // before fallback."), emitted at the *start* of a healthy resolve. It is
    // not an issue and must not reach the issue channel — it previously did,
    // and substring-matching it lit "Trying another source" over successful
    // resolves. Alarm state comes from `problem` below, which is structured.
    problem: state.playbackProblem,
    failureClass: (() => {
      const cause = state.playbackProblem?.cause;
      return cause && isPlaybackFailureClass(cause) ? cause : null;
    })(),
    failover: state.playbackFailover,
    askedSources: state.askedSources,
    currentPosition: activePlaybackStatsSnapshot?.positionSeconds,
    duration: activePlaybackStatsSnapshot?.durationSeconds,
    bufferHealth:
      state.playbackStatus === "stalled"
        ? "stalled"
        : state.playbackStatus === "buffering" || activePlaybackStatsSnapshot?.pausedForCache
          ? "buffering"
          : activePlaybackStatsSnapshot
            ? "healthy"
            : undefined,
    playbackSourceLine: formatPlaybackSourceLine(state.stream) ?? undefined,
    sourceToggleHint: (() => {
      const episode = state.currentEpisode;
      const title = state.currentTitle;
      if (!episode || !title) return undefined;
      if (isLocalPlaybackStream(state.stream)) {
        return "/watch-online to stream this episode online";
      }
      if (
        isEpisodeDownloaded(
          container.offlineAssetService,
          container.offlineTitleIdentity.resolveForTitle(title, state.mode),
          episode.season,
          episode.episode,
          episode.providerEpisodeIdentity,
        )
      ) {
        return "/play-local to use the downloaded copy";
      }
      return undefined;
    })(),
    commands: resolveCommandContext(state, "activePlayback"),
    footerMode: effectiveFooterHints(container),
    qualityLabel: (() => {
      const result = state.stream?.providerResolveResult;
      const selected = result?.streams.find(
        (candidate) => candidate.id === result.selectedStreamId,
      );
      return selected?.qualityLabel ?? selected?.container;
    })(),
    audioTrack: state.stream?.audioLanguages?.length
      ? state.stream.audioLanguages.join(", ")
      : undefined,
    subtitleTrack: compactPlaybackSubtitleStatus(playbackSubtitleStatus),
    nextEpisodeLabel: state.episodeNavigation.nextLabel,
    episodeNotes: episodeNotes(state.episodeNavigation),
    previousEpisodeLabel: state.episodeNavigation.previousLabel,
    hasNextEpisode: state.episodeNavigation.hasNext,
    hasPreviousEpisode: state.episodeNavigation.hasPrevious,
    upNextLabel: state.episodeNavigation.hasNext
      ? state.episodeNavigation.nextLabel
      : queueNextLabel,
    queueLabel:
      queued.length > 1 ? `${queueNextLabel ?? ""} and ${queued.length - 1} more` : queueNextLabel,
    queueNextLabel: state.episodeNavigation.hasNext ? undefined : queueNextLabel,
    titleDetail: playingTitleDetail ?? undefined,
    // The media panel resolves the next-episode still itself (season-aware, with
    // a graceful poster fallback) from titleDetail + the next-episode label, so
    // there is one resolution path instead of a redundant precomputed value.
    episodeLabel:
      state.currentEpisode && state.currentTitle?.type === "series"
        ? seasonEpisodeCode(state.currentEpisode.season, state.currentEpisode.episode)
        : undefined,
    currentSeason: state.currentEpisode?.season,
    currentEpisode: state.currentEpisode?.episode,
    contentKind: resolveContentKind(state.currentTitle, state.mode),
    titleType: state.currentTitle?.type,
    playerCapabilities: container.player.capabilities,
    skipTiming: container.playerControl.getActive()?.getTimingSnapshot?.() ?? null,
    videoMeta: state.videoMeta,
    onCommandAction: handlers.onCommandAction,
    paletteTitleSource: () => collectLocalTitleEntries(container),
    onPaletteTitlePick: (entry) => pickPaletteTitle(container, entry),
  };
}

/**
 * Warm the modules behind the track/source panel (`o`, quality, subtitles)
 * while the playback surface is idle. Both entry points lazy-import them, and
 * a cold import on the first keypress read as "o does nothing" for a beat.
 */
function preloadTracksPanelModules(): void {
  void import("./workflows");
  void import("@/app/playback/tracks-panel-pick");
}

/** Flush cadence for progress React state (~4Hz). */
const PLAYBACK_SNAPSHOT_FLUSH_MS = 250;

/** Visible-field equality for stats snapshots. `updatedAt` is excluded — it
 * changes on every build and would defeat the throttle. Position is quantized
 * to the flush cadence for the same reason. */
function isSamePlaybackSnapshot(
  previous: PlaybackStatsSnapshot | null,
  next: PlaybackStatsSnapshot | null,
): boolean {
  if (previous === next) return true;
  if (!previous || !next) return false;
  const quantize = (value: number | undefined) =>
    value === undefined ? undefined : Math.round(value * (1_000 / PLAYBACK_SNAPSHOT_FLUSH_MS));
  return (
    quantize(previous.positionSeconds) === quantize(next.positionSeconds) &&
    quantize(previous.durationSeconds) === quantize(next.durationSeconds) &&
    quantize(previous.cacheAheadSeconds) === quantize(next.cacheAheadSeconds) &&
    quantize(previous.cacheSpeedBytesPerSecond) === quantize(next.cacheSpeedBytesPerSecond) &&
    quantize(previous.bufferingPercent) === quantize(next.bufferingPercent) &&
    previous.seeking === next.seeking &&
    previous.pausedForCache === next.pausedForCache &&
    previous.voConfigured === next.voConfigured
  );
}

export function PlaybackRootContent(input: PlaybackRootContentInput) {
  const { state, handlers, canGoNext, canGoPrevious, canToggleAutoplay, canStopAfterCurrent } =
    input;
  useEffect(preloadTracksPanelModules, []);
  const playbackIsActive = isPlaybackSessionActive(state.playbackStatus);
  const [statsSnapshot, setStatsSnapshot] = useState<PlaybackStatsSnapshot | null>(null);

  useEffect(() => {
    if (!playbackIsActive) return undefined;
    // Progress React state flushes at most ~4Hz, and only when a visible
    // field actually changed: the raw IPC samples mutate continuously in
    // infra (observed by the 2.5s stall watchdog, which this does not touch),
    // while getStatsSnapshot() builds a fresh object per call — flushing it
    // unconditionally re-rendered the playback tree even while paused.
    // Position is quantized to the flush cadence so sub-frame jitter from
    // time-pos events cannot defeat the change check.
    let lastFlushed: PlaybackStatsSnapshot | null = null;
    const refreshSnapshot = () => {
      const next = input.container.playerControl.getStatsSnapshot();
      if (isSamePlaybackSnapshot(lastFlushed, next)) return;
      lastFlushed = next;
      setStatsSnapshot(next);
    };
    refreshSnapshot();
    const timer = setInterval(refreshSnapshot, 250);
    return () => clearInterval(timer);
  }, [input.container.playerControl, playbackIsActive]);

  const activePlaybackStatsSnapshot = playbackIsActive ? statsSnapshot : null;
  const pictureIsUp =
    activePlaybackStatsSnapshot?.voConfigured === true &&
    (activePlaybackStatsSnapshot.positionSeconds ?? 0) > 0;
  useEffect(() => {
    if (pictureIsUp) noteTipMoment(input.container, "player-opened");
  }, [input.container, pictureIsUp]);
  const statsInput = useMemo(
    () => ({
      ...input,
      activePlaybackStatsSnapshot,
      playbackTrace:
        state.playbackNote ??
        (activePlaybackStatsSnapshot
          ? describePlaybackStatsSnapshot(activePlaybackStatsSnapshot)
          : input.playbackTrace),
    }),
    [activePlaybackStatsSnapshot, input, state.playbackNote],
  );
  const { sleepTimer, watchTogether } = input.container;
  const sleepLabel = sleepWords(
    useSyncExternalStore(sleepTimer.subscribe, sleepTimer.getState, sleepTimer.getState),
  );
  const roomLabel = togetherLabel(
    useSyncExternalStore(watchTogether.subscribe, watchTogether.getState, watchTogether.getState),
  );
  const loadingState = useMemo(
    () => ({
      ...buildPlaybackRootLoadingShellState(statsInput),
      sleepLabel,
      togetherLabel: roomLabel,
    }),
    [statsInput, sleepLabel, roomLabel],
  );

  const answerCountdown = (answer: "start" | "stop") => {
    const notice = state.autoNext;
    if (!notice || notice.answer) return;
    input.container.stateManager.dispatch({ type: "SET_AUTO_NEXT", notice: { ...notice, answer } });
  };

  /**
   * The playing title as a media item, or null when nothing is playing.
   *
   * `externalIds` is carried deliberately: it is what lets an anime resolve to
   * AniList instead of falling through to TMDB, and dropping it here would
   * reproduce the browse defect where a favourite wrote locally and queued
   * nothing.
   */
  const favoriteTitle = useMemo((): MediaItemIdentity | null => {
    const title = state.currentTitle;
    if (!title) return null;
    return {
      mediaKind: title.isAnime ? "anime" : title.type === "movie" ? "movie" : "series",
      titleId: title.id,
      title: title.name,
      ...(title.externalIds ? { externalIds: title.externalIds } : {}),
    };
  }, [state.currentTitle]);

  const isFavorite = useCallback(
    () =>
      favoriteTitle ? input.container.listService.isInFavorites(favoriteTitle.titleId) : false,
    [favoriteTitle, input.container.listService],
  );

  const toggleFavorite = useCallback(async () => {
    if (!favoriteTitle) return;
    const router = createContainerMediaActionRouter(input.container);
    await router.run({ actionId: "toggle-favorite", item: favoriteTitle, source: "playback" });
    // Read back rather than assume: the list is the authority, and the message
    // has to match what is now true.
    const favourited = input.container.listService.isInFavorites(favoriteTitle.titleId);
    input.container.stateManager.dispatch({
      type: "SET_PLAYBACK_FEEDBACK",
      note: favourited
        ? `♥ Added ${favoriteTitle.title} to favorites.`
        : `Removed ${favoriteTitle.title} from favorites.`,
    });
  }, [favoriteTitle, input.container]);

  const { playerControl } = input.container;
  const sendMove = useCallback<SendMove>(
    async (move) => (await playerControl.getActive()?.move?.(move)) ?? null,
    [playerControl],
  );

  return (
    <LoadingShell
      key={`playback-ep-${state.currentTitle?.id ?? "none"}:${state.currentEpisode?.season ?? 0}:${state.currentEpisode?.episode ?? 0}`}
      state={loadingState}
      onCancel={state.autoNext ? () => answerCountdown("stop") : handlers.onCancel}
      onStop={state.autoNext ? () => answerCountdown("stop") : handlers.onStop}
      onNext={
        state.autoNext ? () => answerCountdown("start") : canGoNext ? handlers.onNext : undefined
      }
      onPrevious={canGoPrevious ? handlers.onPrevious : undefined}
      onRecover={handlers.onRecover}
      onFallback={handlers.onFallback}
      onPickStreams={handlers.onPickStreams}
      onPickEpisode={state.currentTitle?.type === "series" ? handlers.onPickEpisode : undefined}
      onReloadSubtitles={handlers.onReloadSubtitles}
      onSkipSegment={handlers.onSkipSegment}
      onMove={sendMove}
      onToggleAutoplay={canToggleAutoplay ? handlers.onToggleAutoplay : undefined}
      onToggleAutoskip={handlers.onToggleAutoskip}
      onStopAfterCurrent={canStopAfterCurrent ? handlers.onStopAfterCurrent : undefined}
      onPickSource={handlers.onPickSource}
      onPickQuality={handlers.onPickQuality}
      onReturnToSearch={handlers.onReturnToSearch}
      onToggleFavorite={favoriteTitle ? toggleFavorite : undefined}
      isFavorite={favoriteTitle ? isFavorite : undefined}
      onChannel={
        state.mode === "youtube"
          ? () => {
              const author =
                state.videoMeta?.channelId || state.currentTitle?.externalIds?.youtubeChannelId;
              if (author)
                input.container.stateManager.dispatch({
                  type: "OPEN_OVERLAY",
                  overlay: {
                    type: "youtube-list",
                    id: "youtube-channel:" + author,
                    title: state.videoMeta?.channelTitle || "Channel",
                  },
                });
            }
          : undefined
      }
      onUndo={() => input.container.sessionUndo?.undoLatest()}
      onPaletteCommand={(commandId) => {
        // Bootstrap shares this surface with the player, but its keys are not
        // live until playback is — a tip armed mid-resolve would teach a chord
        // that currently does nothing.
        if (!playbackIsActive) return;
        notePaletteCommand(input.container, "activePlayback", commandId);
      }}
    />
  );
}

export function buildPlaybackSubtitleLine(state: SessionState): string | undefined {
  const { currentEpisode, currentTitle } = state;
  return currentEpisode && showsEpisodeLabel(currentTitle)
    ? spokenSeasonEpisode(currentEpisode.season, currentEpisode.episode)
    : undefined;
}

export function buildPlaybackSubtitleStatusLine(state: SessionState): string {
  return describePlaybackSubtitleStatus(
    state.stream,
    state.playbackTrackPreferences?.subtitle ?? mediaLanguageProfileFor(state).subtitle,
  );
}

function PlaybackShell({
  container,
  state,
  onResolve,
  recommendationRail,
}: {
  container: Container;
  state: PlaybackShellState;
  onResolve: (result: PlaybackShellResult) => void;
  readonly recommendationRail?: PostPlaybackRecommendationRail;
}) {
  useEffect(preloadTracksPanelModules, []);
  const playbackViewport = useDebouncedViewportPolicy("playback");
  const overlayBlocksInput = useSessionSelector(
    container.stateManager,
    (session) => session.activeModals.length > 0,
    (left, right) => left === right,
  );
  const watchTimeSummary = useSessionSelector(
    container.stateManager,
    (session) => session.watchTimeSummary,
    (left, right) => left === right,
  );
  const commands = state.commands ?? fallbackCommandState(COMMAND_CONTEXTS.postPlayback);
  const postPlayState = state.postPlayState ?? { kind: "mid-series" as const };
  const canResume = Boolean(state.resumeLabel);
  const providerCount = useMemo(
    () =>
      container.providerRegistry
        .getAll()
        .filter((provider) =>
          providerMetadataMatchesLane(provider.metadata, shellModeToProviderLane(state.mode)),
        ).length,
    [container, state.mode],
  );
  const footerActions = buildPostPlayFooterActions(postPlayState, {
    canResume,
    providerCount,
    autoplayPaused: state.autoplayPaused,
    autoskipPaused: state.autoskipPaused,
    stopAfterCurrent: state.stopAfterCurrent,
  });
  const contextStrip = [
    "post-play",
    state.provider,
    state.episodeLabel,
    state.mode === "anime" ? "anime" : null,
  ]
    .filter((item): item is string => Boolean(item))
    .join(", ");
  const recommendations = state.recommendationRailItems ?? [];
  const [railRecommendations, setRailRecommendations] = useState<
    readonly PlaybackRecommendationRailItem[] | null
  >(null);

  useEffect(() => {
    if (!recommendationRail || !state.postPlayState) return undefined;
    const syncFromRail = () => {
      const loaded = recommendationRail.loadedItems;
      if (loaded && loaded.length > 0) {
        setRailRecommendations(postPlaybackRecommendationItemsToRailItems(loaded));
      } else {
        setRailRecommendations(null);
      }
    };
    syncFromRail();
    return recommendationRail.subscribe(syncFromRail);
  }, [recommendationRail, state.postPlayState]);

  const activeRecommendations = state.postPlayState
    ? (railRecommendations ?? recommendations)
    : recommendations;
  const titleId = container.stateManager.getState().currentTitle?.id;
  const saved = titleId !== undefined && container.listService.isInWatchlist(titleId);
  const postPlayView = buildPostPlayView({
    title: state.title,
    episodeLabel: state.episodeLabel ?? "",
    nextEpisodeLabel: state.nextEpisodeLabel,
    queueNextLabel: state.queueNextLabel,
    queueNextEntryId: state.queueNextEntryId,
    resumeLabel: state.resumeLabel,
    resumePositionSeconds: state.resumePositionSeconds,
    episodeDurationSeconds: state.episodeDurationSeconds,
    postPlayState,
    recommendations: activeRecommendations,
    totalEpisodes: state.totalEpisodes,
    currentSeason: state.currentSeason ?? state.season,
    titleDetail: state.titleDetail,
    titleType: state.titleType,
    autoplayPaused: state.autoplayPaused,
    saved,
  });
  const [selectedActionIndex, setSelectedActionIndex] = useState(0);
  const postPlayResetKey = `${postPlayState.kind}|${state.episodeLabel ?? ""}|${state.resumeLabel ?? ""}`;
  const [prevPostPlayResetKey, setPrevPostPlayResetKey] = useState(postPlayResetKey);
  if (postPlayResetKey !== prevPostPlayResetKey) {
    setPrevPostPlayResetKey(postPlayResetKey);
    setSelectedActionIndex(0);
  }

  const openInlineTracks = useCallback(
    async (initialSection: DecodedTrackSelection["section"]) => {
      const stream = container.stateManager.getState().stream;
      if (!stream) {
        onResolve("source");
        return;
      }
      const { openTracksPanel } = await import("./workflows");
      const picked = await openTracksPanel(stream, { initialSection }, container);
      if (picked) {
        onResolve({ type: "track-selection", pick: picked });
      }
    },
    [container, onResolve],
  );

  const resolvePostPlayAction = useCallback(
    (result: PlaybackShellResult) => {
      if (
        result === "source" ||
        result === "quality" ||
        result === "audio" ||
        result === "subtitle"
      ) {
        void openInlineTracks(
          result === "source"
            ? "source"
            : result === "quality"
              ? "quality"
              : result === "audio"
                ? "audio"
                : "subtitle",
        );
        return;
      }
      if (isPostPlayPlaybackRestartResult(result)) {
        container.stateManager.dispatch({ type: "SET_PLAYBACK_STATUS", status: "loading" });
        container.stateManager.dispatch({
          type: "SET_PLAYBACK_FEEDBACK",
          detail:
            result === "resume"
              ? (kannaText("resume", companionMode(), stablePick(state.resumeLabel ?? "")) ??
                "Resuming playback")
              : "Preparing playback",
        });
      }
      onResolve(result);
    },
    [container.stateManager, onResolve, openInlineTracks, state.resumeLabel],
  );

  const runPostPlayAction = useCallback(
    (index: number) => {
      const action = postPlayView.actions[index];
      const resolved = action ? resolvePostPlayMenuAction(action) : null;
      if (resolved) resolvePostPlayAction(resolved);
    },
    [resolvePostPlayAction, postPlayView.actions],
  );

  return (
    <ShellFrame
      eyebrow={APP_LABEL}
      title={state.title}
      subtitle={contextStrip}
      contentOnlyChrome
      stage
      footerTask="Finished"
      footerActions={footerActions}
      commands={commands}
      inputLocked={overlayBlocksInput}
      localTitles={() => collectLocalTitleEntries(container)}
      onTitlePick={(entry) => pickPaletteTitle(container, entry)}
      escapeAction="back-to-results"
      onUnhandledInput={(input, key) => {
        if (key.upArrow || key.leftArrow || input === "k") {
          setSelectedActionIndex((index) => Math.max(0, index - 1));
          return;
        }
        if (key.downArrow || key.rightArrow || input === "j") {
          setSelectedActionIndex((index) =>
            Math.min(Math.max(0, postPlayView.actions.length - 1), index + 1),
          );
          return;
        }
        // `z` pops the live undo entry — queue/watchlist actions fired from
        // post-play are journaled, so the strip's undo works here too.
        if (isUndoKey(input, key) && container.sessionUndo?.hasLiveUndo()) {
          container.sessionUndo.undoLatest();
          return;
        }
        const resolved = resolvePostPlayUnhandledInput(input, key, {
          blockedByOverlay: overlayBlocksInput,
          postPlayStateKind: postPlayState.kind,
          canResume,
          hasNextSeason:
            postPlayState.kind === "season-finale" ? postPlayState.hasNextSeason : false,
          selectedActionAvailable: postPlayView.actions[selectedActionIndex] !== undefined,
          recommendationCount: activeRecommendations.length,
          queueNextEntryId: state.queueNextEntryId,
        });
        if (!resolved) return;
        if (resolved.type === "run-selected-action") {
          runPostPlayAction(selectedActionIndex);
          return;
        }
        if (resolved.type === "recommendation") {
          const item = activeRecommendations[resolved.index];
          if (item) onResolve({ type: "play-recommendation", item });
          return;
        }
        if (resolved.type === "recommendation-actions") {
          const item = activeRecommendations[resolved.index];
          if (item) onResolve({ type: "open-recommendation-actions", items: [item] });
          return;
        }
        if (resolved.result === "source") {
          void openInlineTracks("source");
          return;
        }
        onResolve(resolved.result);
      }}
      onResolve={resolvePostPlayAction}
      onPaletteCommand={(commandId) => notePaletteCommand(container, "postPlayback", commandId)}
    >
      {playbackViewport.tooSmall ? (
        <ResizeBlocker
          columns={playbackViewport.columns}
          rows={playbackViewport.rows}
          minColumns={playbackViewport.minColumns}
          minRows={playbackViewport.minRows}
          message="This window is too small"
        />
      ) : (
        <PostPlayShell
          title={state.title}
          episodeLabel={state.episodeLabel ?? ""}
          nextEpisodeLabel={state.nextEpisodeLabel}
          episodeNotes={episodeNotes(container.stateManager.getState().episodeNavigation)}
          queueNextLabel={state.queueNextLabel}
          queueNextEntryId={state.queueNextEntryId}
          resumeLabel={state.resumeLabel}
          resumePositionSeconds={state.resumePositionSeconds}
          episodeDurationSeconds={state.episodeDurationSeconds}
          postPlayState={postPlayState}
          recommendations={activeRecommendations}
          totalEpisodes={state.totalEpisodes}
          currentSeason={state.currentSeason ?? state.season}
          titleType={state.titleType}
          contentKind={state.contentKind}
          posterUrl={state.posterUrl}
          nextEpisodeThumbUrl={state.nextEpisodeThumbUrl}
          titleDetail={state.titleDetail}
          autoplayPaused={state.autoplayPaused}
          saved={saved}
          selectedActionIndex={selectedActionIndex}
          onRunAction={runPostPlayAction}
          watchTimeSummary={watchTimeSummary ?? undefined}
          covered={overlayBlocksInput}
        />
      )}
    </ShellFrame>
  );
}

export function openPlaybackShell({
  state,
  container,
  recommendationRail,
}: {
  state: PlaybackShellState;
  container: Container;
  readonly recommendationRail?: PostPlaybackRecommendationRail;
}): Promise<PlaybackShellResult> {
  const session = mountRootContent<PlaybackShellResult>({
    kind: state.postPlayState ? "post-playback" : "playback",
    renderContent: (finish) => (
      <PlaybackShell
        container={container}
        state={state}
        onResolve={finish}
        recommendationRail={recommendationRail}
      />
    ),
    fallbackValue: "quit",
  });

  return session.result;
}
