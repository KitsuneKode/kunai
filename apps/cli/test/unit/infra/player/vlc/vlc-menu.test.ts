import { expect, test } from "bun:test";

import { vlcMenuItems } from "@/infra/player/vlc/vlc-menu";
import type { LocalPlaybackSource } from "@/services/offline/local-playback-source";

const title = { id: "1", type: "movie", name: "Film" } as const;
const actions = (...input: Parameters<typeof vlcMenuItems>) =>
  vlcMenuItems(...input).map((item) => item.action);

test("a film has no episodes and no dub", () => {
  expect(actions({ shareLinkContext: { mode: "series", title } }, true)).toEqual([
    "copy-link",
    "source",
    "quality",
    "reload",
    "auto-skip",
  ]);
});

test("a YouTube video has one source and nothing to skip", () => {
  expect(actions({ shareLinkContext: { mode: "youtube", title } }, true)).toEqual([
    "copy-link",
    "quality",
    "reload",
  ]);
});

test("a downloaded file offers nothing that needs the source it came from", () => {
  const localPlaybackSource: LocalPlaybackSource = {
    kind: "local",
    jobId: "job",
    titleId: "1",
    titleName: "Film",
    mediaKind: "movie",
    providerId: "movy",
    filePath: "/films/film.mkv",
  };
  expect(actions({ localPlaybackSource }, false)).toEqual(["auto-skip"]);
});
