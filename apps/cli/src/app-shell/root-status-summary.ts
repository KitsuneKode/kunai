import { resolveContentKind } from "@/domain/media/content-kind";
import {
  formatSessionLaneLabel,
  formatSessionProviderLabel,
} from "@/domain/session/session-display";
import type { SessionState } from "@/domain/session/SessionState";

import { companionMode } from "./companion-policy";
import { kannaText } from "./kanna-voice";
import { failureHeadline } from "./playback-failure-view";
import type { ShellStatusTone } from "./types";

type ProviderNameLookup = {
  readonly get: (
    providerId: string,
  ) => { readonly metadata: { readonly name?: string } } | null | undefined;
};

export type RootStatusAlert = {
  text: string;
  tone: ShellStatusTone;
};

export type RootStatusSummary = {
  header: {
    label: string;
    tone: ShellStatusTone;
  };
  /** Compact context crumb: "series · videasy" (playback keeps title/episode in the body) */
  crumb: string;
  /** Highest-priority transient alert, or null when idle */
  alert: RootStatusAlert | null;
};

export type SyncHealth = "ok" | "warn" | "error" | "disconnected" | "paused";

export function resolveShellRootStatus(
  state: Pick<SessionState, "playbackStatus" | "searchState" | "view" | "currentTitle">,
): string {
  if (state.playbackStatus === "error") return "issue";
  if (
    state.playbackStatus === "paused" ||
    state.playbackStatus === "buffering" ||
    state.playbackStatus === "seeking" ||
    state.playbackStatus === "stalled" ||
    state.playbackStatus === "playing"
  ) {
    return state.playbackStatus;
  }
  if (
    state.playbackStatus === "loading" ||
    state.playbackStatus === "ready" ||
    (state.playbackStatus === "idle" && state.view === "details" && state.currentTitle !== null)
  ) {
    return "resolving";
  }
  if (state.searchState === "loading") return "searching";
  if (state.searchState === "error") return "issue";
  return "ready";
}

export type RootHeaderStatus = {
  readonly label: string;
  readonly tone: ShellStatusTone;
};

function playbackHeader(rootStatus: string): RootHeaderStatus | null {
  switch (rootStatus) {
    case "playing":
      return { label: "▸ playing", tone: "success" };
    case "paused":
      return { label: "⏸ paused", tone: "neutral" };
    case "buffering":
      return { label: "◌ buffering", tone: "warning" };
    case "seeking":
      return { label: "◌ seeking", tone: "warning" };
    case "stalled":
      return { label: "◌ stalled", tone: "warning" };
    default:
      return null;
  }
}

export function headerStatusForRoot(
  rootStatus: string,
  debounced: RootHeaderStatus,
): RootHeaderStatus {
  if (rootStatus === "issue") return { label: "issue", tone: "error" };
  if (rootStatus === "resolving") return { label: "Resolving…", tone: "warning" };
  return playbackHeader(rootStatus) ?? debounced;
}

/** Plain-mode header drops the transport glyph so the word is the status. */
export function plainHeaderStatusLabel(label: string): string {
  return label.replace(/^[▸⏸◌]\s*/u, "");
}

function humanReadableRootStatus(raw: string): string {
  switch (raw) {
    case "playing":
      return "Playing";
    case "buffering":
      return "Buffering…";
    case "stalled":
      return "The stream stopped";
    case "seeking":
      return "Seeking…";
    case "loading":
      return "Loading…";
    case "error":
      return "Playback error";
    case "idle":
    case "ready":
      return "ready";
    case "resolving":
      return "Resolving…";
    case "searching":
      return "Searching…";
    case "issue":
      return "issue";
    case "paused":
      return "Paused";
    default:
      // SAFETY: unknown statuses leak snake_case internals into the header.
      return "Loading…";
  }
}

function headerTone(rootStatus: string): ShellStatusTone {
  if (rootStatus === "error" || rootStatus === "issue") return "error";
  if (rootStatus === "playing" || rootStatus === "ready" || rootStatus === "idle") return "success";
  if (
    rootStatus === "searching" ||
    rootStatus === "loading" ||
    rootStatus === "buffering" ||
    rootStatus === "seeking" ||
    rootStatus === "resolving" ||
    rootStatus === "stalled"
  )
    return "warning";
  return "neutral";
}

