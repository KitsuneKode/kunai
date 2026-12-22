import { existsSync } from "node:fs";

import {
  buildPickerActionContext,
  chooseFromListShell,
  type ListShellActionContext,
} from "@/app-shell/pickers";

export { buildPickerActionContext };
import { companionFallbackGlyph, companionToggleable } from "@/app-shell/companion-policy";
import { shellFeedbackTimers } from "@/app-shell/dismiss-timer-registry";
import { exportLocalSupportBundle } from "@/app-shell/export-local-support-bundle";
import {
  buildExternalOpenFallback,
  formatExternalOpenFallbackNote,
  noteForExternalOpenFailure,
} from "@/app-shell/external-open-fallback";
import {
  cancelRootLibraryPlaybackLaunch,
  waitForRootLibraryPlaybackLaunch,
} from "@/app-shell/root-library-playback-bridge";
import { openDiagnosticsOverlay, openRootOwnedOverlay } from "@/app-shell/root-overlay-bridge";
import {
  alignSessionToShareTarget,
  noteShareTarget,
} from "@/app/bootstrap/apply-resolved-share-target";
import { resolveShareTarget } from "@/app/bootstrap/resolve-share-target";
import { titleInfoFromSearchResult } from "@/app/bootstrap/title-info";
import { mapAnimeDiscoveryResultToProviderNative } from "@/app/discover/anime-provider-mapping";
import { chooseSearchResultTitle } from "@/app/search/browse-option-mappers";
import type { Container } from "@/container";
import { isTitleLevelContent } from "@/domain/media/content-kind";
import { presentMedia } from "@/domain/media/media-presentation";
import { isPlaybackSessionActive } from "@/domain/session/SessionState";
import { parsePlaybackTargetRef } from "@/domain/share/playback-target-ref";
import type { EpisodeInfo as PlaybackEpisodeInfo, SearchResult, TitleInfo } from "@/domain/types";
import { readClipboard } from "@/infra/clipboard";
import { openExternalUrlAndWait, defaultKunaiDocsUrl } from "@/infra/shell/open-external-url";
import {
  buildDiagnosticEvent,
  buildDownloadDiagnosticEvent,
  buildUiDiagnosticEvent,
} from "@/services/diagnostics/diagnostic-event-helpers";
import { buildIssueReportDraft } from "@/services/diagnostics/IssueReportBuilder";
import { downloadJobShellMode } from "@/services/download/download-job-mode";
import { resolveDownloadQualityCeiling } from "@/services/download/download-quality-policy";
import { DownloadEnqueueRejectedError } from "@/services/download/DownloadService";
import {
  createContainerMediaActionRouter,
  markMediaItemWatched,
  markSeasonThroughMediaItemWatched,
  mirrorListMembershipChange,
} from "@/services/media-actions/create-container-media-action-router";
import type { DownloadJobRecord } from "@/services/storage/storage-read-models";

import { cancelRootOverlay } from "../cancel-root-overlay";
import type { ShellAction } from "../types";
import { openMachineCheck } from "./first-run";
import {
  handleForgetTitleProviderPreference,
  handleProvidersHub,
  handleResetProviderHealth,
} from "./provider-workflows";
import {
  handlePlaylistAdd,
  handleQueueSeason,
  resolveCurrentMediaKind,
  resolveSeasonEpisodesForQueue,
} from "./queue-workflows";
import { resolveQuit } from "./quit-workflow";
import { shareTarget } from "./share-workflow";
import {
  handleSync,
  handleSyncConnectAniList,
  handleSyncConnectTmdb,
  handleSyncDisconnect,
} from "./sync-workflows";

export function waitForOverlayClose(
  stateManager: import("@/domain/session/SessionStateManager").SessionStateManager,
  overlayType: string,
): Promise<void> {
  return new Promise<void>((resolve) => {
    const unsubscribe = stateManager.subscribe((state) => {
      const top = state.activeModals.at(-1);
      if (!top || top.type !== overlayType) {
        unsubscribe();
        resolve();
      }
    });
  });
}

export async function queueMoreOfflineTitleEpisodes(
  container: Container,
  first: DownloadJobRecord,
  contentType: DownloadJobRecord["contentType"],
  actionContext?: ListShellActionContext,
): Promise<void> {
  const provider = container.providerRegistry.get(first.providerId);
  container.stateManager.dispatch({
    type: "SET_MODE",
    mode: downloadJobShellMode(first),
    provider: provider?.metadata.id ?? first.providerId,
  });

  const title: TitleInfo = {
    id: first.titleId,
    type: isTitleLevelContent(first.mediaKind, contentType) ? "movie" : "series",
    name: first.titleName,
    posterUrl: first.posterUrl,
    isAnime: first.mediaKind === "anime",
  };
  const { DownloadOnlyPhase } = await import("@/app/playback/DownloadOnlyPhase");
  const result = await new DownloadOnlyPhase().execute(
    { title },
    { container, signal: new AbortController().signal },
  );
  container.diagnosticsService.record(
    buildDownloadDiagnosticEvent({
      operation: "download.offline-more.completed",
      status: result.status === "success" ? "succeeded" : "failed",
      severity: result.status === "success" ? "healthy" : "recoverable",
      recommendedAction: result.status === "success" ? "none" : "retry-download",
      message: "Offline title download-more action completed",
      titleId: first.titleId,
      providerId: first.providerId,
      context: {
        titleId: first.titleId,
        provider: first.providerId,
        result: result.status === "success" ? result.value : result.status,
        task: actionContext?.taskLabel,
      },
    }),
  );
}

async function openStaticInfoShell({
  title,
  subtitle,
  lines,
}: {
  title: string;
  subtitle: string;
  lines: readonly { label: string; detail?: string }[];
}): Promise<void> {
  await chooseFromListShell({
    title,
    subtitle,
    options: [
      ...lines.map((line, index) => ({
        value: index,
        label: line.label,
        detail: line.detail,
      })),
      { value: -1, label: "Back" },
    ],
  });
}

