import { buildPlaybackBootstrapPresentation } from "@/app/playback/playback-bootstrap-presenter";
import { isLocalPlaybackStream } from "@/app/playback/playback-source-ui";
import {
  formatPlaybackSessionFactsStrip,
  formatPlaybackSourceLine,
} from "@/app/playback/source-quality";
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
import type { ProviderId } from "@kunai/types";
import React, { useCallback, useEffect, useMemo, useState } from "react";

import { COMMAND_CONTEXTS, resolveCommandContext } from "./commands";
import { companionMode } from "./companion-policy";
import { notePaletteCommand } from "./contextual-tips";
import { usePosterSurfaceBoundaryCleanup } from "./image-pane";
import { kannaText, stablePick } from "./kanna-voice";
import { LoadingShell } from "./loading-shell";
import { pickPaletteTitle } from "./palette-title-launch";
import { PLAYBACK_KEYS_PANEL_SESSIONS } from "./playback-keys-panel";
import { formatPlaybackSessionKeysHint } from "./playback-session-key-hints";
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
    canGoNext,
    canGoPrevious,
    canToggleAutoplay,
    playingTitleDetail,
    handlers,
  } = input;

  const isActivePlayback =
    state.playbackStatus === "playing" ||
    state.playbackStatus === "buffering" ||
    state.playbackStatus === "seeking" ||
    state.playbackStatus === "stalled";

  const queueNextLabel = formatQueueEntryLabel(container.queueService.peekNext());

  return {
    title: state.currentTitle?.name || "Resolving...",
    subtitle: playbackSubtitle,
    operation: playbackBootstrapPresentation.operation,
    stage: playbackBootstrapPresentation.stage,
    stageDetail: playbackBootstrapStageDetail,
    dominantPhaseLabel: playbackBootstrapPresentation.dominantPhaseLabel,
    details: state.playbackDetail ?? `Provider: ${state.provider}`,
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
    playbackFactsStrip: isActivePlayback
      ? formatPlaybackSessionFactsStrip({
          stream: state.stream,
          autoplayPaused: state.autoplaySessionPaused,
          autoskipPaused: state.autoskipSessionPaused,
          canToggleAutoplay,
          stopAfterCurrent: state.stopAfterCurrent,
          isSeries: state.currentTitle?.type === "series",
        })
      : undefined,
    playbackKeysHint: isActivePlayback
      ? formatPlaybackSessionKeysHint({
          capabilities: container.player.capabilities,
          stream: state.stream,
          autoplayPaused: state.autoplaySessionPaused,
          autoskipPaused: state.autoskipSessionPaused,
          canToggleAutoplay,
          stopAfterCurrent: state.stopAfterCurrent,
          isSeries: state.currentTitle?.type === "series",
          hasNextEpisode: canGoNext,
          hasPreviousEpisode: canGoPrevious,
        })
      : undefined,
    commands: resolveCommandContext(state, "activePlayback"),
    footerMode: effectiveFooterHints(container),
    playbackKeysSessionsSeen: container.config.playbackKeysSessionsSeen,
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
    previousEpisodeLabel: state.episodeNavigation.previousLabel,
    hasNextEpisode: state.episodeNavigation.hasNext,
    hasPreviousEpisode: state.episodeNavigation.hasPrevious,
    upNextLabel: state.episodeNavigation.hasNext
      ? state.episodeNavigation.nextLabel
      : queueNextLabel,
    queueNextLabel: state.episodeNavigation.hasNext ? undefined : queueNextLabel,
    titleDetail: playingTitleDetail ?? undefined,
    // The media panel resolves the next-episode still itself (season-aware, with
    // a graceful poster fallback) from titleDetail + the next-episode label, so
    // there is one resolution path instead of a redundant precomputed value.
    episodeLabel:
      state.currentEpisode && state.currentTitle?.type === "series"
        ? `S${String(state.currentEpisode.season).padStart(2, "0")}E${String(state.currentEpisode.episode).padStart(2, "0")}`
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

  // Count this playback against the key card's budget once it actually starts,
  // so the card retires after being seen rather than after N launches that may
  // never have reached playback. Guarded past the threshold so a long-time user
  // is not rewriting config on every play.
  useEffect(() => {
    if (!playbackIsActive) return;
    const seen = input.container.config.playbackKeysSessionsSeen;
    if (seen >= PLAYBACK_KEYS_PANEL_SESSIONS) return;
    void input.container.config.update({ playbackKeysSessionsSeen: seen + 1 });
  }, [input.container.config, playbackIsActive]);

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
  const loadingState = useMemo(() => buildPlaybackRootLoadingShellState(statsInput), [statsInput]);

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
        ? `♥ Favourited ${favoriteTitle.title}.`
        : `Removed ${favoriteTitle.title} from favourites.`,
    });
  }, [favoriteTitle, input.container]);

  return (
    <LoadingShell
      key={`playback-ep-${state.currentTitle?.id ?? "none"}:${state.currentEpisode?.season ?? 0}:${state.currentEpisode?.episode ?? 0}`}
      state={loadingState}
      onCancel={handlers.onCancel}
      onStop={handlers.onStop}
      onNext={canGoNext ? handlers.onNext : undefined}
      onPrevious={canGoPrevious ? handlers.onPrevious : undefined}
      onRecover={handlers.onRecover}
      onFallback={handlers.onFallback}
      onPickStreams={handlers.onPickStreams}
      onPickEpisode={state.currentTitle?.type === "series" ? handlers.onPickEpisode : undefined}
      onReloadSubtitles={handlers.onReloadSubtitles}
      onSkipSegment={handlers.onSkipSegment}
      onToggleAutoplay={canToggleAutoplay ? handlers.onToggleAutoplay : undefined}
      onToggleAutoskip={handlers.onToggleAutoskip}
      onStopAfterCurrent={canStopAfterCurrent ? handlers.onStopAfterCurrent : undefined}
      onPickSource={handlers.onPickSource}
      onPickQuality={handlers.onPickQuality}
      onReturnToSearch={handlers.onReturnToSearch}
      onToggleFavorite={favoriteTitle ? toggleFavorite : undefined}
      isFavorite={favoriteTitle ? isFavorite : undefined}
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
  return state.currentEpisode && showsEpisodeLabel(state.currentTitle)
    ? `S${String(state.currentEpisode.season).padStart(2, "0")}E${String(
        state.currentEpisode.episode,
      ).padStart(2, "0")}`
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
  usePosterSurfaceBoundaryCleanup(true);
  useEffect(preloadTracksPanelModules, []);
  const playbackViewport = useDebouncedViewportPolicy("playback");
  // `PlaybackShellState` carries no title id, so the session is the authority
  // for which title just finished.
  const finishedTitleId = useSessionSelector(
    container.stateManager,
    (session) => session.currentTitle?.id ?? null,
    (left, right) => left === right,
  );
  const postPlayIsFavorite = finishedTitleId
    ? container.listService.isInFavorites(finishedTitleId)
    : false;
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
    .join("  ·  ");
  const recommendations = state.recommendationRailItems ?? [];
  const [liveRecommendations, setLiveRecommendations] =
    useState<readonly PlaybackRecommendationRailItem[]>(recommendations);

  useEffect(() => {
    setLiveRecommendations(state.recommendationRailItems ?? []);
  }, [state.recommendationRailItems]);

  useEffect(() => {
    if (!recommendationRail || !state.postPlayState) return undefined;
    const syncFromRail = () => {
      const loaded = recommendationRail.loadedItems;
      if (loaded && loaded.length > 0) {
        setLiveRecommendations(postPlaybackRecommendationItemsToRailItems(loaded));
      }
    };
    syncFromRail();
    return recommendationRail.subscribe(syncFromRail);
  }, [recommendationRail, state.postPlayState]);

  const activeRecommendations = state.postPlayState ? liveRecommendations : recommendations;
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
    watchedEpisodes: state.watchedEpisodes,
    currentSeason: state.currentSeason ?? state.season,
    titleDetail: state.titleDetail,
    autoplayPaused: state.autoplayPaused,
    autoskipPaused: state.autoskipPaused,
    stopAfterCurrent: state.stopAfterCurrent,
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

  const runSelectedPostPlayAction = useCallback(() => {
    const action = postPlayView.actions[selectedActionIndex];
    if (!action) return;
    const resolved = resolvePostPlayMenuAction(action);
    if (resolved) {
      resolvePostPlayAction(resolved);
    }
  }, [resolvePostPlayAction, postPlayView.actions, selectedActionIndex]);

  return (
    <ShellFrame
      eyebrow={APP_LABEL}
      title={state.title}
      subtitle={contextStrip}
      contentOnlyChrome
      status={state.status}
      footerTask="Post-play"
      footerActions={footerActions}
      footerMode="minimal"
      commands={commands}
      inputLocked={overlayBlocksInput}
      localTitles={() => collectLocalTitleEntries(container)}
      onTitlePick={(entry) => pickPaletteTitle(container, entry)}
      escapeAction="back-to-results"
      onUnhandledInput={(input, key) => {
        if (key.upArrow || input === "k") {
          setSelectedActionIndex((index) => Math.max(0, index - 1));
          return;
        }
        if (key.downArrow || input === "j") {
          setSelectedActionIndex((index) =>
            Math.min(Math.max(0, postPlayView.actions.length - 1), index + 1),
          );
          return;
        }
        // `z` pops the live undo entry — queue/watchlist actions fired from
        // post-play are journaled, so the strip's undo works here too.
        if (input === "z" && !key.ctrl && !key.meta && container.sessionUndo?.hasLiveUndo()) {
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
          runSelectedPostPlayAction();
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
          message="Resize terminal for post-play controls"
        />
      ) : (
        <PostPlayShell
          isFavorite={postPlayIsFavorite}
          title={state.title}
          episodeLabel={state.episodeLabel ?? ""}
          nextEpisodeLabel={state.nextEpisodeLabel}
          previousEpisodeLabel={state.previousEpisodeLabel}
          queueNextLabel={state.queueNextLabel}
          queueNextEntryId={state.queueNextEntryId}
          resumeLabel={state.resumeLabel}
          resumePositionSeconds={state.resumePositionSeconds}
          episodeDurationSeconds={state.episodeDurationSeconds}
          postPlayState={postPlayState}
          recommendations={activeRecommendations}
          totalEpisodes={state.totalEpisodes}
          watchedEpisodes={state.watchedEpisodes}
          currentSeason={state.currentSeason ?? state.season}
          currentEpisode={state.currentEpisode ?? state.episode}
          contentKind={state.contentKind}
          titleType={state.titleType}
          videoMeta={state.videoMeta}
          posterUrl={state.posterUrl}
          nextEpisodeThumbUrl={state.nextEpisodeThumbUrl}
          previousEpisodeThumbUrl={state.previousEpisodeThumbUrl}
          titleDetail={state.titleDetail}
          autoplayPaused={state.autoplayPaused}
          autoskipPaused={state.autoskipPaused}
          stopAfterCurrent={state.stopAfterCurrent}
          selectedActionIndex={selectedActionIndex}
          watchTimeSummary={watchTimeSummary ?? undefined}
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
