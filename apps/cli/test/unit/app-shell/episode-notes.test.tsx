import { describe, expect, test } from "bun:test";

import { episodeNotes } from "@/app-shell/episode-notes";
import { withFillerWords } from "@/app-shell/episode-picker-mark";
import { runningSeries } from "@/app-shell/lists/up-next-list";
import { LoadingShell } from "@/app-shell/loading-shell";
import { PostPlayShell } from "@/app-shell/post-play-shell";
import type { LoadingShellState } from "@/app-shell/types";
import type { EpisodeNavigationState } from "@/domain/session/episode-navigation";
import React from "react";

import { captureFrame } from "../../harness/render-capture";

const skipped = {
  first: { season: 1, episode: 26 },
  firstLabel: "S1 E26",
  note: "Skipped 3 filler episodes",
  landsOn: { season: 1, episode: 29 },
};
const navigation: EpisodeNavigationState = {
  hasPrevious: true,
  hasNext: true,
  hasNextSeason: false,
  hasUpcomingNext: false,
  nextLabel: "S1 E29",
  skipNote: "Skips 3 filler episodes",
  skipped,
};
const size = { columns: 110, rows: 32 };
const nothing = () => {};

const playing: LoadingShellState = {
  title: "Naruto",
  subtitle: "S1 E25",
  operation: "playing",
  hasNextEpisode: true,
  upNextLabel: "S1 E29",
  currentPosition: 20,
  duration: 1_400,
};

describe("filler while something plays", () => {
  test("the playing screen says what Next skips and which key plays it", () => {
    const frame = captureFrame(
      <LoadingShell state={{ ...playing, episodeNotes: episodeNotes(navigation) }} />,
      size,
    );
    expect(frame).toMatch(/Ahead +Skips 3 filler episodes/);
    expect(frame).toMatch(/Press t +Plays S1 E26/);
  });

  test("the playing screen marks a next episode that is filler itself", () => {
    const notes = episodeNotes({
      ...navigation,
      skipNote: undefined,
      skipped: undefined,
      nextMark: "filler",
    });
    const frame = captureFrame(<LoadingShell state={{ ...playing, episodeNotes: notes }} />, size);
    expect(frame).toContain("Episode 29, filler");
  });

  test("what was skipped to get here is said at the start and then goes away", () => {
    const notes = episodeNotes({ ...navigation, arrivedPast: "Skipped 3 filler episodes" });
    const at = (currentPosition: number) =>
      captureFrame(
        <LoadingShell state={{ ...playing, currentPosition, episodeNotes: notes }} />,
        size,
      );
    expect(at(10)).toContain("Skipped 3 filler episodes");
    expect(at(600)).not.toContain("Skipped 3 filler episodes");
  });

  test("the countdown says what it skips, and what it plays instead when asked to", () => {
    const at = (answer?: "skipped") =>
      captureFrame(
        <LoadingShell
          state={{
            ...playing,
            autoNext: {
              kind: "episode",
              label: "S1 E29",
              secondsLeft: 4,
              secondsTotal: 5,
              skipped,
              answer,
            },
          }}
          onNext={nothing}
        />,
        size,
      );
    expect(at()).toContain("Skipped 3 filler episodes. Press t to play S1 E26.");
    expect(at("skipped")).toContain("Playing S1 E26 instead");
  });

  test("after the last episode that is not filler, the way on is still there", () => {
    const notes = episodeNotes({
      ...navigation,
      hasNext: false,
      nextUnavailableReason: "Only filler episodes are left.",
    });
    const frame = captureFrame(
      <PostPlayShell
        title="Naruto"
        episodeLabel="Episode 135"
        episodeNotes={notes}
        postPlayState={{ kind: "series-complete" }}
      />,
      size,
    );
    expect(frame).toContain("Only filler episodes are left. Press t to play S1 E26.");
  });

  test("Up Next carries the same note", () => {
    const row = runningSeries(
      {
        currentTitle: { id: "20", name: "Naruto", type: "series" },
        currentEpisode: { season: 1, episode: 25 },
        episodeNavigation: navigation,
        mode: "anime",
      },
      true,
      false,
    );
    expect(row).toMatchObject({ part: "S1 E29", note: "Skips 3 filler episodes" });
  });
});

test("picker rows get their mark whether they name the season or not", () => {
  const marks = {
    whole: true,
    episodes: [
      { season: 2, episode: 1 },
      { season: 2, episode: 2, mark: "filler" },
      { season: 2, episode: 3, mark: "recap" },
    ],
  } as const;
  const options = ["1", "2:2:source-id", "3"].map((value) => ({ value, label: value }));
  expect(withFillerWords(options, marks, 2).map((row) => row.mark)).toEqual([
    undefined,
    "Filler",
    "Recap",
  ]);
  expect(withFillerWords(options, null, 2)).toBe(options);
});
