import type { Container } from "@/container";
import type { SyncAdapter } from "@/services/sync/SyncAdapter";
import type { SyncPushSummary } from "@/services/sync/SyncService";
import type { SyncCapabilities } from "@/services/sync/types";
import type { JsonValue } from "@kunai/types";

import type { PhoneSync, PhoneSyncTracker, PhoneSyncTrackerState } from "./phone-types";

type TrackerStateSummary = {
  readonly state: PhoneSyncTrackerState;
  readonly username?: string;
};
type PhoneSyncDraft = { -readonly [K in keyof PhoneSync]: PhoneSync[K] };

type PhoneSyncAdapter = Pick<
  SyncAdapter,
  "id" | "displayName" | "capabilities" | "getConnection" | "connect" | "disconnect"
>;

export type PhoneSyncDeps = {
  readonly syncService: Pick<
    Container["syncService"],
    "syncNow" | "resumeAfterReauth" | "deliverSoon"
  > & {
    readonly adapters: readonly PhoneSyncAdapter[];
  } & Partial<Pick<Container["syncService"], "getStatus">>;
  readonly historyRepository: Pick<Container["historyRepository"], "listRecent">;
  readonly config: Pick<Container["config"], "getRaw" | "update" | "save">;
  /** False on iPhone where Scriptable cannot finish an interactive OAuth sign-in. */
  readonly canSignIn: boolean;
  readonly unavailableNote?: string;
};

function isTrackerId(value: JsonValue | undefined): value is "anilist" | "tmdb" {
  return value === "anilist" || value === "tmdb";
}

function trackerState(
  adapter: Pick<SyncAdapter, "getConnection">,
  enabled: boolean,
): TrackerStateSummary {
  const connection = adapter.getConnection();
  if (connection.state === "connected") {
    const state = enabled ? "connected" : "paused";
    return connection.username ? { state, username: connection.username } : { state };
  }
  if (connection.state === "unavailable" && connection.savedSession) {
    return { state: "paused" };
  }
  if (connection.state === "needs-reauth") return { state: "needs-reauth" };
  if (connection.state === "unavailable") return { state: "unavailable" };
  return { state: "disconnected" };
}

function describeSummary(summary: SyncPushSummary): string {
  if (summary.connected === 0) return "No services connected.";
  if (summary.failed > 0) {
    return `${summary.failed} failed.${summary.failures[0] ? ` ${summary.failures[0]}` : ""}`;
  }
  return `Synced ${summary.succeeded} item${summary.succeeded === 1 ? "" : "s"}.`;
}

async function setTrackerEnabled(
  config: PhoneSyncDeps["config"],
  id: "anilist" | "tmdb",
  capabilities: SyncCapabilities,
  enabled: boolean,
  linking: boolean,
): Promise<void> {
  const sync = config.getRaw().sync;
  const current = sync[id];
  const next =
    linking && enabled
      ? {
          ...current,
          enabled: true,
          trackWatched: capabilities.episodeProgress || current.trackWatched,
          syncList:
            capabilities.watchlistMembership || capabilities.favoriteMembership || current.syncList,
        }
      : { ...current, enabled };
  await config.update({ sync: { ...sync, [id]: next } });
  await config.save();
}

export const REMOTE_ACCOUNTS_NOTE = "Connect accounts in Kunai on the computer.";

export type PhoneSyncScope = { readonly local?: boolean };

