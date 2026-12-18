import {
  buildPickerActionContext,
  chooseFromListShell,
  type ShellOption,
} from "@/app-shell/pickers";
import type { Container } from "@/container";
import type { SyncPushSummary } from "@/services/sync/SyncService";
import { canDisconnect } from "@/services/sync/types";

import { openTrackerConnectShell } from "../tracker-connect-shell";
import { disconnectNamedTracker } from "./tracker-connect";

/** One phrasing for a drained batch, so connect and sync-now cannot disagree. */
function describeSyncSummary(summary: SyncPushSummary): string {
  if (summary.connected === 0) return "No services connected.";
  if (summary.failed > 0) {
    return `Sync finished with ${summary.failed} failed operation(s).${summary.failures[0] ? ` ${summary.failures[0]}` : ""}`;
  }
  return `Synced ${summary.succeeded} operation(s) to ${summary.connected} service${summary.connected === 1 ? "" : "s"}.`;
}

export async function handleSync(container: Container): Promise<"handled"> {
  const { syncService } = container;
  const actionContext = buildPickerActionContext({ container, taskLabel: "Sync" });

  while (true) {
    const adapters = syncService.adapters;

    type SyncAction =
      | { type: "connect"; id: string }
      | { type: "disconnect"; id: string }
      | { type: "push-now" }
      | { type: "back" };

    const options: ShellOption<SyncAction>[] = [
      ...adapters.map((adapter) => {
        const connection = adapter.getConnection();
        if (connection.state === "unavailable" && connection.savedSession) {
          return {
            value: { type: "disconnect", id: adapter.id } as const,
            label: `${adapter.displayName}  ·  sync paused`,
            detail: "Select to disconnect locally",
          };
        }
        const who = connection.state === "connected" ? connection.username : undefined;
        // A refused credential is offered for reconnection, not disconnection:
        // the account is still linked, it just cannot be written to.
        const action: SyncAction =
          connection.state === "connected"
            ? { type: "disconnect", id: adapter.id }
            : { type: "connect", id: adapter.id };
        const label =
          connection.state === "connected"
            ? `${adapter.displayName}  ·  connected${who ? ` as @${who}` : ""}`
            : connection.state === "needs-reauth"
              ? `${adapter.displayName}  ·  sign-in expired`
              : `${adapter.displayName}  ·  not connected`;
        return {
          value: action,
          label,
          detail:
            connection.state === "connected"
              ? "Select to disconnect"
              : connection.state === "needs-reauth"
                ? "Queued changes are held until you sign in again"
                : "Select to connect",
        };
      }),
      { value: { type: "push-now" }, label: "Sync now" },
      { value: { type: "back" }, label: "Back" },
    ];

    const connectedCount = adapters.filter((a) => a.getConnection().state === "connected").length;
    const subtitle =
      connectedCount > 0
        ? `${connectedCount} service${connectedCount === 1 ? "" : "s"} connected`
        : "No sync services connected. Select a service to link your account.";

    const picked = await chooseFromListShell({
      title: "Sync",
      subtitle,
      actionContext,
      options,
    });

    if (!picked || picked.type === "back") return "handled";

    if (picked.type === "push-now") {
      // Use historyRepository directly to get HistoryProgress — no lossy adapter mapping.
      const entries = container.historyRepository.listRecent(20);

      container.stateManager.dispatch({
        type: "SET_PLAYBACK_FEEDBACK",
        note: `Syncing ${entries.length} entries…`,
      });

      // One call for the whole batch. The old loop pushed each entry through a
      // per-entry compatibility path, which bypassed the outbox entirely: work
      // that failed was simply lost instead of being retried.
      const result = await syncService.syncNow(entries);

      container.stateManager.dispatch({
        type: "SET_PLAYBACK_FEEDBACK",
        note:
          result.status === "already-running"
            ? `Sync already running; ${result.enqueued} new operation(s) remain pending.`
            : describeSyncSummary(result.summary),
      });
      continue;
    }

    if (picked.type === "connect") {
      const adapter = adapters.find((a) => a.id === picked.id);
      if (!adapter) continue;
      await openTrackerConnectShell(container, adapter.id);
      continue;
    }

    if (picked.type === "disconnect") {
      const adapter = adapters.find((a) => a.id === picked.id);
      if (!adapter) continue;

      const confirm = await chooseFromListShell({
        title: `Disconnect ${adapter.displayName}?`,
        subtitle: "Your local history will be kept",
        actionContext,
        options: [
          { value: true, label: `Yes, disconnect ${adapter.displayName}` },
          { value: false, label: "Cancel" },
        ],
      });

      if (confirm) {
        await disconnectNamedTracker(container, adapter);
      }
      continue;
    }
  }
}

export async function handleSyncConnectAniList(container: Container): Promise<"handled"> {
  await openTrackerConnectShell(container, "anilist");
  return "handled";
}

export async function handleSyncConnectTmdb(container: Container): Promise<"handled"> {
  await openTrackerConnectShell(container, "tmdb");
  return "handled";
}

export async function handleSyncDisconnect(container: Container): Promise<"handled"> {
  const connected = container.syncService.adapters.filter((adapter) =>
    canDisconnect(adapter.getConnection()),
  );
  if (connected.length === 0) {
    container.stateManager.dispatch({
      type: "SET_PLAYBACK_FEEDBACK",
      note: "No connected sync services to disconnect.",
    });
    return "handled";
  }
  const picked = await chooseFromListShell({
    title: "Disconnect sync",
    subtitle: "Choose the connected account to remove from this device",
    actionContext: buildPickerActionContext({ container, taskLabel: "Disconnect sync" }),
    options: connected.map((adapter) => {
      const connection = adapter.getConnection();
      return {
        value: adapter.id,
        label: `Disconnect ${adapter.displayName}`,
        detail: connection.state === "connected" ? connection.username : undefined,
      };
    }),
  });
  const adapter = connected.find((candidate) => candidate.id === picked);
  if (!adapter) return "handled";
  await disconnectNamedTracker(container, adapter);
  return "handled";
}
