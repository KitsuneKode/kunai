import { describe, expect, test } from "bun:test";

import { useSessionSelector } from "@/app-shell/use-session-selector";
import type { StateTransition } from "@/domain/session/SessionState";
import type { SessionStateManager } from "@/domain/session/SessionStateManager";
import type { StreamInfo } from "@/domain/types";
import { Text } from "ink";
import React, { act } from "react";

import { render } from "../../../harness/render-capture";
import { createTestStateManager } from "../../../helpers/session-state";

function observedTransitions() {
  const stateManager = createTestStateManager();
  const transitions: StateTransition["type"][] = [];
  const unsubscribe = stateManager.subscribe((_state, transition) => {
    transitions.push(transition.type);
  });
  return { stateManager, transitions, unsubscribe };
}

describe("SessionStateManager unchanged-state bailout", () => {
  test("repeated identical playback status dispatches notify once", () => {
    const { stateManager, transitions, unsubscribe } = observedTransitions();

    stateManager.dispatch({ type: "SET_PLAYBACK_STATUS", status: "playing" });
    const afterFirst = stateManager.getState();
    stateManager.dispatch({ type: "SET_PLAYBACK_STATUS", status: "playing" });
    stateManager.dispatch({ type: "SET_PLAYBACK_STATUS", status: "playing" });

    expect(transitions).toEqual(["SET_PLAYBACK_STATUS"]);
    expect(stateManager.getState()).toBe(afterFirst);
    unsubscribe();
  });

  test("repeated identical playback feedback dispatches notify once", () => {
    const { stateManager, transitions, unsubscribe } = observedTransitions();

    stateManager.dispatch({ type: "SET_PLAYBACK_FEEDBACK", detail: "buffering", note: "vidlink" });
    stateManager.dispatch({ type: "SET_PLAYBACK_FEEDBACK", detail: "buffering", note: "vidlink" });

    expect(transitions).toEqual(["SET_PLAYBACK_FEEDBACK"]);
    unsubscribe();
  });

  test("structurally equal stream replacements do not notify", () => {
    const { stateManager, transitions, unsubscribe } = observedTransitions();
    const stream = (playbackSubtitle: StreamInfo["playbackSubtitle"]): StreamInfo => ({
      url: "https://cdn.example/video.m3u8",
      headers: { referer: "https://provider.example/" },
      timestamp: 1_762_000_000_000,
      playbackSubtitle,
    });

    stateManager.dispatch({
      type: "SET_STREAM",
      stream: stream({ id: 1, visible: true, language: "en", title: "English" }),
    });
    stateManager.dispatch({
      type: "SET_STREAM",
      stream: stream({ id: 1, visible: true, language: "en", title: "English" }),
    });
    stateManager.dispatch({
      type: "SET_STREAM",
      stream: stream({ id: 2, visible: true, language: "ja", title: "Japanese" }),
    });

    expect(transitions).toEqual(["SET_STREAM", "SET_STREAM"]);
    unsubscribe();
  });

  test("a real feedback change still notifies", () => {
    const { stateManager, transitions, unsubscribe } = observedTransitions();

    stateManager.dispatch({ type: "SET_PLAYBACK_FEEDBACK", detail: "buffering" });
    stateManager.dispatch({ type: "SET_PLAYBACK_FEEDBACK", detail: "opening stream" });

    expect(transitions).toEqual(["SET_PLAYBACK_FEEDBACK", "SET_PLAYBACK_FEEDBACK"]);
    unsubscribe();
  });

  test("unchanged dispatches do not re-render a session subscriber", () => {
    const stateManager = createTestStateManager();
    let renders = 0;

    function Probe({ manager }: { readonly manager: SessionStateManager }) {
      const state = useSessionSelector(manager, (snapshot) => snapshot);
      renders += 1;
      return React.createElement(Text, null, state.playbackStatus);
    }

    const handle = render(React.createElement(Probe, { manager: stateManager }), {
      columns: 60,
      rows: 10,
    });
    try {
      expect(renders).toBe(1);

      act(() => {
        stateManager.dispatch({ type: "SET_PLAYBACK_FEEDBACK", detail: "buffering" });
      });
      expect(renders).toBe(2);

      act(() => {
        stateManager.dispatch({ type: "SET_PLAYBACK_FEEDBACK", detail: "buffering" });
        stateManager.dispatch({ type: "SET_PLAYBACK_FEEDBACK", detail: "buffering" });
      });
      expect(renders).toBe(2);
    } finally {
      handle.unmount();
    }
  });

  test("an explicitly unchanged reducer result does not notify", () => {
    const { stateManager, transitions, unsubscribe } = observedTransitions();

    stateManager.dispatch({ type: "SET_MODE", mode: "series", provider: "vidking" });

    expect(transitions).toEqual([]);
    unsubscribe();
  });
});
