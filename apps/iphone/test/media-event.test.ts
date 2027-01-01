import { expect, test, spyOn } from "bun:test";

import { mediaEvent } from "../src/page/media-event";

test("a long video keeps only the current abort listener and releases it on a switch", async () => {
  const video = new EventTarget();
  const stop = new AbortController();
  const added = spyOn(stop.signal, "addEventListener");
  const removed = spyOn(stop.signal, "removeEventListener");
  const release = spyOn(video, "removeEventListener");
  try {
    for (let i = 0; i < 500; i++) {
      const ready = mediaEvent(video, stop.signal, "timeupdate", "seeking");
      video.dispatchEvent(new Event(i % 2 ? "timeupdate" : "seeking"));
      await ready;
    }
    expect(added.mock.calls.length).toBe(removed.mock.calls.length);
    const waiting = mediaEvent(video, stop.signal, "timeupdate", "seeking");
    stop.abort(new Error("Switched"));
    await expect(waiting).rejects.toThrow("Switched");
    expect(release.mock.calls.length).toBe(1002);
    await expect(mediaEvent(video, stop.signal, "seeking")).rejects.toThrow("Switched");
    expect(added.mock.calls.length).toBe(501);
  } finally {
    added.mockRestore();
    removed.mockRestore();
    release.mockRestore();
  }
});
