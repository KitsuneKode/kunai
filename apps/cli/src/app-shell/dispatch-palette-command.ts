import { rememberFirstLane, setSessionLane, switchSessionMode } from "@/app/session/mode-switch";
import type { Container } from "@/container";
import { stremioAddonsEnabled } from "@/domain/provider/stremio-addons";
import type { OverlayState } from "@/domain/session/SessionState";

import { resolveHistorySelectionLaunch } from "./history-selection-launch";
import { defaultPaletteWorkflowPort, type PaletteWorkflowPort } from "./palette-workflow-port";
import { waitForRootHistorySelection } from "./root-history-bridge";
import {
  alignSessionForQueueLaunch,
  episodeInfoFromQueuePlaybackLaunch,
  titleInfoFromQueuePlaybackLaunch,
} from "./root-queue-bridge";
import type { ShellAction } from "./types";

export type PaletteCommandSurface = "browse" | "playback" | "overlay";

export type PaletteCommandResult =
  | "handled"
  | "quit"
  | "mode-switch"
  | "provider"
  | "back-to-search"
  | "back-to-results"
  | "toggle-autoplay"
  | "toggle-autoskip"
  | "stop-after-current"
  | "resume"
  | "next"
  | "play-skipped"
  | "previous"
  | "next-season"
  | "replay"
  | "recover"
  | "recompute"
  | "fallback"
  | "source"
  | "quality"
  | "audio"
  | "subtitle"
  | "memory"
  | "download"
  | "pick-episode"
  | "random"
  | "unhandled"
  | {
      readonly type: "history-entry";
      readonly title: import("@/domain/types").TitleInfo;
      readonly episode?: import("@/domain/types").EpisodeInfo;
    };

/** Every way into the calendar, and the tab it promises. */
export const CALENDAR_TABS: Partial<
  Record<ShellAction, NonNullable<Extract<OverlayState, { type: "calendar" }>["view"]>>
> = {
  calendar: "all",
  "tracked-calendar": "yours",
  "anime-calendar": "anime",
  "series-calendar": "series",
};

/** Global workflow actions that must route through shell workflows from any surface. */
export const PALETTE_WORKFLOW_ACTIONS: ReadonlySet<ShellAction> = new Set([
  "setup",
  "update",
  // Preference toggles and global commands the rootOverlay context advertises —
  // without these the palette lists them, highlights them, and drops the Enter.
  "image-pane",
  "pet",
  "call-kanna",
  "search",
  "welcome",
  "theme",
  "watch",
  "providers",
  "playlists",
  "report-issue",
  "clear-cache",
  "reset-provider-health",
  "clear-history",
  "export-diagnostics",
  "docs",
  "analytics",
  "analytics-show",
  "sync",
  "sync-connect-anilist",
  "sync-connect-tmdb",
  "sync-disconnect",
  "stats",
  "menu",
  "download",
  "watchlist",
  "bookmark",
  "follow",
  "unfollow",
  "mute",
  "share",
  "share-qr",
  "mark-watched",
  "mark-unwatched",
  "mark-season-watched",
  "mark-up-to-episode",
  "playlist-add",
  "queue-season",
  "sleep",
  "together",
  "leave-room",
  "mark-anime",
  "mark-series",
]);

async function routeNotificationsInbox(
  container: Container,
  workflows: PaletteWorkflowPort,
): Promise<PaletteCommandResult> {
  if (!container.featureFlags.attentionInbox) {
    container.stateManager.dispatch({
      type: "SET_PLAYBACK_FEEDBACK",
      note: "Notifications are turned off.",
    });
    return "handled";
  }
  await workflows.openOverlay(container, { type: "notifications" });
  return "handled";
}

async function openRootHistorySelection(
  container: Container,
  reason: "continue" | "history",
  workflows: PaletteWorkflowPort,
): Promise<PaletteCommandResult> {
  const selectionPromise = waitForRootHistorySelection();
  await workflows.openOverlay(
    container,
    reason === "continue"
      ? { type: "history", initialFilterMode: "watching" }
      : { type: "history", initialFilterMode: "all" },
  );
  const selection = await selectionPromise;
  if (!selection) return "handled";

  const launch = await resolveHistorySelectionLaunch(container, selection, reason);
  if (!launch) return "handled";
  return {
    type: "history-entry",
    title: launch.title,
    episode: launch.episode,
  };
}