async function openIssueUrl(
  container: Container,
  url = "https://github.com/kitsunekode/kunai/issues/new/choose",
  options?: { readonly bundlePath?: string },
): Promise<void> {
  const result = await openExternalUrlAndWait(url);
  if (result.ok) return;
  const fallback = buildExternalOpenFallback({
    result,
    bundlePath: options?.bundlePath,
  });
  container.stateManager.dispatch({
    type: "SET_PLAYBACK_FEEDBACK",
    note: formatExternalOpenFallbackNote(fallback),
  });
  await openStaticInfoShell({
    title: "Could not open GitHub",
    subtitle: fallback.explanation,
    lines: fallback.copyTargets.map((target, index) => ({
      label: index === 0 ? "Issue URL (copy)" : "Diagnostics bundle (copy)",
      detail: target,
    })),
  });
}

async function openDocsUrl(container: Container, url = defaultKunaiDocsUrl()): Promise<void> {
  const result = await openExternalUrlAndWait(url);
  if (result.ok) return;
  container.stateManager.dispatch({
    type: "SET_PLAYBACK_FEEDBACK",
    note: noteForExternalOpenFailure(result),
  });
}

export type ShellWorkflowResult =
  | "handled"
  | "quit"
  | "unhandled"
  | {
      type: "history-entry";
      title: TitleInfo;
      episode?: PlaybackEpisodeInfo;
      startSeconds?: number;
    };

type ActionHandler = (container: Container) => Promise<ShellWorkflowResult>;

async function handleTitleControlMenu(container: Container): Promise<"handled"> {
  const state = container.stateManager.getState();
  // An active session — including paused — keeps the title-control playback
  // route. Only a session that does not exist falls through to library/browse.
  const surface = isPlaybackSessionActive(state.playbackStatus)
    ? "playing"
    : state.activeModals.some((overlay) => overlay.type === "library")
      ? "library"
      : "browse";
  const { openTitleControlMenu } =
    await import("@/app-shell/title-control/open-title-control-menu");
  await openTitleControlMenu(container, surface);
  return "handled";
}

const actionHandlers: Record<string, ActionHandler | undefined> = {
  quit: (c) => resolveQuit(c),
  continue: (c) => handleContinue(c),
  history: (c) => handleHistory(c),
  download: (c) => {
    void downloadSelectedResult(c);
    return Promise.resolve("handled");
  },
  downloads: (c) => handleLibraryOverlay(c, "queue"),
  library: (c) => handleLibraryOverlay(c, "library"),
  menu: (c) => handleTitleControlMenu(c),
  // modalPicker lists /notifications but the dispatcher's inbox route lives in
  // dispatch-palette-command — without a map entry the picker's Enter dropped
  // it. Inform-and-return overlays are the picker's contract, so this opens
  // the panel rather than the launch-capable inbox flow.
  notifications: (c) => {
    if (!c.featureFlags.attentionInbox) {
      c.stateManager.dispatch({
        type: "SET_PLAYBACK_FEEDBACK",
        note: "Attention inbox is disabled.",
      });
      return Promise.resolve("handled" as const);
    }
    c.stateManager.dispatch({ type: "OPEN_OVERLAY", overlay: { type: "notifications" } });
    return Promise.resolve("handled" as const);
  },
  help: (c) => handleStaticOverlay(c, "help"),
  // The interactive GuideShell lives on the root-overlay channel, so the
  // command resolves identically from pickers and post-play palettes too.
  guide: async (c) => {
    c.stateManager.dispatch({ type: "OPEN_OVERLAY", overlay: { type: "guide" } });
    return "handled";
  },
  docs: async (c) => {
    await openDocsUrl(c);
    return "handled";
  },
  about: (c) => handleStaticOverlay(c, "about"),
  diagnostics: (c) => handleDiagnostics(c),
  settings: (c) => handleSettings(c),
  providers: (c) => handleProvidersHub(c),
  provider: (c) => handleProvidersHub(c),
  presence: (c) => handleSettings(c),
  analytics: (c) => handleAnalytics(c),
  "analytics-show": (c) => handleAnalyticsShow(c),
  setup: async (container) => {
    await openMachineCheck(container);
    return "handled";
  },
  "clear-cache": (c) => handleClearCache(c),
  "reset-provider-health": (c) => handleResetProviderHealth(c),
  "forget-title-provider-preference": (c) => handleForgetTitleProviderPreference(c),
  "clear-history": (c) => handleClearHistory(c),
  "export-diagnostics": (c) => handleExportDiagnostics(c),
  "report-issue": (c) => handleReportIssue(c),
  update: (c) => handleUpdate(c),
  // The command existed with an availability gate but no handler — its owner is
  // the companion-pane layout preference, which nothing else toggled.
  "image-pane": async (c) => {
    c.stateManager.dispatch({ type: "TOGGLE_COMPANION_PANE" });
    return "handled";
  },
  pet: async (c) => handleCompanionToggle(c),
  "mark-anime": (c) => handleMarkKind(c, "anime"),
  "mark-series": (c) => handleMarkKind(c, "series"),
  share: (c) => handleShare(c),
  "share-qr": (c) => handleShare(c, { qr: true }),
  bookmark: (c) => handleBookmark(c),
  follow: (c) => handleAttentionPreference(c, "following"),
  unfollow: (c) => handleAttentionPreference(c, "implicit"),
  mute: (c) => handleAttentionPreference(c, "muted"),
  "mark-watched": (c) => handleMarkWatched(c),
  "mark-unwatched": (c) => handleMarkUnwatched(c),
  "mark-season-watched": (c) => handleMarkSeasonWatched(c),
  "mark-up-to-episode": (c) => handleMarkUpToEpisode(c),
  watch: (c) => handleWatch(c),
  watchlist: (c) => openListScreen(c, { type: "saved", view: "watchlist" }),
  favorites: (c) => openListScreen(c, { type: "saved", view: "favorites" }),
  playlists: (c) => openListScreen(c, { type: "queue", view: "playlists" }),
  "up-next": (c) => openListScreen(c, { type: "queue" }),
  playlist: (c) => openListScreen(c, { type: "queue", view: "playlists" }),
  "playlist-add": (c) => handlePlaylistAdd(c),
  "queue-season": (c) => handleQueueSeason(c),
  stats: (c) => handleStats(c),
  sync: (c) => handleSync(c),
  "sync-connect-anilist": (c) => handleSyncConnectAniList(c),
  "sync-connect-tmdb": (c) => handleSyncConnectTmdb(c),
  "sync-disconnect": (c) => handleSyncDisconnect(c),
  // The overlay router gates on PALETTE_WORKFLOW_ACTIONS before dispatching —
  // without a map entry here /theme listed in rootOverlay and dropped on Enter.
  theme: async (c) => {
    const { openThemePicker } = await import("./picker-workflows");
    await openThemePicker(c);
    return "handled";
  },
};

