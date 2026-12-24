import { afterEach, describe, expect, test } from "bun:test";

import { clearHomeRequest, goHome, isHomeRequested, type GoHomeDeps } from "@/app-shell/go-home";
import {
  forceSettleAllRootContent,
  mountRootContent,
  type RootContentKind,
} from "@/app-shell/root-content-state";
import type { SessionState } from "@/domain/session/SessionState";
import { createElement } from "react";

import { createTestStateManager } from "../../helpers/session-state";

const idle = createTestStateManager().getState();

function deps(state: Partial<SessionState> = {}) {
  const done: string[] = [];
  const input: GoHomeDeps = {
    stateManager: {
      getState: () => ({ ...idle, ...state }),
      dispatch: (event) => void done.push(event.type),
    },
    workControl: { cancelActive: (reason) => done.push(`cancel ${reason}`) > 0 },
    playerControl: {
      returnToSearchFromPlayback: async (reason) => done.push(`stop ${reason}`) > 0,
    },
  };
  return { input, done };
}

const mount = (kind: RootContentKind) =>
  mountRootContent<string>({
    kind,
    fallbackValue: "cancelled",
    renderContent: () => createElement("ink-box"),
  }).result;

afterEach(() => {
  forceSettleAllRootContent("test");
  clearHomeRequest();
});

describe("goHome", () => {
  test("asks Browse for its home and forgets the last search", () => {
    const { input, done } = deps();
    goHome(input);
    expect(isHomeRequested()).toBe(true);
    expect(done).toEqual(["RESET_SEARCH"]);
  });

  test("closes every page on top, not one at a time", () => {
    const { input, done } = deps({ activeModals: [{ type: "settings" }, { type: "help" }] });
    goHome(input);
    expect(done).toEqual(["CLOSE_ALL_OVERLAYS", "RESET_SEARCH"]);
  });

  test("a menu in the way is cancelled", async () => {
    const answer = mount("picker");
    goHome(deps().input);
    expect(await answer).toBe("cancelled");
  });

  test("after an episode it leaves for the search", async () => {
    const answer = mount("post-playback");
    goHome(deps().input);
    expect(await answer).toBe("back-to-search");
  });

  test("what is loading or playing stops first", () => {
    for (const playbackStatus of ["loading", "playing", "paused"] as const) {
      const { input, done } = deps({ playbackStatus });
      goHome(input);
      expect(done).toEqual(["RESET_SEARCH", "cancel go-home", "stop go-home"]);
    }
  });
});
