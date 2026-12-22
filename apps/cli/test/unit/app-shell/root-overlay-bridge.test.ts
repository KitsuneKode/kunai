import { describe, expect, test } from "bun:test";

import {
  getNotificationDetailsPending,
  stageNotificationDetailsItem,
  subscribeNotificationDetails,
  takeNotificationDetailsItem,
} from "@/app-shell/root-overlay-bridge";
import type { Container } from "@/container";

function createOverlayContainer(): Container {
  let activeModals: Array<{ type: string }> = [];
  const listeners = new Set<(state: { activeModals: typeof activeModals }) => void>();

  const stateManager = {
    getState: () => ({ activeModals }),
    dispatch: (event: { type: string; overlay?: { type: string } }) => {
      if (event.type === "OPEN_OVERLAY" && event.overlay) {
        activeModals = [...activeModals, event.overlay];
      }
      if (event.type === "REPLACE_TOP_OVERLAY" && event.overlay) {
        activeModals = [...activeModals.slice(0, -1), event.overlay];
      }
      if (event.type === "CLOSE_TOP_OVERLAY") {
        activeModals = activeModals.slice(0, -1);
      }
      for (const listener of listeners) {
        listener({ activeModals });
      }
    },
    subscribe: (listener: (state: { activeModals: typeof activeModals }) => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };

  return { stateManager } as unknown as Container;
}

describe("root-overlay-bridge", () => {
  test("details intent notifies subscribers and clears on take", () => {
    let pending = false;
    const unsubscribe = subscribeNotificationDetails(() => {
      pending = getNotificationDetailsPending();
    });

    stageNotificationDetailsItem({
      mediaKind: "series",
      titleId: "tmdb:9",
      title: "Details Target",
      season: 1,
      episode: 3,
    });

    expect(pending).toBe(true);
    expect(takeNotificationDetailsItem()?.title).toBe("Details Target");
    expect(getNotificationDetailsPending()).toBe(false);
    unsubscribe();
  });

  test("openRootOwnedOverlay pushes a different overlay type on top of an open modal", async () => {
    const { openRootOwnedOverlay } = await import("@/app-shell/root-overlay-bridge");
    const container = createOverlayContainer();
    container.stateManager.dispatch({
      type: "OPEN_OVERLAY",
      overlay: { type: "notifications" },
    });

    const opened = openRootOwnedOverlay(container, { type: "help" });
    await Promise.resolve();
    expect(container.stateManager.getState().activeModals.map((m) => m.type)).toEqual([
      "notifications",
      "help",
    ]);
    container.stateManager.dispatch({ type: "CLOSE_TOP_OVERLAY" });
    await opened;
    expect(container.stateManager.getState().activeModals.map((m) => m.type)).toEqual([
      "notifications",
    ]);
  });
});