export async function handleShellAction({
  action,
  container,
}: {
  action: ShellAction;
  container: Container;
}): Promise<ShellWorkflowResult> {
  const handler = actionHandlers[action];
  if (handler) return handler(container);
  return "unhandled";
}

/**
 * Ids `handleShellAction` can actually run. The modalPicker context routes its
 * commands straight here, so coverage tests assert its listing stays inside
 * this set — the palette's "listed but dead on Enter" failure mode.
 */
export const SHELL_WORKFLOW_COMMAND_IDS: ReadonlySet<string> = new Set(Object.keys(actionHandlers));

/** Close the active overlay (or cancel a picker) before running a workflow command. */
export async function runShellWorkflowFromOverlay(
  container: Container,
  action: ShellAction,
  options: {
    readonly cancelPickerId?: string;
    readonly execute?: (
      input: Parameters<typeof handleShellAction>[0],
    ) => ReturnType<typeof handleShellAction>;
  } = {},
): Promise<ShellWorkflowResult> {
  if (options.cancelPickerId) {
    container.stateManager.dispatch({ type: "CANCEL_PICKER", id: options.cancelPickerId });
  } else {
    const topOverlay = container.stateManager.getState().activeModals.at(-1);
    if (topOverlay) {
      // cancelRootOverlay, not a bare CLOSE_TOP_OVERLAY: a queue or history
      // overlay may have a pending bridge selection (openRootQueueSelection /
      // openRootHistorySelection awaits it), and orphaning that promise parks
      // the phase loop on an inputless idle surface.
      cancelRootOverlay(topOverlay, container.stateManager);
    }
  }
  const execute = options.execute ?? handleShellAction;
  return execute({ action, container });
}

const withOverlay = async <T>(
  stateManager: import("@/domain/session/SessionStateManager").SessionStateManager,
  overlay: import("@/domain/session/SessionState").OverlayState,
  run: () => Promise<T>,
): Promise<T> => {
  stateManager.dispatch({ type: "OPEN_OVERLAY", overlay });
  try {
    return await run();
  } finally {
    const top = stateManager.getState().activeModals.at(-1);
    if (top?.type === overlay.type) {
      stateManager.dispatch({ type: "CLOSE_TOP_OVERLAY" });
    }
  }
};

/** A list plays what is picked by itself, on whatever screen is underneath. */
async function openListScreen(
  container: Container,
  overlay: Parameters<typeof openRootOwnedOverlay>[1],
): Promise<"handled"> {
  await openRootOwnedOverlay(container, overlay);
  return "handled";
}

async function handleHistory(container: Container): Promise<"handled"> {
  await openRootOwnedOverlay(container, { type: "history" });
  return "handled";
}

async function handleContinue(container: Container): Promise<"handled"> {
  await openRootOwnedOverlay(container, { type: "history", initialFilterMode: "watching" });
  return "handled";
}

async function handleLibraryOverlay(
  container: Container,
  view: "library" | "queue",
): Promise<ShellWorkflowResult> {
  const { stateManager } = container;
  const playbackLaunch = waitForRootLibraryPlaybackLaunch();
  stateManager.dispatch({ type: "OPEN_OVERLAY", overlay: { type: "library", view } });
  await waitForOverlayClose(stateManager, "library");
  cancelRootLibraryPlaybackLaunch();
  const launch = await playbackLaunch;
  if (!launch) return "handled";
  return {
    type: "history-entry",
    title: launch.title,
    ...(launch.episode ? { episode: launch.episode } : {}),
  };
}

async function handleStaticOverlay(
  container: Container,
  type: "help" | "about",
): Promise<"handled"> {
  const { stateManager } = container;
  const lines =
    type === "help"
      ? [
          { label: "/ Command bar", detail: "Open global actions from anywhere in the shell." },
          {
            label: "Esc Clear or close",
            detail: "Clear the current transient state first, then close the top overlay.",
          },
          {
            label: "Enter Search or confirm",
            detail: "Searches when the query changed, otherwise confirms the selected result.",
          },
          {
            label: "↑↓ Navigate",
            detail: "Move through visible results, episodes, and picker options.",
          },
          {
            label: "Type to filter pickers",
            detail: "Most lists narrow as you type.",
          },
          {
            label: "Ctrl+W Delete previous word",
            detail: "Supported in the browse input and picker filters.",
          },
          {
            label: "Tab Switch destination mode",
            detail: "Jump directly into the destination mode shown in the footer.",
          },
          { label: "Ctrl+T Trending", detail: "What is popular now." },
          {
            label: "Playback actions",
            detail: "Replay, pick an episode or change source when a video ends.",
          },
          {
            label: "Why commands are disabled",
            detail:
              "The footer and command palette show the reason instead of silently ignoring input.",
          },
        ]
      : [
          { label: "Version", detail: "v0.1.0" },
          { label: "Runtime", detail: `Bun ${Bun.version}  ·  Node ${process.versions.node}` },
          {
            label: "Current mode",
            detail: `${stateManager.getState().mode}  ·  Provider ${stateManager.getState().provider}`,
          },
          {
            label: "Capabilities",
            detail: container.capabilitySnapshot?.issues.length
              ? `${container.capabilitySnapshot.issues.length} degraded checks`
              : "all required available",
          },
          {
            label: "Privacy",
            detail: "Diagnostics stay local unless you explicitly export or share them.",
          },
        ];
  await withOverlay(stateManager, { type }, () =>
    openStaticInfoShell({
      title: type === "help" ? "Help" : "About",
      subtitle:
        type === "help" ? "Global commands, editing, filtering, and playback navigation" : "Kunai",
      lines,
    }),
  );
  return "handled";
}

async function handleDiagnostics(container: Container): Promise<"handled"> {
  await openDiagnosticsOverlay(container, "diagnostics-command");
  return "handled";
}

async function handleSettings(
  container: Container,
  options: { readonly initialSectionId?: string } = {},
): Promise<"handled"> {
  await openRootOwnedOverlay(container, {
    type: "settings",
    ...(options.initialSectionId ? { initialSectionId: options.initialSectionId } : {}),
  });
  return "handled";
}