async function openRootQueueSelection(
  container: Container,
  workflows: PaletteWorkflowPort,
  view: "up-next" | "playlists",
): Promise<PaletteCommandResult> {
  const selectionPromise = workflows.waitForQueueSelection();
  await workflows.openOverlay(container, { type: "queue", view });
  const selection = await selectionPromise;
  if (!selection) return "handled";
  alignSessionForQueueLaunch(container, selection);
  // selection.intent is the beginPlayback return value — do not rebuild/reattach.
  return {
    type: "history-entry",
    title: titleInfoFromQueuePlaybackLaunch(selection),
    episode: episodeInfoFromQueuePlaybackLaunch(selection),
  };
}

/**
 * Shared palette / shell-action dispatcher. Surfaces pass playback-specific
 * actions through `playbackPassthrough`; everything else is handled once here.
 */
export async function dispatchPaletteCommand(
  _surface: PaletteCommandSurface,
  action: ShellAction,
  container: Container,
  playbackPassthrough?: (action: ShellAction) => PaletteCommandResult | null,
  workflows: PaletteWorkflowPort = defaultPaletteWorkflowPort,
): Promise<PaletteCommandResult> {
  const { stateManager } = container;

  if (action === "quit") {
    return workflows.resolveQuit(container);
  }
  if (action === "toggle-mode" || action === "toggle-mode-reverse") {
    switchSessionMode(
      stateManager,
      container.providerRegistry,
      action === "toggle-mode-reverse" ? "backward" : "forward",
    );
    await rememberFirstLane(container);
    return "mode-switch";
  }
  if (action === "series-mode") {
    setSessionLane(stateManager, "series", container.providerRegistry);
    await rememberFirstLane(container);
    return "mode-switch";
  }
  if (action === "anime-mode") {
    setSessionLane(stateManager, "anime", container.providerRegistry);
    await rememberFirstLane(container);
    return "mode-switch";
  }
  if (action === "youtube-mode") {
    setSessionLane(stateManager, "youtube", container.providerRegistry);
    await rememberFirstLane(container);
    return "mode-switch";
  }
  if (action === "help") {
    await workflows.openOverlay(container, { type: "help" });
    return "handled";
  }
  if (action === "about") {
    await workflows.openOverlay(container, { type: "about" });
    return "handled";
  }
  if (action === "diagnostics") {
    await workflows.openDiagnostics(container, "diagnostics-palette");
    return "handled";
  }
  if (action === "notifications") {
    return routeNotificationsInbox(container, workflows);
  }
  // During playback this is the provider section of the tracks panel. Everywhere
  // else it falls through to the Sources page.
  if (action === "provider" && _surface === "playback") {
    return "provider";
  }
  if (action === "up-next") return openRootQueueSelection(container, workflows, "up-next");
  if (action === "playlists" || action === "playlist") {
    return openRootQueueSelection(container, workflows, "playlists");
  }
  if (action === "watchlist" || action === "favorites") {
    await workflows.openOverlay(container, { type: "saved", view: action });
    return "handled";
  }
  const calendarTab = CALENDAR_TABS[action];
  if (calendarTab) {
    await workflows.openOverlay(container, { type: "calendar", view: calendarTab });
    return "handled";
  }
  if (action === "continue") return openRootHistorySelection(container, "continue", workflows);
  if (action === "history") return openRootHistorySelection(container, "history", workflows);
  if (action === "settings") {
    await workflows.openOverlay(container, { type: "settings" });
    return "handled";
  }
  if (action === "add-source") {
    await workflows.openOverlay(container, {
      type: "settings",
      initialSectionId: stremioAddonsEnabled(container.config.getRaw())
        ? "stremioAddonAdd"
        : "experimentalStremioAddons",
    });
    return "handled";
  }
  if (action === "presence") {
    await workflows.openOverlay(container, {
      type: "settings",
      initialSectionId: "subheading:presence",
    });
    return "handled";
  }
  if (action === "theme") {
    const { openThemePicker } = await import("./workflows/picker-workflows");
    await openThemePicker(container);
    return "handled";
  }
  if (action === "setup") {
    return workflows.runSetup(container);
  }

  const passthrough = playbackPassthrough?.(action);
  if (passthrough !== null && passthrough !== undefined) {
    return passthrough;
  }

  // Anything left goes to the workflow map; "unhandled" is the honest answer
  // for ids with no handler. Surfaces that must gate *before* dispatching —
  // the root overlay — check PALETTE_WORKFLOW_ACTIONS themselves.
  const result = await workflows.runAction(action, container);
  return result === "quit" ? "quit" : result;
}