export function buildRootStatusSummary({
  state,
  currentViewLabel,
  rootStatus,
  downloadStatus,
  streak,
  syncHealth,
  playlistCount,
  notificationCount,
  newEpisodeNotificationCount,
  offlineMode = false,
  networkAvailable = true,
  playbackIsLocal = false,
  providerRegistry,
}: {
  state: SessionState;
  currentViewLabel: string;
  rootStatus: string;
  downloadStatus?: string | null;
  streak?: number;
  syncHealth?: SyncHealth;
  playlistCount?: number;
  notificationCount?: number;
  newEpisodeNotificationCount?: number;
  offlineMode?: boolean;
  networkAvailable?: boolean;
  playbackIsLocal?: boolean;
  providerRegistry?: ProviderNameLookup;
}): RootStatusSummary {
  const isActivePlayback =
    rootStatus === "playing" ||
    rootStatus === "buffering" ||
    rootStatus === "stalled" ||
    rootStatus === "seeking" ||
    rootStatus === "paused";

  const shellOffline = offlineMode || !networkAvailable;
  const headerLabel = shellOffline ? "offline" : humanReadableRootStatus(rootStatus);

  // Crumb: show the provider actually serving the active stream when it differs from the
  // session selection (for example after recovery fallback or stale shell state).
  const streamProviderId = state.stream?.providerResolveResult?.providerId;
  const providerCrumb = (() => {
    // Deliberately not gated on `isActivePlayback`: post-play still describes
    // the stream that just played, and hiding the arrow there re-credited the
    // provider that had failed. The stream's own presence is the right gate —
    // it is cleared when the session leaves that playback behind.
    if (streamProviderId && streamProviderId !== state.provider) {
      const selected = formatSessionProviderLabel(
        state.mode,
        state.provider,
        providerRegistry?.get(state.provider)?.metadata.name,
      );
      const active = formatSessionProviderLabel(
        state.mode,
        streamProviderId,
        providerRegistry?.get(streamProviderId)?.metadata.name,
      );
      return `${selected}→${active}`;
    }
    return formatSessionProviderLabel(
      state.mode,
      state.provider,
      providerRegistry?.get(state.provider)?.metadata.name,
    );
  })();

  // Crumb: stable session context only. Title/episode live in the Now Playing body;
  // subtitle state lives in the NOW row — avoid repeating facts in the header strip.
  const crumbParts: string[] = [];
  if (offlineMode) {
    crumbParts.push("offline mode");
  } else if (!networkAvailable) {
    crumbParts.push("no network");
  }
  if (isActivePlayback && playbackIsLocal) {
    crumbParts.push("↓ offline");
  } else {
    // The lane describes the search context ("series" vs "anime"), which is the
    // right crumb while browsing. Once a concrete title is resolving or
    // playing, though, a movie opened from the series lane read "series" in
    // the header while the rail beside it read "movie" — two panels
    // contradicting each other about the same title. Correct that case
    // whenever a title is committed (bootstrap included), not only once the
    // transport starts: idle/browse keeps the lane crumb because there is no
    // single title to contradict. Post-play still owns that title. Use the
    // shared identity resolver so anime films and YouTube videos keep their
    // content identity independently of their movie/series structure.
    const titleCommitted =
      isActivePlayback ||
      rootStatus === "loading" ||
      rootStatus === "resolving" ||
      currentViewLabel === "post-playback" ||
      currentViewLabel === "playback";
    const kind = resolveContentKind(state.currentTitle, state.mode, {
      providerId: streamProviderId ?? state.provider,
    });
    const laneCrumb = titleCommitted
      ? kind === "video"
        ? formatSessionLaneLabel("youtube")
        : kind
      : formatSessionLaneLabel(state.mode);
    crumbParts.push(laneCrumb, providerCrumb);
  }
  if (!isActivePlayback) {
    if (streak !== undefined && streak >= 2) {
      crumbParts.push(`🔥 ${streak}d`);
    }
    // Only states the user can act on earn a crumb: "disconnected" is the
    // default for most people and would be permanent noise.
    // Glyph then word, like the 🔥 streak and 🔔 bell beside it — `sync✓` set
    // the state glyph flush against the label, where a narrow ambiguous-width
    // check read as a typo rather than a status. The glyph carries the state so
    // it survives a 16-colour terminal, and the word stays the same across all
    // four so the row is scannable.
    const syncCrumb: Record<string, string> = {
      ok: "🔄 sync",
      paused: "⏸ sync",
      warn: "⚠ sync",
      error: "✗ sync",
    };
    const syncLabel = syncHealth ? syncCrumb[syncHealth] : undefined;
    if (syncLabel) crumbParts.push(syncLabel);
    if (playlistCount !== undefined && playlistCount > 0) {
      crumbParts.push(`${playlistCount} up next`);
    }
    if (notificationCount !== undefined && notificationCount > 0) {
      crumbParts.push(
        newEpisodeNotificationCount !== undefined && newEpisodeNotificationCount > 0
          ? `🔔 ${newEpisodeNotificationCount} new`
          : `🔔 ${notificationCount}`,
      );
    }
  }
  const crumb = crumbParts.join(", ");

  // Alert: highest-priority transient signal, null when nothing is active
  let alert: RootStatusAlert | null = null;
  // The failure screen says it in full, so the alert would only repeat it as a code.
  if (state.playbackProblem && state.playbackStatus !== "error") {
    alert = {
      text: failureHeadline(state.playbackProblem),
      tone: state.playbackProblem.severity === "blocking" ? "error" : "warning",
    };
  } else if (state.autoplaySessionPaused) {
    alert = { text: "Autoplay is off", tone: "warning" };
  } else if (state.autoskipSessionPaused) {
    alert = { text: "Skipping is off", tone: "warning" };
  } else if (state.stopAfterCurrent) {
    alert = { text: "Stops after this episode", tone: "warning" };
  } else if (downloadStatus) {
    alert = { text: downloadStatus, tone: "info" };
  } else if (offlineMode && !isActivePlayback) {
    alert = { text: "Offline mode", tone: "info" };
  } else if (!networkAvailable && !offlineMode && !isActivePlayback) {
    // The companion states it and says what still works; with her off the
    // plain alert stands.
    alert = {
      text: kannaText("offline", companionMode(), 0) ?? "No connection. Downloads still play",
      tone: "warning",
    };
  }
  // Standing notification count is NOT an alert — the alert slot is reserved for
  // transient alarms (playback problem, autoplay paused, download progress).
  // The 🔔 bell in the crumb already carries the count, and /notifications opens
  // them; surfacing a persistent "N notifications · /notifications" line here
  // just duplicated the bell and never went away.

  return {
    header: {
      label: headerLabel,
      tone: shellOffline ? "warning" : headerTone(rootStatus),
    },
    crumb,
    alert,
  };
}