/**
 * `/pet` — the in-app way back for Kanna. The toggle writes the persisted
 * `companionPet` preference; `companion-policy`'s preference source reads it
 * live, so she appears/disappears on the next render without a restart.
 */
async function handleCompanionToggle(container: Container): Promise<"handled"> {
  if (!companionToggleable()) {
    container.stateManager.dispatch({
      type: "SET_PLAYBACK_FEEDBACK",
      note: "KUNAI_PET decides this for now. Unset it to change her here.",
    });
    return "handled";
  }
  const next = container.config.companionPet === "off" ? "auto" : "off";
  await container.config.update({ companionPet: next });
  await container.config.save();
  container.stateManager.dispatch({
    type: "SET_PLAYBACK_FEEDBACK",
    note:
      next === "off"
        ? "Kanna is resting. /pet brings her back."
        : `${companionFallbackGlyph()} Kanna is back.`,
  });
  return "handled";
}

async function handleClearCache(container: Container): Promise<"handled"> {
  const state = container.stateManager.getState();
  const title = state.currentTitle;
  const episode = state.currentEpisode;
  const episodeCode =
    title && episode
      ? `S${String(episode.season).padStart(2, "0")}E${String(episode.episode).padStart(2, "0")}`
      : null;

  const keptNote = "History and config were not touched.";
  const choice = await chooseFromListShell<
    "episode" | "title" | "streams" | "provider-memory" | "all" | false
  >({
    title: "Clear cache?",
    subtitle: "Your history and settings are never touched.",
    options: [
      ...(title && episode
        ? [
            {
              value: "episode" as const,
              label: `Purge episode stream cache${episodeCode ? `  ·  ${episodeCode}` : ""}`,
              detail: `Forget this episode's saved links`,
            },
          ]
        : []),
      ...(title
        ? [
            {
              value: "title" as const,
              label: `Purge title stream cache  ·  ${title.name}`,
              detail: "Forget saved links for every episode of this title",
            },
          ]
        : []),
      {
        value: "streams",
        label: "Clear entire stream cache",
        detail: "Saved stream links only",
      },
      {
        value: "provider-memory",
        label: "Forget source failures…",
        detail: "Try sources again that failed before",
      },
      {
        value: "all",
        label: "Clear saved links and source failures",
        detail: "Saved stream links, and which sources failed before",
      },
      { value: false, label: "Cancel" },
    ],
  });

  if (choice === "provider-memory") {
    return handleResetProviderHealth(container);
  }

  if (choice === "episode" && title && episode) {
    const { purgeEpisodePlaybackCache } = await import("@/app/playback/playback-cache-purge");
    await purgeEpisodePlaybackCache(container, title, episode);
    container.stateManager.dispatch({
      type: "SET_PLAYBACK_FEEDBACK",
      note: `Forgot saved links for ${title.name}${episodeCode ? ` ${episodeCode}` : ""}. ${keptNote}`,
    });
    return "handled";
  }
  if (choice === "title" && title) {
    const { purgeTitlePlaybackCaches } = await import("@/app/playback/playback-cache-purge");
    await purgeTitlePlaybackCaches(container, title, episode ? [episode] : undefined);
    container.stateManager.dispatch({
      type: "SET_PLAYBACK_FEEDBACK",
      note: `Forgot saved links for ${title.name}. ${keptNote}`,
    });
    return "handled";
  }
  if (choice === "streams") {
    await container.cacheStore.clear();
    container.diagnosticsService.record(
      buildDiagnosticEvent({
        category: "cache",
        operation: "cache.streams.cleared",
        status: "succeeded",
        severity: "healthy",
        recommendedAction: "none",
        spanFamily: "shell.overlay",
        message: "Stream cache cleared",
      }),
    );
    container.stateManager.dispatch({
      type: "SET_PLAYBACK_FEEDBACK",
      note: `Forgot every saved link. ${keptNote}`,
    });
    return "handled";
  }
  if (choice === "all") {
    await container.cacheStore.clear();
    container.providerHealth.clearAll();
    container.titleProviderHealth.clearAll();
    container.endpointHealth.clearAll();
    container.diagnosticsService.record(
      buildDiagnosticEvent({
        category: "cache",
        operation: "cache.provider-memory.cleared",
        status: "succeeded",
        severity: "healthy",
        recommendedAction: "none",
        spanFamily: "shell.overlay",
        message: "Stream cache and provider memory cleared",
      }),
    );
    container.stateManager.dispatch({
      type: "SET_PLAYBACK_FEEDBACK",
      note: `Forgot every saved link and source failure. ${keptNote}`,
    });
  }
  return "handled";
}

async function handleClearHistory(container: Container): Promise<"handled"> {
  const confirm = await chooseFromListShell({
    title: "Clear watch history?",
    subtitle: "This will remove all saved playback positions and progress.",
    options: [
      { value: true, label: "Yes, clear history" },
      { value: false, label: "Cancel" },
    ],
  });
  if (confirm) {
    if (container.sessionUndo) {
      container.sessionUndo.withHistory("cleared watch history", "history clear", () =>
        container.historyRepository.clear(),
      );
    } else {
      container.historyRepository.clear();
    }
    container.diagnosticsService.record(
      buildDiagnosticEvent({
        category: "session",
        operation: "session.history.cleared",
        status: "succeeded",
        severity: "healthy",
        recommendedAction: "none",
        spanFamily: "shell.overlay",
        message: "Watch history cleared",
      }),
    );
  }
  return "handled";
}

async function handleExportDiagnostics(container: Container): Promise<"handled"> {
  const { buildSupportBundleExportDiagnosticContext } =
    await import("@/app-shell/export-local-support-bundle");
  const written = await exportLocalSupportBundle(container);
  container.diagnosticsService.record(
    buildUiDiagnosticEvent({
      operation: "export-diagnostics",
      status: "succeeded",
      severity: "healthy",
      recommendedAction: "none",
      message: `Diagnostics exported to ${written.fileName}`,
      context: buildSupportBundleExportDiagnosticContext(written.fileName),
    }),
  );
  return "handled";
}

