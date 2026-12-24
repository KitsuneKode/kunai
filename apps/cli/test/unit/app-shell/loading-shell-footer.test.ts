import { expect, test } from "bun:test";

import { buildLoadingFooterActions } from "@/app-shell/loading-shell-model";

test("loading footer exposes source picker when stream candidates exist", () => {
  const actions = buildLoadingFooterActions({
    title: "Bad Guys",
    operation: "loading",
    hasStreamCandidates: true,
    fallbackAvailable: true,
    fallbackProviderName: "AllManga",
  });

  expect(actions.map((action) => action.action)).toContain("source");
  expect(actions.find((action) => action.action === "source")?.key).toBe("o");
});

test("loading footer advertises cancel while bootstrap is cancellable", () => {
  const actions = buildLoadingFooterActions({
    title: "Bad Guys",
    operation: "loading",
    cancellable: true,
  });

  expect(actions.find((action) => action.action === "quit")).toMatchObject({
    key: "Esc",
    label: "cancel",
  });
});

test("loading footer omits cancel when bootstrap is not cancellable", () => {
  const actions = buildLoadingFooterActions({
    title: "Bad Guys",
    operation: "loading",
    cancellable: false,
  });

  expect(actions.find((action) => action.action === "quit")).toBeUndefined();
});

test("bootstrap footer stays focused on cancellation and recovery", () => {
  const actions = buildLoadingFooterActions({
    title: "Bad Guys",
    operation: "loading",
    cancellable: true,
    isSeriesPlayback: true,
    fallbackAvailable: true,
    hasStreamCandidates: true,
  });
  expect(actions.map((action) => action.action)).toEqual([
    "quit",
    "fallback",
    "source",
    "command-mode",
  ]);
});

test("playing footer leads with the next episode and keeps one command entry", () => {
  const actions = buildLoadingFooterActions({
    title: "Bad Guys",
    operation: "playing",
    isSeriesPlayback: true,
    hasNextEpisode: true,
    autoplayPaused: false,
    autoskipPaused: false,
  });
  expect(actions.find((action) => action.action === "source")).toMatchObject({
    key: "o",
    label: "source",
  });
  expect(actions.find((action) => action.action === "quality")?.key).toBe("k");
  expect(actions.find((action) => action.action === "command-mode")).toMatchObject({
    key: "/",
    label: "commands",
  });
  expect(actions.filter((action) => action.action === "command-mode")).toHaveLength(1);
  expect(actions.map((action) => action.action)).toContain("pick-episode");
  expect(actions.map((action) => action.action)).toContain("next");
  // Pause is the key used most, so it goes first and has its own place.
  expect(actions[0]).toMatchObject({ key: "Space", label: "pause" });
  expect(actions.length).toBeLessThanOrEqual(7);
});

test("movie footer offers only applicable playback navigation", () => {
  const actions = buildLoadingFooterActions({
    title: "Fight Club",
    operation: "playing",
    isSeriesPlayback: false,
  });
  expect(actions.map((action) => action.action ?? action.key)).toEqual([
    "Space",
    "quit",
    "source",
    "quality",
    "command-mode",
  ]);
});

test.each([false, true])("provider choice stays discoverable while enabled=%s", (enabled) => {
  const actions = buildLoadingFooterActions({
    title: "Test",
    operation: "resolving",
    cancellable: true,
    commands: [
      {
        id: "provider",
        label: "Provider",
        aliases: ["provider"],
        description: "Choose provider",
        enabled,
        reason: enabled ? undefined : "Wait until the stream is ready.",
      },
    ],
  });
  expect(actions.find((action) => action.action === "provider")).toMatchObject({
    key: "/provider",
    label: "all sources",
  });
});