export function createPhoneSync(deps: PhoneSyncDeps) {
  let pendingAuthUrl: string | undefined;

  function status(message?: string, scope?: PhoneSyncScope): PhoneSync {
    const local = scope?.local !== false;
    const syncConfig = deps.config.getRaw().sync;
    const trackers: PhoneSyncTracker[] = deps.syncService.adapters
      .filter((adapter): adapter is PhoneSyncAdapter & { readonly id: "anilist" | "tmdb" } =>
        isTrackerId(adapter.id),
      )
      .map((adapter): PhoneSyncTracker => {
        const enabled = syncConfig[adapter.id]?.enabled ?? false;
        const { state, username } = trackerState(adapter, enabled);
        const base: PhoneSyncTracker = {
          id: adapter.id,
          name: adapter.displayName,
          state,
          enabled,
        };
        return username ? { ...base, username } : base;
      });
    const pending = deps.syncService.getStatus?.().pending ?? 0;
    const result: PhoneSyncDraft = {
      canSignIn: local && deps.canSignIn,
      canDisconnect: local,
      trackers,
      pending,
    };
    if (!local) result.note = REMOTE_ACCOUNTS_NOTE;
    else if (deps.unavailableNote) result.note = deps.unavailableNote;
    if (message) result.message = message;
    if (local && pendingAuthUrl) result.authUrl = pendingAuthUrl;
    return result;
  }

  async function connect(
    id: JsonValue | undefined,
    signal: AbortSignal,
    scope?: PhoneSyncScope,
  ): Promise<PhoneSync | { readonly error: string; readonly status: number }> {
    if (scope?.local === false) {
      return { error: REMOTE_ACCOUNTS_NOTE, status: 403 };
    }
    if (!deps.canSignIn) {
      return { error: deps.unavailableNote ?? "Sign-in is not available here.", status: 400 };
    }
    if (!isTrackerId(id)) return { error: "Unknown tracker.", status: 400 };
    const adapter = deps.syncService.adapters.find((item) => item.id === id);
    if (!adapter) return { error: "Tracker is not available.", status: 404 };
    if (adapter.getConnection().state === "connected") {
      await setTrackerEnabled(deps.config, id, adapter.capabilities, true, false);
      return status(`${adapter.displayName} is already connected.`);
    }
    let result: Awaited<ReturnType<typeof adapter.connect>>;
    try {
      result = await adapter.connect({
        signal,
        onAuthUrl: (url) => {
          if (url.startsWith("https://")) pendingAuthUrl = url;
        },
      });
    } finally {
      pendingAuthUrl = undefined;
    }
    if (signal.aborted) return { error: "Cancelled.", status: 499 };
    if (!result.ok) return { error: result.error, status: 400 };
    await setTrackerEnabled(deps.config, id, adapter.capabilities, true, true);
    const resumed = deps.syncService.resumeAfterReauth(adapter.id);
    if (resumed > 0) deps.syncService.deliverSoon();
    return status(`Connected to ${adapter.displayName}.`);
  }

  async function pause(
    id: JsonValue | undefined,
    paused: boolean,
    scope?: PhoneSyncScope,
  ): Promise<PhoneSync | { readonly error: string; readonly status: number }> {
    if (!isTrackerId(id)) return { error: "Unknown tracker.", status: 400 };
    const adapter = deps.syncService.adapters.find((item) => item.id === id);
    if (!adapter) return { error: "Tracker is not available.", status: 404 };
    await setTrackerEnabled(deps.config, id, adapter.capabilities, !paused, false);
    if (!paused) deps.syncService.deliverSoon();
    return status(
      paused ? `${adapter.displayName} paused.` : `${adapter.displayName} resumed.`,
      scope,
    );
  }

  async function disconnect(
    id: JsonValue | undefined,
    signal: AbortSignal,
    scope?: PhoneSyncScope,
  ): Promise<PhoneSync | { readonly error: string; readonly status: number }> {
    if (scope?.local === false) {
      return { error: REMOTE_ACCOUNTS_NOTE, status: 403 };
    }
    if (!isTrackerId(id)) return { error: "Unknown tracker.", status: 400 };
    const adapter = deps.syncService.adapters.find((item) => item.id === id);
    if (!adapter) return { error: "Tracker is not available.", status: 404 };
    await adapter.disconnect({ signal });
    await setTrackerEnabled(deps.config, id, adapter.capabilities, false, false);
    return status(`Disconnected from ${adapter.displayName}.`);
  }

  async function push(scope?: PhoneSyncScope): Promise<PhoneSync> {
    const entries = deps.historyRepository.listRecent(20);
    const result = await deps.syncService.syncNow(entries);
    const note =
      result.status === "already-running"
        ? "Already sending. The rest will follow."
        : describeSummary(result.summary);
    return status(note, scope);
  }

  return { status, connect, pause, disconnect, push };
}