async function handleReportIssue(container: Container): Promise<"handled"> {
  const reportAction = await chooseFromListShell({
    title: "Report an issue",
    subtitle:
      "Preview-first: export a redacted diagnostics bundle, then open GitHub when you are ready.",
    options: [
      {
        value: "export-and-open" as const,
        label: "Export diagnostics and open GitHub",
        detail: "Writes a redacted local JSON bundle, then opens the issue chooser",
      },
      {
        value: "open-only" as const,
        label: "Open GitHub only",
        detail: "No files are written by this action",
      },
      { value: "cancel" as const, label: "Cancel" },
    ],
  });
  if (!reportAction || reportAction === "cancel") return "handled";
  if (reportAction === "export-and-open") {
    const [bundleMod, written, manifestMod, methodMod] = await Promise.all([
      import("@/app-shell/export-local-support-bundle"),
      exportLocalSupportBundle(container, {
        filePrefix: "kunai-diagnostics-report-",
        prunePrefixes: ["kunai-diagnostics-report-", "kunai-support-bundle-"],
      }),
      // The form's install-method dropdown is required; prefilling it from the
      // manifest saves the reporter a guess and keeps triage accurate.
      import("@/services/update/install-manifest"),
      import("@/services/update/install-method"),
    ]);
    const installMethod =
      (await manifestMod.readInstallManifest())?.method ??
      methodMod.detectInstallMethod({ fileExists: existsSync }).kind;
    const draft = buildIssueReportDraft({
      bundle: written.bundle,
      diagnosticsPath: written.fileName,
      installMethod,
    });
    container.diagnosticsService.record(
      buildUiDiagnosticEvent({
        operation: "diagnostics.report.exported",
        status: "succeeded",
        severity: "healthy",
        recommendedAction: "none",
        message: `Diagnostics report bundle exported to ${written.fileName}`,
        context: {
          ...bundleMod.buildSupportBundleExportDiagnosticContext(written.fileName),
          issueTitle: draft.title,
        },
      }),
    );
    await openIssueUrl(container, draft.issueUrl, { bundlePath: written.path });
    return "handled";
  }
  await openIssueUrl(container);
  return "handled";
}

async function handleUpdate(container: Container): Promise<"handled"> {
  await openUpdateShell(container);
  return "handled";
}

async function handleAnalyticsShow(container: Container): Promise<"handled"> {
  // Synchronous and side-effect free: rendering a preview must never be what
  // creates an install id.
  const payload = container.usageAnalytics.describePayload();
  const json = JSON.stringify(payload, null, 2);
  await chooseFromListShell({
    title: "Analytics payload",
    subtitle: "Exactly what would be sent. Never titles, searches, sources, links or folders.",
    options: [
      {
        value: "ok" as const,
        label: json,
        detail: "Press Enter to close · change consent with /analytics",
      },
    ],
  });
  return "handled";
}

async function handleAnalytics(container: Container): Promise<"handled"> {
  const status = container.usageAnalytics.getStatus();
  const payload = container.usageAnalytics.describePayload();
  const subtitle = [
    `Status: ${status}`,
    "Off by default · explicit opt-in · at most one ping per day.",
    `Fields: ${Object.keys(payload).join(", ")} . Never titles, searches, sources, links or folders.`,
    "The id is a monthly HMAC of a local id · `kunai analytics log` lists every ping sent.",
    "Turning it off deletes the id · DO_NOT_TRACK=1 and CI=true block sends regardless.",
  ].join("  ·  ");

  const choice = await chooseFromListShell({
    title: "Analytics",
    subtitle,
    options: [
      {
        value: "show" as const,
        label: "Show payload JSON",
        detail: JSON.stringify(payload),
      },
      {
        value: "enable" as const,
        label: status === "enabled" ? "Analytics enabled" : "Turn on anonymous usage ping",
        detail: `One ping / 24h · ${Object.keys(payload).join(" + ")} only`,
      },
      {
        value: "disable" as const,
        label: status === "disabled" ? "Keep it off" : "Turn it off",
        detail: "No network calls · install id deleted from disk",
      },
    ],
  });

  if (choice === "show") {
    return handleAnalyticsShow(container);
  }
  if (choice === "enable") {
    const { applied } = await container.usageAnalytics.setConsent("enabled");
    if (applied === "disabled") {
      container.stateManager.dispatch({
        type: "SET_PLAYBACK_FEEDBACK",
        note: "Analytics stays off (DO_NOT_TRACK or CI is set).",
      });
      return "handled";
    }
    // Deliberately no ping here. This menu is reachable during the very run
    // that disclosed, so sending would break "the first run never sends" — and
    // affirming a setting that is already on is not a reason to emit traffic.
    // The next launch pings on the normal 24h cadence.
    container.stateManager.dispatch({
      type: "SET_PLAYBACK_FEEDBACK",
      note: "Analytics on. Turn it off anytime with /analytics.",
    });
    return "handled";
  }
  if (choice === "disable") {
    await container.usageAnalytics.setConsent("disabled");
    container.stateManager.dispatch({
      type: "SET_PLAYBACK_FEEDBACK",
      note: "Analytics off. Install id deleted.",
    });
    return "handled";
  }
  return "handled";
}

async function openUpdateShell(container: Container): Promise<void> {
  const [updaterMod, installerMod, manifestMod] = await Promise.all([
    import("@/services/update/BinaryAutoUpdater"),
    import("@/services/update/native-installer"),
    import("@/services/update/install-manifest"),
  ]);
  const [inspection, updateCheck] = await Promise.all([
    manifestMod.inspectInstallManifest(),
    container.updateService.checkForUpdate({ force: true }),
  ]);
  const autoApply = container.config.getRaw().autoApplyBinaryUpdates;
  const channel =
    inspection.status === "loaded" ? (inspection.manifest?.method ?? "unknown") : "unknown";
  if (channel === "binary" && autoApply) await container.binaryAutoUpdater.runOnce({ force: true });
  const [pending, diagnostics] = await Promise.all([
    updaterMod.getPendingRestartVersion(updateCheck.currentVersion),
    installerMod.getInstallDiagnostics(),
  ]);
  const diagText = diagnostics
    .filter((d) => d.code !== "ok")
    .map((d) => d.message)
    .join(" · ");

  const status = pending
    ? `Kunai ${pending} is ready on disk. Restart to use it (running ${updateCheck.currentVersion}).`
    : updateCheck.status === "update-available"
      ? `Kunai ${updateCheck.latestVersion} is available. Current ${updateCheck.currentVersion}.`
      : updateCheck.status === "up-to-date"
        ? `Kunai is up to date (${updateCheck.currentVersion}).`
        : updateCheck.status === "error"
          ? `Update check failed: ${updateCheck.error ?? "unknown error"}`
          : `Update checks are ${updateCheck.status}.`;
  const subtitle = [status, updateCheck.guidance, diagText].filter(Boolean).join("  ·  ");

  const choice = await chooseFromListShell({
    title: "Update",
    subtitle,
    options: [
      {
        value: "snooze" as const,
        label: "Snooze update checks for 7 days",
        detail: "Mute automatic update notices temporarily",
      },
      {
        value: "toggle-auto" as const,
        label: autoApply ? "Disable background binary updates" : "Enable background binary updates",
        detail: autoApply
          ? "Stop downloading updates automatically (binary installs)"
          : "Download binary updates in the background",
      },
      {
        value: "disable" as const,
        label: "Disable automatic update checks",
        detail: "You can still run /update manually",
      },
      {
        value: "enable" as const,
        label: "Enable automatic update checks",
        detail: "Check at startup using the configured cache interval",
      },
      { value: "back" as const, label: "Back" },
    ],
  });

  if (choice === "snooze") {
    await container.updateService.snoozeForDays(7);
  } else if (choice === "toggle-auto") {
    await container.binaryAutoUpdater.setAutoApply(!autoApply);
  } else if (choice === "disable") {
    await container.updateService.setChecksEnabled(false);
  } else if (choice === "enable") {
    await container.updateService.setChecksEnabled(true);
  }
}

