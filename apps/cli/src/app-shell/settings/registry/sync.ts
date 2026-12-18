import { TMDB_CONNECT_HINT } from "@/services/sync/auth-contract";
import { describePauseState, pauseUntil, resolvePauseState } from "@/services/sync/sync-pause";
import type { SyncAdapter } from "@/services/sync/SyncAdapter";
import { canDisconnect, type ConnectionState, type TrackerId } from "@/services/sync/types";

import { connectNamedTracker, disconnectNamedTracker } from "../../workflows/tracker-connect";
import type { SettingRowDef, SettingsRegistryContext } from "../types";

/**
 * The sync page reads two typed projections and nothing else: what each adapter
 * says it can do, and whether its authorization is available. It never touches
 * `process.env`, never imports a credential, and never inspects adapter
 * internals — otherwise settings and the adapters end up with two different
 * opinions about what is connectable, and the one the user sees is the wrong one.
 */

interface ConnectionSummary {
  detail: string;
  tone: "success" | "warning" | "info";
}

function connectionSummary(connection: ConnectionState): ConnectionSummary {
  switch (connection.state) {
    case "connected":
      return {
        detail: connection.username ? `connected as @${connection.username}` : "connected",
        tone: "success",
      };
    case "needs-reauth":
      return {
        detail: "sign-in expired — queued changes are held until you connect again",
        tone: "warning",
      };
    case "unavailable":
      return { detail: "Sync unavailable", tone: "warning" };
    case "disconnected":
      return { detail: "not connected", tone: "info" };
  }
}

/** What each tracker actually writes, phrased from its declared capabilities. */
function capabilitySummary(adapter: SyncAdapter): string {
  const parts: string[] = [];
  if (adapter.capabilities.episodeProgress) parts.push("episode progress");
  if (adapter.capabilities.watchlistMembership) parts.push("watchlist");
  if (adapter.capabilities.favoriteMembership) parts.push("favourites");
  return parts.length > 0 ? parts.join(", ") : "nothing yet";
}

function unavailableDetail(ctx: SettingsRegistryContext, tracker: TrackerId): string | null {
  const availability = ctx.sync.authAvailability[tracker];
  if (availability.available) return null;
  if (tracker === "tmdb") return TMDB_CONNECT_HINT;
  return `unavailable: ${availability.reason}`;
}

const PAUSE_CHOICES = [
  { value: "resume", label: "Resume now", detail: "Deliver everything that queued up" },
  { value: "1h", label: "Pause for 1 hour", detail: "Keep queueing, deliver later" },
  { value: "8h", label: "Pause for 8 hours", detail: "Keep queueing, deliver later" },
  { value: "tomorrow", label: "Pause until tomorrow", detail: "Resumes at 9am" },
] as const;

