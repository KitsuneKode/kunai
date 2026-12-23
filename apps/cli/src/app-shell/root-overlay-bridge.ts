import type { Container } from "@/container";
import type { MediaItemIdentity } from "@/domain/media/media-item-identity";
import type { OverlayState } from "@/domain/session/SessionState";

export type RootOwnedOverlay = Extract<
  OverlayState,
  {
    type:
      | "help"
      | "about"
      | "diagnostics"
      | "notifications"
      | "calendar"
      | "provider_picker"
      | "history"
      | "queue"
      | "saved"
      | "settings";
  }
>;

let pendingDetailsItem: MediaItemIdentity | null = null;
const detailsListeners = new Set<() => void>();

export function subscribeNotificationDetails(listener: () => void): () => void {
  detailsListeners.add(listener);
  return () => {
    detailsListeners.delete(listener);
  };
}

export function getNotificationDetailsPending(): boolean {
  return pendingDetailsItem !== null;
}

export function stageNotificationDetailsItem(item: MediaItemIdentity): void {
  pendingDetailsItem = item;
  for (const listener of detailsListeners) {
    listener();
  }
}

export function takeNotificationDetailsItem(): MediaItemIdentity | null {
  const item = pendingDetailsItem;
  pendingDetailsItem = null;
  return item;
}

export async function openRootOwnedOverlay(
  container: Container,
  overlay: RootOwnedOverlay,
): Promise<void> {
  const { stateManager } = container;

  // OPEN_OVERLAY pushes a different type and replaces only the same type
  // (see shouldReplaceOpenOverlay). Never REPLACE_TOP across types — that
  // erases Esc history (e.g. notifications → help cannot return to inbox).
  stateManager.dispatch({
    type: "OPEN_OVERLAY",
    overlay,
  });
  await new Promise<void>((resolve) => {
    const unsubscribe = stateManager.subscribe((state) => {
      const top = state.activeModals.at(-1);
      if (!top || top.type !== overlay.type) {
        unsubscribe();
        resolve();
      }
    });
  });
}

export type DiagnosticsOverlayPreparation = {
  readonly recordMemorySample: (container: Container, source: string) => void;
  readonly runYoutubeProbes: (container: Container) => Promise<void>;
};

async function loadDiagnosticsOverlayPreparation(): Promise<DiagnosticsOverlayPreparation> {
  const [{ recordDiagnosticsPanelMemorySample }, { runYoutubeDiagnosticsProbes }] =
    await Promise.all([
      import("./diagnostics-panel-source"),
      import("@/services/youtube/youtube-diagnostics-probes"),
    ]);
  return {
    recordMemorySample: recordDiagnosticsPanelMemorySample,
    runYoutubeProbes: async (container) => {
      // Probe results are recorded as normal diagnostic events; the overlay
      // reconstructs YouTube evidence via extractYoutubeProbeFromEvents.
      await runYoutubeDiagnosticsProbes(container);
    },
  };
}

export async function openDiagnosticsOverlay(
  container: Container,
  source: string,
  load: () => Promise<DiagnosticsOverlayPreparation> = loadDiagnosticsOverlayPreparation,
): Promise<void> {
  const preparation = await load();
  preparation.recordMemorySample(container, source);

  // Do not await the probes. They spawn yt-dlp and make a live HTTP request to
  // an Invidious instance, each bounded at 8s, so awaiting them here meant an
  // unreachable instance held the panel closed for eight seconds with nothing
  // on screen. The overlay never needed the wait: the probes record ordinary
  // diagnostic events and the surface reconstructs them through
  // extractYoutubeProbeFromEvents, so the evidence fills in when it lands.
  void preparation.runYoutubeProbes(container).catch(() => {
    // Probe failures are already recorded as diagnostic events; a rejection
    // here must not surface as an unhandled rejection.
  });

  await openRootOwnedOverlay(container, { type: "diagnostics" });
}