export async function enqueueCurrentPlaybackDownload({
  container,
  reason,
}: {
  container: Container;
  reason: string;
}): Promise<boolean> {
  const state = container.stateManager.getState();
  if (!state.currentTitle || !state.currentEpisode) {
    container.stateManager.dispatch({
      type: "SET_PLAYBACK_FEEDBACK",
      note: "Select a title first before downloading",
    });
    return false;
  }

  const eligibility = container.downloadService.getEnqueueEligibility();
  if (!eligibility.allowed) {
    container.stateManager.dispatch({
      type: "SET_PLAYBACK_FEEDBACK",
      note: `Download unavailable: ${eligibility.reason}`,
    });
    container.diagnosticsService.record(
      buildDownloadDiagnosticEvent({
        operation: "download.enqueue.blocked",
        status: "skipped",
        severity: "blocked",
        recommendedAction: "open-settings",
        message: "Download enqueue blocked by feature gate",
        context: {
          reason,
          code: eligibility.code,
        },
      }),
    );
    return false;
  }

  try {
    const timing = await resolveTimingSnapshot(container);
    const resolved = state.stream?.providerResolveResult;
    const selectedStream = resolved?.streams.find(
      (candidate) => candidate.id === resolved.selectedStreamId,
    );
    const job = await container.downloadService.enqueue({
      title: state.currentTitle,
      episode: state.currentEpisode,
      ...(state.stream ? { stream: state.stream } : {}),
      providerId: state.stream?.providerResolveResult?.providerId ?? state.provider,
      mode: state.mode,
      posterUrl: state.currentTitle.posterUrl,
      audioPreference:
        state.mode === "youtube"
          ? container.config.youtubeLanguageProfile.audio
          : state.mode === "anime"
            ? state.animeLanguageProfile.audio
            : state.currentTitle.type === "movie"
              ? state.movieLanguageProfile.audio
              : state.seriesLanguageProfile.audio,
      subtitlePreference:
        state.mode === "youtube"
          ? container.config.youtubeLanguageProfile.subtitle
          : state.mode === "anime"
            ? state.animeLanguageProfile.subtitle
            : state.currentTitle.type === "movie"
              ? state.movieLanguageProfile.subtitle
              : state.seriesLanguageProfile.subtitle,
      qualityPreference:
        state.mode === "youtube"
          ? container.config.youtubeLanguageProfile.quality
          : state.mode === "anime"
            ? state.animeLanguageProfile.quality
            : state.currentTitle.type === "movie"
              ? state.movieLanguageProfile.quality
              : state.seriesLanguageProfile.quality,
      selectedSourceId: selectedStream?.sourceId,
      selectedStreamId: resolved?.selectedStreamId,
      selectedQualityLabel: resolveDownloadQualityCeiling(
        container.config.defaultDownloadQuality,
        state.mode === "youtube"
          ? container.config.youtubeLanguageProfile.quality
          : state.mode === "anime"
            ? state.animeLanguageProfile.quality
            : state.currentTitle.type === "movie"
              ? state.movieLanguageProfile.quality
              : state.seriesLanguageProfile.quality,
        selectedStream?.qualityLabel,
      ),
      timing,
    });
    container.diagnosticsService.record(
      buildDownloadDiagnosticEvent({
        operation: "download.enqueue.succeeded",
        status: "succeeded",
        severity: "healthy",
        recommendedAction: "none",
        message: "Download queued",
        correlation: { downloadJobId: job.id },
        subject: { titleId: job.titleId, providerId: job.providerId },
        titleId: job.titleId,
        season: job.season,
        episode: job.episode,
        providerId: job.providerId,
        context: {
          reason,
          jobId: job.id,
          titleId: job.titleId,
          season: job.season,
          episode: job.episode,
          provider: job.providerId,
          outputConfigured: Boolean(job.outputPath),
        },
      }),
    );
    const queuedPresentation = presentMedia({
      title: job.titleName,
      mediaKind: job.mediaKind,
      season: job.season,
      episode: job.episode,
    });
    const successNote = `Download queued: ${job.titleName} · ${
      queuedPresentation.positionLabel ?? queuedPresentation.kindLabel
    }`;
    container.stateManager.dispatch({
      type: "SET_PLAYBACK_FEEDBACK",
      note: successNote,
    });
    shellFeedbackTimers.schedule(() => {
      if (container.stateManager.getState().playbackNote === successNote) {
        container.stateManager.dispatch({
          type: "SET_PLAYBACK_FEEDBACK",
          note: null,
        });
      }
    }, 3000);
    container.downloadService.kickQueue("shell-download");
    return true;
  } catch (error) {
    const message =
      error instanceof DownloadEnqueueRejectedError
        ? error.reason
        : error instanceof Error
          ? error.message
          : String(error);
    container.stateManager.dispatch({
      type: "SET_PLAYBACK_FEEDBACK",
      note: `Download queue failed: ${message}`,
    });
    container.diagnosticsService.record(
      buildDownloadDiagnosticEvent({
        operation: "download.enqueue.failed",
        status: "failed",
        severity: "recoverable",
        failureClass: error instanceof DownloadEnqueueRejectedError ? "dependency" : "unknown",
        message: "Download queue failed",
        context: {
          reason,
          error: message,
        },
      }),
    );
    return false;
  }
}

