import { describe, expect, test } from "bun:test";

import { RootIdleShell } from "@/app-shell/root-status-shells";
import type { SessionState } from "@/domain/session/SessionState";
import type { TitleInfo } from "@/domain/types";
import React from "react";

import { CAPTURE_WIDTHS, captureFrame } from "../../harness/render-capture";

const TITLE: TitleInfo = { id: "tmdb:1", type: "series", name: "The Rookie" };

function idleState(overrides: Partial<SessionState> = {}): SessionState {
  return {
    mode: "series",
    view: "home",
    currentTitle: null,
    currentEpisode: null,
    searchState: "idle",
    searchQuery: "",
    ...overrides,
  } as SessionState;
}

function frame(state: SessionState): string {
  return captureFrame(<RootIdleShell state={state} />, { columns: CAPTURE_WIDTHS.medium });
}

describe("RootIdleShell", () => {
  test("a selected title awaiting playback shows the preparing loader", () => {
    // SELECT_TITLE sets view:"details" with playbackStatus idle; this window is
    // the resolve gap that previously showed a static, loader-less screen.
    const out = frame(idleState({ currentTitle: TITLE, view: "details" }));
    expect(out).toContain("The Rookie");
    expect(out).toContain("Getting ready…");
  });

  test("between two episodes the title keeps its place, and nothing else is drawn", () => {
    const out = frame(
      idleState({
        currentTitle: TITLE,
        view: "playback",
        currentEpisode: { season: 2, episode: 5 },
      }),
    );
    expect(out).toContain("The Rookie");
    expect(out).toContain("Season 2, episode 5");
    expect(out).not.toContain("/history");
    expect(out).not.toContain("Getting ready");
  });

  test("a bootstrap search still shows the searching loader", () => {
    const out = frame(idleState({ view: "search", searchState: "loading", searchQuery: "dune" }));
    expect(out).toContain("Searching dune");
    expect(out).not.toContain("Getting ready");
  });

  test("nothing is drawn before the first page", () => {
    const out = frame(idleState());
    expect(out.trim()).toBe("");
  });
});
