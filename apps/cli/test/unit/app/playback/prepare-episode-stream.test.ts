import { describe, expect, test } from "bun:test";

import { watchHighlightedEpisode } from "@/app/playback/prepare-episode-stream";
import { SessionStateManagerImpl } from "@/domain/session/SessionStateManager";

function openList() {
  // SAFETY: deliberately partial test stub — these actions log nothing.
  const stateManager = new SessionStateManagerImpl({ logger: { debug() {} } as never });
  const timers = new Set<() => void>();
  const rested: { at: { season: number; episode: number }; signal: AbortSignal }[] = [];
  stateManager.dispatch({
    type: "OPEN_PICKER",
    picker: {
      type: "episode_picker",
      id: "list",
      season: 2,
      initialIndex: 0,
      options: [1, 2, 3].map((episode) => ({ value: `${episode}`, label: `Episode ${episode}` })),
    },
  });
  const stop = watchHighlightedEpisode({
    stateManager,
    onRest: (at, signal) => rested.push({ at, signal }),
    startTimer: (run) => {
      timers.add(run);
      return () => timers.delete(run);
    },
  });
  const wait = () => {
    for (const run of timers) {
      timers.delete(run);
      run();
    }
  };
  const move = () => stateManager.dispatch({ type: "MOVE_PICKER_SELECTION", id: "list", delta: 1 });
  return { stateManager, rested, stop, wait, move };
}

describe("watching the highlighted episode", () => {
  test("prepares only the episode the cursor stayed on", () => {
    const { rested, wait, move } = openList();
    move();
    move();
    wait();
    expect(rested.map(({ at }) => at)).toEqual([{ season: 2, episode: 3 }]);
  });

  test("moving on ends what was being prepared", () => {
    const { rested, wait, move } = openList();
    wait();
    expect(rested[0]?.signal.aborted).toBe(false);
    move();
    expect(rested[0]?.signal.aborted).toBe(true);
    wait();
    expect(rested[1]?.at).toEqual({ season: 2, episode: 2 });
  });

  test("a filter counts the rows that are shown", () => {
    const { stateManager, rested, wait } = openList();
    stateManager.dispatch({ type: "UPDATE_PICKER_FILTER", id: "list", filterQuery: "Episode 3" });
    wait();
    expect(rested.map(({ at }) => at.episode)).toEqual([3]);
  });

  test("closing the list ends the work and starts nothing new", () => {
    const { stateManager, rested, wait, stop } = openList();
    wait();
    stateManager.dispatch({ type: "CANCEL_PICKER", id: "list" });
    expect(rested[0]?.signal.aborted).toBe(true);
    stop();
    wait();
    expect(rested).toHaveLength(1);
  });
});