export async function downloadSelectedResult(
  container: Container,
  result?: SearchResult,
): Promise<void> {
  const { stateManager, providerRegistry } = container;
  const state = stateManager.getState();
  const selected = result ?? state.searchResults[state.selectedResultIndex];
  if (!selected) {
    stateManager.dispatch({
      type: "SET_PLAYBACK_FEEDBACK",
      note: "Choose a title before queueing a download.",
    });
    return;
  }
  const title = titleInfoFromSearchResult(
    selected,
    chooseSearchResultTitle(selected, container.config.animeTitlePreference),
  );
  const { DownloadOnlyPhase } = await import("@/app/playback/DownloadOnlyPhase");
  await new DownloadOnlyPhase({
    prepareConfirmedTitle: async () => {
      const mapped = await mapAnimeDiscoveryResultToProviderNative(selected, {
        mode: state.mode,
        providerId: state.provider,
        animeLanguageProfile: container.config.animeLanguageProfile,
        providerRegistry,
        signal: new AbortController().signal,
      });
      return titleInfoFromSearchResult(
        mapped,
        chooseSearchResultTitle(mapped, container.config.animeTitlePreference),
      );
    },
  }).execute({ title }, { container, signal: new AbortController().signal });
}

async function resolveTimingSnapshot(container: Container) {
  const control = await container.playerControl.waitForActivePlayer({
    timeoutMs: 300,
    signal: AbortSignal.timeout(500),
  });
  return control
    ? (((control as { getTimingSnapshot?: () => unknown }).getTimingSnapshot?.() as
        | import("@/domain/types").PlaybackTimingMetadata
        | null
        | undefined) ?? null)
    : null;
}

// ─── Watchlist ─────────────────────────────────────────────────────────────────

/** Manual reclassification override — fix a wrongly-detected anime/series label on the current title. */
async function handleMarkKind(container: Container, kind: "anime" | "series"): Promise<"handled"> {
  const title = container.stateManager.getState().currentTitle;
  if (!title) {
    container.stateManager.dispatch({
      type: "SET_PLAYBACK_FEEDBACK",
      note: "Play or select a title before reclassifying it.",
    });
    return "handled";
  }
  container.historyRepository.setMediaKind(title.id, kind);
  container.stateManager.dispatch({
    type: "SET_PLAYBACK_FEEDBACK",
    note: `Marked "${title.name}" as ${kind} in your history.`,
  });
  return "handled";
}

/** Copy a browser-safe share link for the current title (+episode) to the clipboard. */
async function handleShare(
  container: Container,
  options: { readonly qr?: boolean } = {},
): Promise<"handled"> {
  const state = container.stateManager.getState();
  const title = state.currentTitle;
  if (!title) {
    container.stateManager.dispatch({
      type: "SET_PLAYBACK_FEEDBACK",
      note: "Play or select a title before sharing it.",
    });
    return "handled";
  }
  const episode = state.currentEpisode;
  return shareTarget(
    container,
    {
      title,
      mode: state.mode,
      mediaKind: resolveCurrentMediaKind(state),
      episode: episode ? { season: episode.season, episode: episode.episode } : undefined,
      providerId: state.provider,
    },
    options,
  );
}

async function handleBookmark(container: Container): Promise<"handled"> {
  const state = container.stateManager.getState();
  const title = state.currentTitle;
  if (!title) {
    container.stateManager.dispatch({
      type: "SET_PLAYBACK_FEEDBACK",
      note: "Play or select a title before bookmarking it.",
    });
    return "handled";
  }

  const episode = state.currentEpisode;
  const result = container.listService.toggleWatchlist({
    titleId: title.id,
    mediaKind: resolveCurrentMediaKind(state),
    contentType: title.type,
    title: title.name,
    season: episode?.season,
    episode: episode?.episode,
    externalIds: title.externalIds,
  });
  await mirrorListMembershipChange(
    container,
    {
      titleId: title.id,
      mediaKind: resolveCurrentMediaKind(state),
      contentType: title.type,
      title: title.name,
      season: episode?.season,
      episode: episode?.episode,
      ...(title.externalIds ? { externalIds: title.externalIds } : {}),
    },
    { list: "watchlist", present: result === "added" },
  );

  container.stateManager.dispatch({
    type: "SET_PLAYBACK_FEEDBACK",
    note:
      result === "added"
        ? `Bookmarked "${title.name}" in your watchlist.`
        : `Removed "${title.name}" from your watchlist.`,
  });
  return "handled";
}

async function handleAttentionPreference(
  container: Container,
  preference: "implicit" | "following" | "muted",
): Promise<"handled"> {
  const state = container.stateManager.getState();
  const title = state.currentTitle;
  if (!title) {
    container.stateManager.dispatch({
      type: "SET_PLAYBACK_FEEDBACK",
      note:
        preference === "following"
          ? "Play or select a title before following releases."
          : preference === "implicit"
            ? "Play or select a title before unfollowing releases."
            : "Play or select a title before muting releases.",
    });
    return "handled";
  }

  const result = await createContainerMediaActionRouter(container).run({
    actionId:
      preference === "following" ? "follow" : preference === "implicit" ? "unfollow" : "mute",
    item: {
      mediaKind: resolveCurrentMediaKind(state),
      titleId: title.id,
      title: title.name,
      season: state.currentEpisode?.season,
      episode: state.currentEpisode?.episode,
    },
    source: "shell-action",
  });
  if (result.status === "unsupported") {
    container.stateManager.dispatch({
      type: "SET_PLAYBACK_FEEDBACK",
      note: result.reason,
    });
    return "handled";
  }

  container.stateManager.dispatch({
    type: "SET_PLAYBACK_FEEDBACK",
    note:
      preference === "following"
        ? `Following future releases for "${title.name}".`
        : preference === "implicit"
          ? `Stopped explicit release tracking for "${title.name}".`
          : `Muted future release notices for "${title.name}".`,
  });
  return "handled";
}