function trackerRows(ctx: SettingsRegistryContext, adapter: SyncAdapter): SettingRowDef[] {
  const tracker = adapter.id;
  const connection = adapter.getConnection();
  const summary = connectionSummary(connection);
  const unavailable = unavailableDetail(ctx, tracker);
  const removable = canDisconnect(connection);

  return [
    {
      kind: "status",
      id: `sync:${tracker}:status`,
      label: adapter.displayName,
      detail: unavailable ?? `${summary.detail} · writes ${capabilitySummary(adapter)}`,
      tone: unavailable ? "warning" : summary.tone,
    },
    {
      kind: "action",
      id: `sync:${tracker}:connection`,
      label: removable ? `Disconnect ${adapter.displayName}` : `Connect ${adapter.displayName}`,
      detail: removable
        ? "Sign out locally. Your history and queued changes are kept."
        : unavailable
          ? "Authorization is not available. See the status above."
          : "Opens your browser to approve. Nothing to configure.",
      ...(removable ? { tone: "danger" as const } : {}),
      cancellable: true,
      run: async (context, options) => {
        const service = context.container.syncService;
        const target = service.adapters.find((candidate) => candidate.id === tracker);
        if (!target) return `${adapter.displayName} is not available.`;
        // A caller that predates the cancellable contract still gets a real
        // signal object; nothing aborts it, which is the old behaviour.
        const fallbackController = new AbortController();
        const signal = options?.signal ?? fallbackController.signal;

        if (canDisconnect(target.getConnection())) {
          await disconnectNamedTracker(context.container, target, { signal });
          return `Disconnected ${adapter.displayName}.`;
        }

        const outcome = await connectNamedTracker(context.container, tracker, {
          signal,
          onPrompt: (message) => options?.onStatus(message),
        });
        if (outcome.status === "cancelled") return `${adapter.displayName} connection cancelled.`;
        if (outcome.status === "failed") return `${adapter.displayName}: ${outcome.error}`;
        if (outcome.status === "unavailable") return `${adapter.displayName} is not available.`;
        const now = target.getConnection();
        const who = now.state === "connected" && now.username ? ` as @${now.username}` : "";
        return `Connected to ${adapter.displayName}${who}.`;
      },
    },
    {
      kind: "boolean",
      id: `sync:${tracker}:enabled`,
      effectTiming: "immediate",
      configKeys: ["sync"],
      label: `${adapter.displayName} sync`,
      detail: "Off means never. To stop delivery for a while, use Pause sync instead.",
      read: (config) => config.sync[tracker].enabled,
      write: (config, value) => ({
        ...config,
        sync: { ...config.sync, [tracker]: { ...config.sync[tracker], enabled: value } },
      }),
    },
    {
      kind: "boolean",
      id: `sync:${tracker}:trackWatched`,
      effectTiming: "immediate",
      configKeys: ["sync"],
      label: "Send episode progress",
      detail: adapter.capabilities.episodeProgress
        ? "Push what you have watched as you watch it"
        : `${adapter.displayName} has no episode-progress API; this does nothing here`,
      // Gated on the declared capability rather than on the tracker's name, so
      // a control can never be offered for something no code path delivers.
      gate: { predicate: () => adapter.capabilities.episodeProgress },
      read: (config) => config.sync[tracker].trackWatched,
      write: (config, value) => ({
        ...config,
        sync: { ...config.sync, [tracker]: { ...config.sync[tracker], trackWatched: value } },
      }),
    },
    {
      kind: "boolean",
      id: `sync:${tracker}:syncList`,
      effectTiming: "immediate",
      configKeys: ["sync"],
      label: "Send watchlist and favourites",
      detail: `Mirror w (watchlist) and f (favourite) to ${adapter.displayName}`,
      gate: {
        predicate: () =>
          adapter.capabilities.watchlistMembership || adapter.capabilities.favoriteMembership,
      },
      read: (config) => config.sync[tracker].syncList,
      write: (config, value) => ({
        ...config,
        sync: { ...config.sync, [tracker]: { ...config.sync[tracker], syncList: value } },
      }),
    },
  ];
}

export function syncSettingsRows(ctx: SettingsRegistryContext): SettingRowDef[] {
  const status = ctx.sync.status;
  const pause = resolvePauseState(ctx.config.sync.pausedUntil);

  const backlog =
    status.pending > 0 ? `${status.pending} change${status.pending === 1 ? "" : "s"} queued` : null;
  // Dead-lettered rows are the one state nothing else reports: they are never
  // due, never reclaimed, and never counted in `pending`, so a page that only
  // knew about the backlog showed "up to date" while changes sat permanently
  // undelivered. They outrank the backlog because they need a decision.
  const stuck =
    status.deadLettered > 0
      ? `${status.deadLettered} change${status.deadLettered === 1 ? "" : "s"} could not be delivered`
      : null;
  const overallDetail =
    describePauseState(pause) ??
    (status.needsReauth > 0
      ? "a tracker needs signing in again"
      : (stuck ?? (status.connected === 0 ? "no trackers connected" : (backlog ?? "up to date"))));

  return [
    {
      kind: "subheading",
      id: "subheading:sync",
      label: "Tracker Sync",
      // Reachable, and honest about its state: the delivery path is covered by
      // tests but has not yet been verified against a live tracker account.
      detail: "Experimental · mirror what you watch to AniList and TMDB",
    },
    {
      kind: "status",
      id: "sync:status",
      label: "Sync status",
      // Backlog is worth saying even while paused: it is the reassurance that
      // pausing did not throw anything away.
      detail: pause.paused && backlog ? `${overallDetail} · ${backlog}` : overallDetail,
      tone:
        status.health === "error" || stuck
          ? "error"
          : status.health === "ok"
            ? "success"
            : status.health === "warn" || status.health === "paused"
              ? "warning"
              : "info",
    },
    {
      kind: "submenu",
      id: "sync:pause",
      effectTiming: "immediate",
      configKeys: ["sync"],
      label: "Pause sync",
      detail: "Hold delivery for a while. Changes keep queueing and go out on resume.",
      summarize: (config) =>
        describePauseState(resolvePauseState(config.sync.pausedUntil)) ?? "off",
      buildChoices: () => [...PAUSE_CHOICES],
      onPick: (config, value) => ({
        ...config,
        sync: {
          ...config.sync,
          pausedUntil:
            value === "resume" ? null : pauseUntil(value as "1h" | "8h" | "tomorrow", new Date()),
        },
      }),
    },
    ...ctx.sync.adapters.flatMap((adapter) => trackerRows(ctx, adapter)),
  ];
}
