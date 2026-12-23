import { describe, expect, test } from "bun:test";

import { LoadingShell } from "@/app-shell/loading-shell";
import { PostPlayShell } from "@/app-shell/post-play-shell";
import { resolveRootShellSurface } from "@/app-shell/root-shell-state";
import type { LoadingShellState } from "@/app-shell/types";
import { SessionStateManagerImpl } from "@/domain/session/SessionStateManager";
import type { Logger } from "@/infra/logger/Logger";
import React, { act } from "react";

import { captureFrame } from "../../harness/render-capture";
import { renderWithPointer } from "../../support/pointer-render";
import { renderedWidth } from "../../support/rendered-width";

const episode: LoadingShellState = {
  title: "Frieren: Beyond Journey's End",
  subtitle: "S01 E06 — The Hero of the Village",
  operation: "resolving",
  providerName: "Miruro",
  cancellable: true,
  isSeriesPlayback: true,
  hasNextEpisode: true,
  upNextLabel: "S01 E07 — Like a Fairy Tale",
};
const playing: LoadingShellState = {
  ...episode,
  operation: "playing",
  currentPosition: 80,
  duration: 1_440,
  skipTiming: {
    tmdbId: "1",
    type: "series",
    intro: [{ startMs: 60_000, endMs: 150_000 }],
    recap: [],
    credits: [],
    preview: [],
  },
};
const counting: LoadingShellState = {
  ...playing,
  autoNext: {
    kind: "episode",
    label: "S01 E07 — Like a Fairy Tale",
    secondsLeft: 3,
    secondsTotal: 3,
  },
};
const nothing = () => {};
const logger: Logger = {
  debug: nothing,
  info: nothing,
  warn: nothing,
  error: nothing,
  fatal: nothing,
  child: () => logger,
};

const SCREENS = [
  ["finding", <LoadingShell key="finding" state={episode} onCancel={nothing} />, "Miruro"],
  [
    "playing",
    <LoadingShell key="playing" state={playing} onStop={nothing} onNext={nothing} />,
    "Playing",
  ],
  [
    "stalled",
    <LoadingShell
      key="stalled"
      state={{ ...playing, bufferHealth: "stalled" }}
      onRecover={nothing}
    />,
    "Try again",
  ],
  ["next", <LoadingShell key="next" state={counting} onNext={nothing} />, "Episode 7 in 3 s"],
  [
    "after",
    <PostPlayShell
      key="after"
      title={episode.title}
      episodeLabel="S01 E06 — The Hero of the Village"
      nextEpisodeLabel="S01 E07 — Like a Fairy Tale"
      postPlayState={{ kind: "mid-series" }}
    />,
    "Next episode",
  ],
] as const;

describe("playback screens fit every terminal", () => {
  for (const [columns, rows] of [
    [40, 16],
    [60, 20],
    [80, 24],
    [200, 60],
  ] as const) {
    test.each(SCREENS)(`%s at ${columns}×${rows}`, (_name, screen, mustSay) => {
      const frame = captureFrame(screen, { columns, rows });
      expect(frame).toContain(mustSay);
      const lines = frame.split("\n");
      expect(lines.length).toBeLessThanOrEqual(rows);
      for (const line of lines) expect(renderedWidth(line)).toBeLessThanOrEqual(columns);
    });
  }
});

test("the skip button is on screen only while it would do something", () => {
  const at = (currentPosition: number) =>
    captureFrame(<LoadingShell state={{ ...playing, currentPosition }} onSkipSegment={nothing} />, {
      columns: 100,
      rows: 30,
    });
  expect(at(80)).toContain("Skip opening");
  expect(at(400)).not.toContain("Skip");
});

test("the countdown has the screen even though the player has already stopped", () => {
  const state = {
    ...new SessionStateManagerImpl({ logger }).getState(),
    autoNext: counting.autoNext ?? null,
  };
  expect(resolveRootShellSurface(state, { hasRootContent: false, hasMountedScreen: false })).toBe(
    "playback",
  );
});

test("clicking an action after playback runs that action", () => {
  const ran: number[] = [];
  const page = renderWithPointer(
    <PostPlayShell
      title="My Show"
      episodeLabel="S01 E01"
      nextEpisodeLabel="S01 E02 — Next One"
      postPlayState={{ kind: "mid-series" }}
      onRunAction={(index) => ran.push(index)}
    />,
    { columns: 100, rows: 30 },
  );
  try {
    page.click("post-play:action:1");
    expect(ran).toEqual([1]);
  } finally {
    page.unmount();
  }
});

test("the countdown starts on Enter and stops on Esc, by key or by click", async () => {
  const did: string[] = [];
  const escapeRead = () =>
    act(async () => {
      // sleep-allow: Ink holds a lone ESC briefly to tell it from an escape sequence
      await Bun.sleep(60);
    });
  const page = renderWithPointer(
    <LoadingShell
      state={counting}
      onNext={() => did.push("start")}
      onCancel={() => did.push("stop")}
    />,
    { columns: 100, rows: 30 },
  );
  try {
    await act(async () => {});
    expect(page.lastFrame()).toContain("Esc stop");
    page.stdin.enqueue("\r");
    await act(async () => {});
    page.stdin.enqueue("\u001b");
    // sleep-allow: Ink holds a lone ESC briefly; no clock seam
    await escapeRead();
    page.click("stage:button:Play now");
    await act(async () => {});
    page.click("stage:key:Esc");
    // sleep-allow: Ink holds a lone ESC briefly; no clock seam
    await escapeRead();
    expect(did).toEqual(["start", "stop", "start", "stop"]);
  } finally {
    page.unmount();
  }
});