async function handleMarkWatched(container: Container): Promise<"handled"> {
  const state = container.stateManager.getState();
  const title = state.currentTitle;
  if (!title) {
    container.stateManager.dispatch({
      type: "SET_PLAYBACK_FEEDBACK",
      note: "Play or select a title before marking it watched.",
    });
    return "handled";
  }

  const episode = title.type === "series" ? state.currentEpisode : null;
  const mediaKind = resolveCurrentMediaKind(state);
  markMediaItemWatched(
    container,
    {
      titleId: title.id,
      mediaKind,
      title: title.name,
      season: episode?.season,
      episode: episode?.episode,
      absoluteEpisode: episode?.absoluteEpisode,
      ...(title.externalIds ? { externalIds: title.externalIds } : {}),
    },
    true,
  );

  const episodeLabel = episode
    ? ` S${String(episode.season).padStart(2, "0")}E${String(episode.episode).padStart(2, "0")}`
    : "";
  container.stateManager.dispatch({
    type: "SET_PLAYBACK_FEEDBACK",
    note: `Marked "${title.name}${episodeLabel}" as watched.`,
  });
  return "handled";
}

async function handleMarkUnwatched(container: Container): Promise<"handled"> {
  const state = container.stateManager.getState();
  const title = state.currentTitle;
  if (!title) {
    container.stateManager.dispatch({
      type: "SET_PLAYBACK_FEEDBACK",
      note: "Play or select a title before marking it unwatched.",
    });
    return "handled";
  }

  const episode = title.type === "series" ? state.currentEpisode : null;
  const mediaKind = resolveCurrentMediaKind(state);
  markMediaItemWatched(
    container,
    {
      titleId: title.id,
      mediaKind,
      title: title.name,
      season: episode?.season,
      episode: episode?.episode,
      absoluteEpisode: episode?.absoluteEpisode,
      ...(title.externalIds ? { externalIds: title.externalIds } : {}),
    },
    false,
  );

  const episodeLabel = episode
    ? ` S${String(episode.season).padStart(2, "0")}E${String(episode.episode).padStart(2, "0")}`
    : "";
  container.stateManager.dispatch({
    type: "SET_PLAYBACK_FEEDBACK",
    note: `Marked "${title.name}${episodeLabel}" as unwatched (resume position kept).`,
  });
  return "handled";
}

async function handleMarkSeasonWatched(container: Container): Promise<"handled"> {
  const state = container.stateManager.getState();
  const title = state.currentTitle;
  const episode = state.currentEpisode;
  if (!title || title.type !== "series" || !episode) {
    container.stateManager.dispatch({
      type: "SET_PLAYBACK_FEEDBACK",
      note: "Select a series episode before marking a season watched.",
    });
    return "handled";
  }

  const mediaKind = resolveCurrentMediaKind(state);
  const count = markSeasonThroughMediaItemWatched(
    container,
    {
      titleId: title.id,
      mediaKind,
      title: title.name,
      ...(title.externalIds ? { externalIds: title.externalIds } : {}),
    },
    episode.season,
    episode.episode,
  );

  container.stateManager.dispatch({
    type: "SET_PLAYBACK_FEEDBACK",
    note: `Marked ${count} episode(s) in season ${episode.season} through E${episode.episode} as watched.`,
  });
  return "handled";
}

async function handleMarkUpToEpisode(container: Container): Promise<"handled"> {
  const state = container.stateManager.getState();
  const title = state.currentTitle;
  const currentEpisode = state.currentEpisode;
  if (!title || title.type !== "series" || !currentEpisode) {
    container.stateManager.dispatch({
      type: "SET_PLAYBACK_FEEDBACK",
      note: "Select a series episode before marking through an episode.",
    });
    return "handled";
  }

  const seasonEpisodes = await resolveSeasonEpisodesForQueue(container, title, currentEpisode);
  if (!seasonEpisodes?.length) {
    container.stateManager.dispatch({
      type: "SET_PLAYBACK_FEEDBACK",
      note: "Could not load episodes for this season.",
    });
    return "handled";
  }

  const throughEpisode = await chooseFromListShell({
    title: "Mark through episode",
    subtitle: `${title.name} · Season ${currentEpisode.season}`,
    options: seasonEpisodes.map((episode) => ({
      value: episode.episode,
      label: `E${String(episode.episode).padStart(2, "0")}${episode.name ? ` · ${episode.name}` : ""}`,
      detail: `Mark episodes 1–${episode.episode} as watched`,
    })),
  });
  if (!throughEpisode) return "handled";

  const mediaKind = resolveCurrentMediaKind(state);
  const count = markSeasonThroughMediaItemWatched(
    container,
    {
      titleId: title.id,
      mediaKind,
      title: title.name,
      ...(title.externalIds ? { externalIds: title.externalIds } : {}),
    },
    currentEpisode.season,
    throughEpisode,
  );

  container.stateManager.dispatch({
    type: "SET_PLAYBACK_FEEDBACK",
    note: `Marked ${count} episode(s) in season ${currentEpisode.season} through E${throughEpisode} as watched.`,
  });
  return "handled";
}

/** Open a Kunai app link, HTTPS share link, or compact code from the clipboard. */
async function handleWatch(container: Container): Promise<ShellWorkflowResult> {
  const clip = await readClipboard();
  const ref = clip ? parsePlaybackTargetRef(clip) : null;
  if (!ref) {
    container.stateManager.dispatch({
      type: "SET_PLAYBACK_FEEDBACK",
      note: "No Kunai share link on the clipboard. Copy an https://, kunai://, or k1 code, then run /watch.",
    });
    return "handled";
  }
  const resolved = await resolveShareTarget(ref, container);
  noteShareTarget(container, resolved);
  // The same lane step as `--open` and protocol links, for both branches.
  alignSessionToShareTarget(container, resolved, ref);
  if (resolved.searchQuery) {
    container.stateManager.dispatch({ type: "SET_SEARCH_QUERY", query: resolved.searchQuery });
    return "handled";
  }
  return {
    type: "history-entry",
    title: resolved.title,
    episode: resolved.episode,
    ...(resolved.startSeconds !== undefined ? { startSeconds: resolved.startSeconds } : {}),
  };
}

// ─── Stats ──────────────────────────────────────────────────────────────────────

async function handleStats(container: Container): Promise<"handled"> {
  const { openStatsShell } = await import("../ink-shell");
  await openStatsShell(container);
  return "handled";
}
