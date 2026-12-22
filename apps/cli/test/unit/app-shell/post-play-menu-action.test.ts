import { describe, expect, test } from "bun:test";

import {
  isPostPlayConfirmInput,
  isPostPlayPlaybackRestartResult,
  resolvePostPlayMenuAction,
} from "@/app-shell/post-play-view";

describe("post-play menu actions", () => {
  test("resolvePostPlayMenuAction maps resume and next distinctly", () => {
    expect(
      resolvePostPlayMenuAction({
        id: "resume",
        label: "Resume",
        primary: true,
      }),
    ).toBe("resume");
    expect(
      resolvePostPlayMenuAction({
        id: "next",
        label: "Next episode",
        primary: true,
      }),
    ).toBe("next");
    expect(
      resolvePostPlayMenuAction({
        id: "bookmark",
        label: "Bookmark",
        primary: true,
      }),
    ).toBe("bookmark");
    expect(
      resolvePostPlayMenuAction({
        id: "session-controls",
        label: "Session",
        primary: false,
      }),
    ).toBeNull();
  });

  test("isPostPlayPlaybackRestartResult covers resume and replay", () => {
    expect(isPostPlayPlaybackRestartResult("resume")).toBe(true);
    expect(isPostPlayPlaybackRestartResult("next")).toBe(true);
    expect(isPostPlayPlaybackRestartResult("search")).toBe(false);
    // SAFETY: deliberately partial test stub — the test only exercises the members it defines.
    expect(isPostPlayPlaybackRestartResult({ type: "track-selection", pick: {} as never })).toBe(
      false,
    );
    expect(
      isPostPlayPlaybackRestartResult({ type: "play-queue-entry", queueEntryId: "qe-1" }),
    ).toBe(true);
  });

  test("resolvePostPlayMenuAction maps queue-next to the captured queue entry id", () => {
    expect(
      resolvePostPlayMenuAction({
        id: "queue-next",
        label: "Play queued",
        primary: true,
        queueEntryId: "qe-advertised",
      }),
    ).toEqual({ type: "play-queue-entry", queueEntryId: "qe-advertised" });
    expect(
      resolvePostPlayMenuAction({
        id: "queue-next",
        label: "Play queued",
        primary: true,
      }),
    ).toBeNull();
  });

  test("isPostPlayConfirmInput accepts return and carriage return", () => {
    expect(isPostPlayConfirmInput("", { return: true })).toBe(true);
    expect(isPostPlayConfirmInput("\r", { return: false })).toBe(true);
    expect(isPostPlayConfirmInput("\n", { return: false })).toBe(true);
    expect(isPostPlayConfirmInput("c", { return: false })).toBe(false);
  });
});
