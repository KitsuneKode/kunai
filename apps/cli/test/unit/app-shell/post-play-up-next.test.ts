import { expect, test } from "bun:test";

import {
  buildPostPlayView,
  resolvePostPlayMenuAction,
  resolvePostPlayUnhandledInput,
} from "@/app-shell/post-play-view";

const base = {
  title: "Test Title",
  episodeLabel: "S01 E06 — Challengers",
  postPlayState: { kind: "mid-series" as const },
};

test("up-next prefers the episode-chain next when present", () => {
  const view = buildPostPlayView({
    ...base,
    nextEpisodeLabel: "S01 E07 — Next One",
    queueNextLabel: "Some Queued Movie",
  });
  expect(view.nextUpHero?.label).toContain("E07");
});

test("up-next reflects paused autoplay state", () => {
  const view = buildPostPlayView({
    ...base,
    nextEpisodeLabel: "S01 E07 — Next One",
    autoplayPaused: true,
  });

  expect(view.nextUpHero?.meta).toContain("autoplay off");
});

test("up-next falls back to the cross-title queue head when there is no next episode", () => {
  const view = buildPostPlayView({
    ...base,
    postPlayState: { kind: "series-complete" },
    nextEpisodeLabel: undefined,
    queueNextLabel: "Some Queued Movie",
  });
  expect(view.nextUpHero?.label).toContain("Some Queued Movie");
  expect(view.nextUpHero?.meta).toContain("queue");
});

test("up-next is absent when neither a next episode nor a queue head exists", () => {
  const view = buildPostPlayView({
    ...base,
    postPlayState: { kind: "series-complete" },
    nextEpisodeLabel: undefined,
    queueNextLabel: undefined,
  });
  expect(view.nextUpHero).toBeUndefined();
});

test("series-complete with a queued item puts queue-next first and resolves Enter to that id", () => {
  const view = buildPostPlayView({
    ...base,
    postPlayState: { kind: "series-complete" },
    nextEpisodeLabel: undefined,
    queueNextLabel: "Queued Anime · S01E13",
    queueNextEntryId: "qe-exact-13",
  });
  expect(view.actions[0]?.id).toBe("queue-next");
  expect(view.actions[0]?.primary).toBe(true);
  expect(view.actions[0]?.queueEntryId).toBe("qe-exact-13");
  expect(resolvePostPlayMenuAction(view.actions[0]!)).toEqual({
    type: "play-queue-entry",
    queueEntryId: "qe-exact-13",
  });
  expect(
    resolvePostPlayUnhandledInput(
      "n",
      {},
      {
        postPlayStateKind: "series-complete",
        selectedActionAvailable: true,
        recommendationCount: 0,
        queueNextEntryId: "qe-exact-13",
      },
    ),
  ).toEqual({
    type: "shell-result",
    result: { type: "play-queue-entry", queueEntryId: "qe-exact-13" },
  });
});

test("caught-up with a queued item puts queue-next first and resolves n to that id", () => {
  const view = buildPostPlayView({
    ...base,
    postPlayState: { kind: "caught-up", nextAirDate: "Thu 23:00" },
    nextEpisodeLabel: undefined,
    queueNextLabel: "Next Title",
    queueNextEntryId: "qe-caught-up-1",
  });
  expect(view.actions[0]?.id).toBe("queue-next");
  expect(view.actions[0]?.primary).toBe(true);
  expect(resolvePostPlayMenuAction(view.actions[0]!)).toEqual({
    type: "play-queue-entry",
    queueEntryId: "qe-caught-up-1",
  });
  expect(
    resolvePostPlayUnhandledInput(
      "n",
      {},
      {
        postPlayStateKind: "caught-up",
        selectedActionAvailable: true,
        recommendationCount: 0,
        queueNextEntryId: "qe-caught-up-1",
      },
    ),
  ).toEqual({
    type: "shell-result",
    result: { type: "play-queue-entry", queueEntryId: "qe-caught-up-1" },
  });
});

test("caught-up never offers to save a title that is already on the watchlist", () => {
  const actionIds = (saved: boolean) =>
    buildPostPlayView({
      ...base,
      postPlayState: { kind: "caught-up" },
      nextEpisodeLabel: undefined,
      saved,
    }).actions.map((action) => [action.id, action.primary]);
  expect(actionIds(false)[0]).toEqual(["bookmark", true]);
  expect(actionIds(true)[0]).toEqual(["calendar", true]);
});
