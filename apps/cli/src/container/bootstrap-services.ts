import { existsSync } from "node:fs";
import { join } from "node:path";

import { continueLastQueue } from "@/domain/queue/restore-queue-session";
import { ActivePlaybackCheckpoint } from "@/services/continuation/active-playback-checkpoint";
import { createSessionSleepTimer } from "@/services/playback/session-sleep-timer";
import {
  createSessionWatchTogether,
  type SessionDeps as TogetherDeps,
} from "@/services/together/session-watch-together";
import { limitHlsMasterQuality } from "@kunai/providers";
import { findYoutubeMediaAddresses } from "@kunai/providers/youtube";
import { getKunaiPaths, type DownloadJobRecord } from "@kunai/storage";

import { setCompanionPreferenceSource } from "../app-shell/companion-policy";
import { isInteractiveShellMounted } from "../app-shell/interactive-shell-state";
import { setPlainModePreferenceSource } from "../app-shell/plain-mode";
import { configureSounds } from "../app-shell/sound/sounds";
import { shouldRecoverQueueOwner } from "../domain/queue/queue-owner-recovery";
import { SessionStateManagerImpl } from "../domain/session/SessionStateManager";
import { showDesktopNotice } from "../infra/os/desktop-notice";
import {
  isProcessAlive,
  normalizedHostname,
  processStartId,
} from "../infra/os/process-owner-identity";
import { whichLive } from "../infra/os/which";
import { HandoffPlayerService } from "../infra/player/handoff-player-service";
import { resolveMachinePlayerMode } from "../infra/player/installed-players";
import type { PlayerPresentationPort } from "../infra/player/player-presentation-port";
import { PlayerControlServiceImpl } from "../infra/player/PlayerControlServiceImpl";
import { PlayerServiceImpl } from "../infra/player/PlayerServiceImpl";
import { VlcPlayerService } from "../infra/player/vlc/vlc-player-service";
import { WorkControlServiceImpl } from "../infra/work/WorkControlServiceImpl";
import { filePingLog, pingLogPath } from "../services/analytics/ping-log";
import {
  resolveAnalyticsEndpoint,
  UsageAnalyticsService,
} from "../services/analytics/usage-analytics-service";
import { AttentionRefreshWorker } from "../services/attention/AttentionRefreshWorker";
import { createProviderAvailabilityRefresh } from "../services/attention/provider-availability-refresh";
import { BackgroundWorkScheduler } from "../services/background/BackgroundWorkScheduler";
import { fetchArmIdGraph } from "../services/catalog/arm-client";
import { CatalogIdentityService } from "../services/catalog/CatalogIdentityService";
import { createCatalogScheduleService } from "../services/catalog/CatalogScheduleService";
import { createEpisodeMarksService } from "../services/catalog/create-episode-marks-service";
import { ResultEnrichmentService } from "../services/catalog/ResultEnrichmentService";
import { TimelineService } from "../services/catalog/TimelineService";
import { bindTitleDetailCrosswalk, fetchTitleDetail } from "../services/catalog/TitleDetailService";
import { ContinuationProjectionService } from "../services/continuation/ContinuationProjectionService";
import { ContinueWatchingService } from "../services/continuation/ContinueWatchingService";
import { DownloadService } from "../services/download/DownloadService";
import { createHistoryMetadataResolver } from "../services/history-metadata/create-history-metadata-resolver";
import { HistoryMetadataHealer } from "../services/history-metadata/HistoryMetadataHealer";
import { Connectivity } from "../services/network/Connectivity";
import { isMachineOffline } from "../services/network/machine-offline";
import { DesktopNotices } from "../services/notifications/desktop-notices";
import { noticeKey } from "../services/notifications/NotificationEngine";
import { NotificationService } from "../services/notifications/NotificationService";
import { OfflineTitleIdentityService } from "../services/offline/offline-title-identity";
import { OfflineAssetService } from "../services/offline/OfflineAssetService";
import { OfflineLibraryService } from "../services/offline/OfflineLibraryService";
import { OfflineMaintenanceService } from "../services/offline/OfflineMaintenanceService";
import { OfflineRunwayService } from "../services/offline/OfflineRunwayService";
import { DurablePlaylistService } from "../services/playlists/DurablePlaylistService";
import { PresenceServiceImpl } from "../services/presence/PresenceServiceImpl";
import { RecommendationServiceImpl } from "../services/recommendations/RecommendationServiceImpl";
import { loadCatalogProgress } from "../services/release-reconciliation/catalog-progress";
import { ReleaseProgressWriter } from "../services/release-reconciliation/ReleaseProgressWriter";
import { ReleaseReconciliationService } from "../services/release-reconciliation/ReleaseReconciliationService";
import { SEARCH_SERVICE_DEFINITIONS } from "../services/search/definitions";
import { SearchRegistryImpl } from "../services/search/SearchRegistry";
import { searchTitles } from "../services/search/SearchRoutingService";
import { SessionUndoService } from "../services/session-undo/session-undo-service";
import { BinaryAutoUpdater } from "../services/update/BinaryAutoUpdater";
import { readInstallManifest } from "../services/update/install-manifest";
import { detectInstallMethod } from "../services/update/install-method";
import { resolveLatestVersion } from "../services/update/resolve-latest-version";
import { UpdateService } from "../services/update/UpdateService";
import type { PersistenceBootstrap } from "./bootstrap-persistence";
import type { ProviderBootstrap } from "./bootstrap-providers";
import type { ContainerDisposeHandles } from "./dispose-container";
import type { Container, ContainerOptions } from "./types";

