import { expect, test } from "bun:test";

import { pickedEpisode, withMarks } from "@/app-shell/episode-picker-mark";

test("a picked value is an episode with or without its season", () => {
  expect(pickedEpisode("2:4", 1)).toEqual({ season: 2, episode: 4 });
  expect(pickedEpisode("2:4:provider-id", 1)).toEqual({ season: 2, episode: 4 });
  expect(pickedEpisode("4", 3)).toEqual({ season: 3, episode: 4 });
  expect(pickedEpisode("__kunai:switch-season__", 3)).toBeNull();
});

test("a mark shows at once on the list that was already open", () => {
  const options = [
    { value: "1:1", label: "Episode 1", tone: "success" as const, badge: "✓" },
    { value: "1:2", label: "Episode 2", badge: "40%" },
    { value: "1:3", label: "Episode 3" },
  ];
  const marked = withMarks(
    options,
    new Map([
      ["1:1", false],
      ["1:2", true],
    ]),
  );
  expect(marked.map((option) => option.badge)).toEqual([undefined, "✓", undefined]);
});
