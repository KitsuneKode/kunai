import { describe, expect, test } from "bun:test";

import { runningSeries } from "@/app-shell/lists/up-next-list";
import {
  SERIES_ROW,
  shuffled,
  upNextArrangement,
  upNextGroups,
  upNextItems,
} from "@/app-shell/lists/up-next-model";
import { INTERRUPTING_QUEUE_PRIORITY } from "@/domain/queue/QueuePlanner";
import type { QueueEntry } from "@/services/storage/storage-read-models";

function entry(id: string, priority = 0): QueueEntry {
  return {
    id,
    title: id,
    mediaKind: "series",
    titleId: id,
    source: "manual",
    status: "pending",
    priority,
    queuePosition: 0,
    addedAt: "2026-05-27T00:00:00.000Z",
    sessionId: "s",
  };
}

const SERIES = { titleId: "dark", title: "Dark", part: "S1 E6", mediaKind: "series" } as const;
const front = (id: string) => entry(id, INTERRUPTING_QUEUE_PRIORITY);

describe("the order on screen is the order it plays", () => {
  test("the series runs to its end first, except for what was put in front of it", () => {
    const items = upNextItems([front("now"), entry("a"), entry("b")], SERIES);
    expect(items.map((item) => item.id)).toEqual(["now", SERIES_ROW, "a", "b"]);
    expect([...upNextGroups(items).values()]).toEqual(["Next", "Then", "After Dark", "After Dark"]);
  });

  test("with nothing playing there is only next and then", () => {
    const groups = upNextGroups(upNextItems([entry("a"), entry("b")], null));
    expect([...groups.values()]).toEqual(["Next", "Then"]);
  });
});

describe("moving a row", () => {
  const items = upNextItems([entry("a"), entry("b")], SERIES);

  test("past the series puts it in front of the next episode, and back takes it out", () => {
    expect(upNextArrangement(items, ["b", SERIES_ROW, "a"], "b")).toEqual({
      ids: ["b", "a"],
      ahead: 1,
    });
    expect(upNextArrangement(items, [SERIES_ROW, "b", "a"], "b")).toEqual({
      ids: ["b", "a"],
      ahead: 0,
    });
  });

  test("moving the series itself down lets more play first", () => {
    expect(upNextArrangement(items, ["a", "b", SERIES_ROW], SERIES_ROW)).toEqual({
      ids: ["a", "b"],
      ahead: 2,
    });
  });

  test("with nothing playing, a row joins or leaves the ones in front by where it lands", () => {
    const idle = upNextItems([front("x"), front("y"), entry("a")], null);
    expect(upNextArrangement(idle, ["a", "x", "y"], "a").ahead).toBe(3);
    expect(upNextArrangement(idle, ["y", "a", "x"], "x").ahead).toBe(1);
    expect(upNextArrangement(idle, ["y", "x", "a"], "y").ahead).toBe(2);
  });
});

describe("which series is running", () => {
  type State = Parameters<typeof runningSeries>[0];
  const state = (over: Partial<State> = {}): State => ({
    mode: "series",
    currentTitle: { id: "dark", name: "Dark", type: "series" },
    currentEpisode: { season: 1, episode: 5 },
    episodeNavigation: {
      hasPrevious: true,
      hasNext: true,
      hasNextSeason: false,
      hasUpcomingNext: false,
      nextLabel: "S01E06",
    },
    ...over,
  });

  test("the one on screen with an episode left", () => {
    expect(runningSeries(state(), true, true)).toEqual({ ...SERIES });
    expect(runningSeries(state(), false, true)).toBeNull();
    expect(
      runningSeries(state({ currentTitle: { id: "m", name: "M", type: "movie" } }), true, true),
    ).toBeNull();
  });

  test("an episode that came from Up Next hands back to Up Next while something waits there", () => {
    const queued = state({
      currentTitle: {
        id: "dark",
        name: "Dark",
        type: "series",
        queuePlaybackIntent: { queueEntryId: "q", titleId: "dark", season: 1, episode: 5 },
      } as State["currentTitle"],
    });
    expect(runningSeries(queued, true, true)).toBeNull();
    expect(runningSeries(queued, true, false)).toMatchObject({ title: "Dark" });
  });
});

test("a shuffle keeps every item once", () => {
  const items = ["a", "b", "c", "d"];
  const picks = [0.9, 0, 0.5];
  const mixed = shuffled(items, () => picks.shift() ?? 0);
  expect(mixed.toSorted()).toEqual(items);
  expect(mixed).not.toEqual(items);
  expect(items).toEqual(["a", "b", "c", "d"]);
});