export type ServicesBootstrap = Omit<
  Container,
  | "logger"
  | "tracer"
  | "sessionId"
  | "config"
  | "engine"
  | "providerRegistry"
  | "playbackResolveWork"
  | "sourceUpdates"
  | "syncStremioAddons"
>;

export function bootstrapServices(input: {
  readonly options?: ContainerOptions;
  readonly persistence: PersistenceBootstrap;
  readonly providers: ProviderBootstrap;
  readonly disposeHandles: ContainerDisposeHandles;
  /** What watching together needs of the shell. */
  readonly together: Pick<TogetherDeps, "ask" | "open">;
}): ServicesBootstrap {
  const { options, persistence, providers, disposeHandles } = input;
  const { logger, tracer, sessionId } = persistence.core;
  const { engine: _engine, providerRegistry, playbackResolveWork } = providers;
  const {
    config,
    diagnosticsService,
    historyRepository,
    historyTitleAliases,
    playbackEventRepository,
    downloadJobs,
    offlineAssets,
    offlineTitlePolicies,
    offlineMaintenanceJobs,
    listRepository,
    queueRepository,
    notificationRepository,
    followedTitleRepository,
    playlistsRepository,
    featureFlags,
    providerHealth,
    endpointHealth,
    titleProviderHealth,
    recommendationCache,
    scheduleCache,
    releaseProgressCache,
    calendarArchive,
    storage,
    configStore,
    cacheStore,
    diagnosticsStore,
    storageMaintenance,
    sourceInventory,
    resolveTraceSink,
    episodePlaybackSelection,
    titlePlaybackSource,
    listService,
    queueService,
    statsService,
    statsFormatter,
    syncTokenStore,
    syncService,
    syncReconciliationRepository,
    syncAuthAvailability,
    debugTracePath,
    debugSessionInstructions,
  } = persistence;

  const stateManager = new SessionStateManagerImpl({ logger });
  const playerMode =
    options?.playerMode ?? resolveMachinePlayerMode(options?.playerChoice ?? "auto");
  const playerControl = new PlayerControlServiceImpl({ logger, diagnostics: diagnosticsService });
  const workControl = new WorkControlServiceImpl({ logger, diagnostics: diagnosticsService });
  const sleepTimer = createSessionSleepTimer({ stateManager, playerControl, workControl });
  const watchTogether = createSessionWatchTogether({
    stateManager,
    playerControl,
    config,
    logger,
    supported: playerMode.kind !== "android-handoff",
    ...input.together,
  });
  const playerPresentation: PlayerPresentationPort = {
    isInteractiveShellMounted,
  };
  const createMpvPlayer = () =>
    new PlayerServiceImpl({
      logger,
      tracer,
      diagnostics: diagnosticsService,
      playerControl,
      config,
      mpv: options?.mpv,
      presentation: playerPresentation,
      limitPlaylistQuality: limitHlsMasterQuality,
    });
  const player =
    playerMode.kind === "android-handoff"
      ? new HandoffPlayerService({ target: playerMode.target })
      : playerMode.kind === "managed-vlc"
        ? new VlcPlayerService({
            playerControl,
            findYoutubeMedia: findYoutubeMediaAddresses,
            mpv: createMpvPlayer,
          })
        : createMpvPlayer();
  const presence = new PresenceServiceImpl({ config, diagnostics: diagnosticsService });

  const offlineTitleIdentity = new OfflineTitleIdentityService(historyTitleAliases, offlineAssets);
  const offlineAssetService = new OfflineAssetService(offlineAssets, offlineTitleIdentity);
  // The companion reads her stored preference through this source, so `/pet`
  // and the settings row take effect on the next render — no restart, and no
  // separate state to drift out of sync with config.json.
  setCompanionPreferenceSource(() => config.companionPet);
  setPlainModePreferenceSource(() => config.plainMode);
  configureSounds({ on: () => config.sounds, directory: join(getKunaiPaths().cacheDir, "sounds") });
  const connectivity = new Connectivity(() => config.offlineMode);
  const desktopNotices = new DesktopNotices({
    enabled: () => config.desktopNotifications,
    downloadsRunning: () => downloadService.hasActiveJobs(),
    show: (notice) => void showDesktopNotice(notice),
  });
  const notificationService = new NotificationService({
    repo: notificationRepository,
    getMutedTitleIds: () =>
      new Set(followedTitleRepository.listByPreference("muted").map((item) => item.titleId)),
    derivationFlags: {
      newEpisodeProjection: featureFlags.newEpisodeProjection,
    },
    onNew: (records) => {
      logger.debug("notices.new", { keys: records.map((record) => record.dedupKey) });
      desktopNotices.add(records);
    },
  });

  const downloadNoticeKey = (
    kind: "download-complete" | "download-failed",
    job: DownloadJobRecord,
  ): string =>
    noticeKey(kind, job.titleId, {
      season: job.mediaKind === "anime" ? undefined : job.season,
      episode: job.episode,
    });
  const downloadService = new DownloadService({
    repo: downloadJobs,
    titleAliases: historyTitleAliases,
    config,
    logger,
    isOnline: () => connectivity.isOnline(),
    isMachineOffline: () => isMachineOffline(),
    ytDlpAvailable: options?.capabilitySnapshot?.ytDlp ?? false,
    ffprobeAvailable: Boolean(whichLive("ffprobe")),
    diagnostics: diagnosticsService,
    onCompletedArtifact: (job) => {
      const asset = offlineAssetService.adoptCompletedJob(job);
      notificationService.remove(downloadNoticeKey("download-failed", job));
      if (asset?.state !== "ready") return;
      notificationService.recordSignals(
        [
          {
            type: "download-complete",
            titleId: asset.titleId,
            mediaKind: asset.mediaKind,
            contentType: job.contentType,
            title: asset.titleName,
            // Anime jobs store the absolute number in `episode` (see
            // offline-sync-policy); the launch intent needs it back as
            // absoluteEpisode or the anime lane resolves the wrong episode.
            season: job.mediaKind === "anime" ? undefined : asset.season,
            episode: job.mediaKind === "anime" ? undefined : asset.episode,
            absoluteEpisode: job.mediaKind === "anime" ? asset.episode : undefined,
            externalIds: job.externalIds,
          },
        ],
        asset.updatedAt,
      );
    },
    onTerminalFailure: (job, error) => {
      // It was tried again since the last notice, so this is news once more.
      notificationService.remove(downloadNoticeKey("download-failed", job));
      notificationService.recordSignals([
        {
          type: "download-failed",
          downloadJobId: job.id,
          titleId: job.titleId,
          mediaKind: job.mediaKind,
          contentType: job.contentType,
          title: job.titleName,
          season: job.mediaKind === "anime" ? undefined : job.season,
          episode: job.mediaKind === "anime" ? undefined : job.episode,
          absoluteEpisode: job.mediaKind === "anime" ? job.episode : undefined,
          externalIds: job.externalIds,
          error,
        },
      ]);
    },
    resolveDownloadStream: async (intent) => {
      const controller = new AbortController();
      disposeHandles.downloadResolveAbort = controller;
      try {
        const result = await playbackResolveWork.resolve(
          {
            title: intent.title,
            episode: intent.episode ?? { season: 1, episode: 1 },
            mode: intent.mode,
            providerId: intent.providerId,
            audioPreference: intent.audioPreference,
            subtitlePreference: intent.subtitlePreference,
            qualityPreference: intent.qualityPreference,
            startupPriority: "quality-first",
            selectedSourceId: intent.selectedSourceId,
            selectedStreamId: intent.selectedStreamId,
            favoriteSourceNames: config.favoriteSources,
            recoveryMode: config.recoveryMode,
            signal: controller.signal,
          },
          { intentKind: "download", budgetLane: "background" },
        );
        if (!result.stream) return null;
        const resolvedStreamId = result.stream.providerResolveResult?.selectedStreamId;
        const resolvedSourceId = result.stream.providerResolveResult?.streams.find(
          (candidate) => candidate.id === resolvedStreamId,
        )?.sourceId;
        return {
          stream: result.stream,
          providerId: result.providerId,
          selectionChanged:
            result.providerId !== intent.providerId ||
            (Boolean(intent.selectedStreamId) && resolvedStreamId !== intent.selectedStreamId) ||
            (Boolean(intent.selectedSourceId) && resolvedSourceId !== intent.selectedSourceId),
        };
      } finally {
        if (disposeHandles.downloadResolveAbort === controller) {
          disposeHandles.downloadResolveAbort = null;
        }
      }
    },
  });
  let downloadsWereOnline = connectivity.isOnline();
  connectivity.subscribe(() => {
    const online = connectivity.isOnline();
    if (online && !downloadsWereOnline) downloadService.kickQueue("online-resume");
    downloadsWereOnline = online;
  });

  const offlineLibraryService = new OfflineLibraryService({
    downloadService,
    historyRepository,
    offlineAssetService,
  });
  // Repairs libraries damaged before job and asset deletion shared a transaction.
  // Ownerless assets still read `ready`, so the library advertises titles it
  // cannot play, and nothing job-driven can reach them. No-op once healthy.
  const purgedOrphanCount = offlineAssetService.purgeOrphanedAssets();
  if (purgedOrphanCount > 0) {
    diagnosticsService.record({
      category: "offline",
      operation: "offline.assets.purge-orphans",
      message: `Removed ${purgedOrphanCount} offline ${purgedOrphanCount === 1 ? "asset" : "assets"} whose download job no longer exists`,
      context: { purgedOrphanCount },
    });
  }
  const offlineMaintenanceService = new OfflineMaintenanceService({
    jobs: offlineMaintenanceJobs,
    assets: offlineAssetService,
    diagnostics: diagnosticsService,
  });
  const startupAt = new Date().toISOString();
  const ownerHostname = normalizedHostname();
  const ownStartId = processStartId(process.pid);
  // Probe each distinct owner once, within one shared native-probe budget.
  const ownerProbeDeadline = Date.now() + 2_000;
  const ownerStarts = new Map<number, string | null>();
  const readOwnerStart = (pid: number): string | null => {
    if (!ownerStarts.has(pid)) {
      ownerStarts.set(pid, processStartId(pid, Math.max(0, ownerProbeDeadline - Date.now())));
    }
    return ownerStarts.get(pid) ?? null;
  };
  for (const session of queueRepository.listActiveQueueSessionsWithPendingWork(sessionId)) {
    if (
      !shouldRecoverQueueOwner({
        session,
        hostname: ownerHostname,
        now: Date.parse(startupAt),
        isAlive: isProcessAlive,
        processStartId: readOwnerStart,
      })
    )
      continue;
    queueRepository.markQueueSessionRecoverable(session.id, startupAt, {
      ownerPid: session.ownerPid ?? null,
      ownerHostname: session.ownerHostname ?? null,
      ownerProcessStartId: session.ownerProcessStartId ?? null,
      activityAt: session.lastActivityAt ?? session.updatedAt,
    });
  }
  queueRepository.createQueueSession({
    id: sessionId,
    status: "active",
    createdAt: startupAt,
    updatedAt: startupAt,
    lastActivityAt: startupAt,
    ownerPid: process.pid,
    ownerHostname,
    ownerProcessStartId: ownStartId ?? undefined,
  });
  // Older versions kept a notice about this instead of doing it.
  notificationService.deleteByKind("queue-recovery");
  if (featureFlags.queueRecovery) {
    const continued = continueLastQueue(
      { queue: queueService, readHistory: () => historyRepository.listLatestByTitle() },
      Date.parse(startupAt),
    );
    if (continued.restoredCount > 0) {
      logger.info("Queue continued from the last run", { count: continued.restoredCount });
    }
  }
  const continuationProjectionService = new ContinuationProjectionService();
  const continueWatchingService = new ContinueWatchingService(historyRepository);
  const attentionRefreshWorker = new AttentionRefreshWorker({
    flags: featureFlags,
    diagnostics: diagnosticsService,
    refreshAvailability: featureFlags.providerAvailabilitySync
      ? createProviderAvailabilityRefresh({
          playbackResolveWork,
          releaseProgressCache,
          historyRepository,
          diagnostics: diagnosticsService,
          getMode: () => stateManager.getState().mode,
          getProviderId: () => stateManager.getState().provider,
          getAudioPreference: () =>
            stateManager.getState().mode === "anime"
              ? stateManager.getState().animeLanguageProfile.audio
              : stateManager.getState().seriesLanguageProfile.audio,
          getSubtitlePreference: () =>
            stateManager.getState().mode === "anime"
              ? stateManager.getState().animeLanguageProfile.subtitle
              : stateManager.getState().seriesLanguageProfile.subtitle,
        })
      : undefined,
  });
  const backgroundWorkScheduler = new BackgroundWorkScheduler({
    maxConcurrent: 2,
    diagnostics: diagnosticsService,
  });
  const durablePlaylistService = new DurablePlaylistService(playlistsRepository);
  const searchRegistry = new SearchRegistryImpl({ logger, tracer }, [
    ...(options?.searchServiceDefinitions ?? SEARCH_SERVICE_DEFINITIONS),
  ]);
  const shellChrome = options?.shellChrome ?? "default";
  const capabilitySnapshot = options?.capabilitySnapshot ?? null;
  const recommendationService = new RecommendationServiceImpl(recommendationCache);
  const catalogScheduleService = createCatalogScheduleService(scheduleCache);
  const releaseProgressWriter = new ReleaseProgressWriter(releaseProgressCache);
  const releaseReconciliationService = new ReleaseReconciliationService({
    repository: releaseProgressCache,
    writer: releaseProgressWriter,
    loadProgress: (candidates, signal) =>
      loadCatalogProgress(catalogScheduleService, candidates, signal),
  });
  const offlineRunwayService = new OfflineRunwayService({
    policies: offlineTitlePolicies,
    assets: offlineAssetService,
    historyRepository,
    releaseProgressCache,
    downloadService,
    scheduler: backgroundWorkScheduler,
    diagnostics: diagnosticsService,
    isPowerSaver: () => config.powerSaverMode,
  });
  const activePlaybackCheckpoint = new ActivePlaybackCheckpoint();
  const timelineService = new TimelineService(catalogScheduleService);
  const resultEnrichmentService = new ResultEnrichmentService({
    historyRepository,
    offlineLibraryService,
    continueWatchingService,
    getCachedNextRelease: (result) =>
      result.id.startsWith("anilist:")
        ? catalogScheduleService.peekNextRelease("anilist", result.id)
        : null,
    ttlMs: 5 * 60 * 1000,
  });
  const catalogIdentityService = new CatalogIdentityService({
    arm: { fetchIds: fetchArmIdGraph },
    cache: persistence.catalogCrosswalk,
  });
  const episodeMarks = createEpisodeMarksService(recommendationCache);
  // Let title-detail resolution reuse the cached AniList->TMDB mapping instead
  // of inferring a catalog from the id's shape. High confidence only: a wrong
  // TMDB id renders an unrelated title, which is strictly worse than resolving
  // AniList-only detail.
  bindTitleDetailCrosswalk((anilistId) => {
    const graph = persistence.catalogCrosswalk.get("anilist", anilistId);
    return graph?.confidence === "high" && graph.tmdbId ? { tmdbId: graph.tmdbId } : undefined;
  });
  const historyCatalogEpisodeCounts = new Map<string, number>();
  const historyMetadataHealer = new HistoryMetadataHealer({
    repo: historyRepository,
    resolver: createHistoryMetadataResolver({
      search: async (title, mediaKind) => {
        const mode = mediaKind === "anime" ? "anime" : mediaKind === "video" ? "youtube" : "series";
        try {
          const { results } = await searchTitles(title, {
            mode,
            providerId:
              mode === "anime"
                ? config.animeProvider
                : mode === "youtube"
                  ? config.youtubeProvider
                  : config.provider,
            animeLanguageProfile: config.animeLanguageProfile,
            youtubeLanguageProfile: config.youtubeLanguageProfile,
            searchRegistry,
            providerRegistry,
            enrichAnimeMetadata: false,
          });
          return results;
        } catch (error) {
          logger.warn("History metadata search failed", { title, error });
          return [];
        }
      },
      // Rows whose stored title is a stand-in for their id ("TMDB 438631") are
      // unfindable by search — the query would be the placeholder itself. The id
      // addresses the catalog entry directly, so repair those by lookup.
      fetchDetail: async (titleId, mediaKind, signal) => {
        try {
          return await fetchTitleDetail(
            titleId,
            mediaKind === "movie" ? "movie" : "series",
            signal,
            {
              isAnime: mediaKind === "anime",
            },
          );
        } catch (error) {
          logger.warn("History metadata detail lookup failed", { titleId, error });
          return null;
        }
      },
    }),
    onHealError: (titleId, error) =>
      logger.warn("History metadata heal failed", { titleId, error }),
  });
  const detectedInstall = detectInstallMethod({
    cwd: process.cwd(),
    entrypoint: process.argv[1],
    fileExists: existsSync,
  });
  const updateService = new UpdateService({
    config,
    diagnostics: diagnosticsService,
    currentVersion: options?.appVersion ?? "0.0.0",
    installMethod: detectedInstall,
    fetchLatestVersion: async () => {
      const manifest = await readInstallManifest();
      const channel = manifest?.method ?? detectedInstall.kind;
      const version = await resolveLatestVersion(channel);
      if (!version) throw new Error("the release list did not answer");
      return version;
    },
  });
  const binaryAutoUpdater = new BinaryAutoUpdater({
    config,
    diagnostics: diagnosticsService,
    currentVersion: options?.appVersion ?? "0.0.0",
  });
  const usageAnalytics = new UsageAnalyticsService({
    config,
    currentVersion: options?.appVersion ?? "0.0.0",
    endpoint: resolveAnalyticsEndpoint(process.env, config.getRaw().analyticsEndpoint),
    pingLog: filePingLog(pingLogPath(persistence.paths.dataDir)),
  });

  return {
    dataDir: persistence.paths.dataDir,
    player,
    playerControl,
    workControl,
    sleepTimer,
    watchTogether,
    storage,
    historyRepository,
    playbackEventRepository,
    configStore,
    cacheStore,
    dataDb: persistence.dataDb,
    cacheDb: persistence.cacheDb,
    diagnosticsStore,
    diagnosticsService,
    storageMaintenance,
    sourceInventory,
    resolveTraceSink,
    episodePlaybackSelection,
    titlePlaybackSource,
    featureFlags,
    providerHealth,
    endpointHealth,
    titleProviderHealth,
    downloadService,
    offlineAssetService,
    offlineTitleIdentity,
    offlineTitlePolicies,
    offlineMaintenanceJobs,
    offlineLibraryService,
    offlineMaintenanceService,
    offlineRunwayService,
    notificationService,
    connectivity,
    presence,
    stateManager,
    recommendationService,
    catalogScheduleService,
    releaseProgressCache,
    releaseProgressWriter,
    calendarArchive,
    releaseReconciliationService,
    timelineService,
    resultEnrichmentService,
    catalogIdentityService,
    episodeMarks,
    historyMetadataHealer,
    historyCatalogEpisodeCounts,
    updateService,
    binaryAutoUpdater,
    usageAnalytics,
    listRepository,
    queueRepository,
    notificationRepository,
    followedTitleRepository,
    playlistsRepository,
    durablePlaylistService,
    listService,
    queueService,
    sessionUndo: new SessionUndoService({
      queueRepository,
      queueSessionId: sessionId,
      listRepository,
      followedTitleRepository,
      historyRepository,
    }),
    statsService,
    statsFormatter,
    syncTokenStore,
    syncService,
    syncReconciliationRepository,
    syncAuthAvailability,
    continuationProjectionService,
    continueWatchingService,
    attentionRefreshWorker,
    backgroundWorkScheduler,
    activePlaybackCheckpoint,
    searchRegistry,
    shellChrome,
    capabilitySnapshot,
    playerMode,
    debugTracePath,
    debugSessionInstructions,
  };
}
