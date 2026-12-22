import { expect, test } from "bun:test";

import { rejectPlaceholderClip } from "@/domain/playback/placeholder-clip";
import { shouldPersistHistory } from "@/domain/playback/playback-history";
import type { PlaybackResult } from "@/domain/types";

const ended = (
  duration: number,
  endReason: PlaybackResult["endReason"] = "eof",
): PlaybackResult => ({
  watchedSeconds: duration,
  duration,
  endReason,
  resultSource: "ipc",
  lastTrustedProgressSeconds: duration,
});

test("a fifteen second notice is a failed source, not a finished film", () => {
  const result = rejectPlaceholderClip(ended(15));

  expect(result.suspectedDeadStream).toBe(true);
  expect(result.endReason).not.toBe("eof");
  expect(shouldPersistHistory(result)).toBe(false);
});

test("a real short film that ends is still finished", () => {
  const result = rejectPlaceholderClip(ended(95));

  expect(result.suspectedDeadStream).toBeUndefined();
  expect(shouldPersistHistory(result)).toBe(true);
});

test("quitting early or not knowing the length is not a placeholder", () => {
  expect(rejectPlaceholderClip(ended(15, "quit")).suspectedDeadStream).toBeUndefined();
  expect(rejectPlaceholderClip(ended(0)).suspectedDeadStream).toBeUndefined();
});
