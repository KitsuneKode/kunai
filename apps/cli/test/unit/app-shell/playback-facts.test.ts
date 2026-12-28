import { describe, expect, test } from "bun:test";

import {
  buildTimeline,
  plainLanguages,
  plainQuality,
  plainSource,
  plainSubtitle,
  skippablePart,
  sourceRows,
  splitEpisodeLabel,
} from "@/app-shell/stage/playback-facts";
import { compactPlaybackSubtitleStatus } from "@/app/playback/subtitle-status";
import type { AskedSource } from "@/domain/playback/asked-source";
import type { PlaybackTimingMetadata } from "@/domain/types";

const timing: PlaybackTimingMetadata = {
  tmdbId: "1",
  type: "series",
  intro: [{ startMs: 60_000, endMs: 150_000 }],
  recap: [],
  credits: [{ startMs: 1_330_000, endMs: 1_420_000 }],
  preview: [],
};

const drawn = (position: number, width = 48) =>
  buildTimeline({ position, duration: 1_440, timing, width });

describe("sourceRows", () => {
  test("one source shows its step until a second one takes over", () => {
    expect(sourceRows({ stage: "preparing-provider", providerName: "Miruro" })).toEqual([
      { name: "Miruro", words: "checking the stream", share: 0.5, dead: false },
    ]);
    const rows = sourceRows({
      stage: "finding-stream",
      stageDetail: "Cancelling…",
      providerName: "Miruro",
      failover: { fromLabel: "AllManga", toLabel: "Miruro" } as never,
    });
    expect(rows.map(({ name, words, dead }) => [name, words, dead])).toEqual([
      ["AllManga", "didn't work", true],
      ["Miruro", "Cancelling…", false],
    ]);
  });

  test("every source asked is named with how it went", () => {
    const asked = [
      { id: "a", name: "VidLink", outcome: "missing" },
      { id: "b", name: "Movy", outcome: "asking" },
      { id: "c", name: "VidRock", outcome: "asking" },
    ] as const;
    const words = (askedSources: readonly AskedSource[]) =>
      sourceRows({ stage: "preparing-provider", providerName: "VidLink", askedSources }).map(
        (row) => [row.name, row.words],
      );
    expect(words(asked)).toEqual([
      ["VidLink", "found nothing"],
      ["Movy", "asking"],
      ["VidRock", "asking"],
    ]);
    expect(words([asked[0], asked[1], { ...asked[2], outcome: "found" }])).toEqual([
      ["VidRock", "checking the stream"],
    ]);
  });
});

test("internal progress notes stay off the screen", () => {
  const [row] = sourceRows({
    stage: "starting-playback",
    stageDetail: "Finding a stream · SmokeServer · 1080p",
    providerName: "Miruro",
  });
  expect(row?.words).toBe("opening the player");
});

describe("skippablePart", () => {
  test("names the part only while the playhead is inside it", () => {
    expect(skippablePart(timing, 80)).toBe("opening");
    expect(skippablePart(timing, 1_340)).toBe("credits");
    expect(skippablePart(timing, 59)).toBeNull();
    expect(skippablePart(timing, 150)).toBeNull();
    expect(skippablePart(null, 80)).toBeNull();
    expect(skippablePart(timing, undefined)).toBeNull();
  });
});

describe("buildTimeline", () => {
  test("always fills the width, played part first", () => {
    for (const position of [0, 80, 372, 1_440, 9_999]) {
      const { runs } = drawn(position);
      expect(runs.reduce((sum, run) => sum + run.columns, 0)).toBe(48);
    }
    expect(drawn(1_440).runs).toEqual([{ kind: "played", columns: 48 }]);
  });

  test("marks where the opening and credits are, by name", () => {
    const { labels, runs } = drawn(0);
    expect(labels.indexOf("opening")).toBe(2);
    expect(labels.trimEnd().endsWith("credits")).toBe(true);
    expect(labels.length).toBeLessThanOrEqual(48);
    expect(runs.filter((run) => run.kind === "part")).toHaveLength(2);
  });

  test("names that would collide are dropped, never overprinted", () => {
    expect(drawn(0, 12).labels).not.toContain("openingcredits");
  });

  test("an unknown length draws nothing", () => {
    expect(buildTimeline({ position: 5, duration: 0, timing, width: 40 }).runs).toEqual([]);
  });
});

test("splitEpisodeLabel keeps real names and drops placeholders", () => {
  expect(splitEpisodeLabel("S02 E07 — Like a Fairy Tale")).toEqual({
    number: "Episode 7",
    name: "Like a Fairy Tale",
  });
  expect(splitEpisodeLabel("S02 E07 — Episode 7")).toEqual({ number: "Episode 7" });
  expect(splitEpisodeLabel("S02E07")).toEqual({ number: "Episode 7" });
  expect(splitEpisodeLabel("Dune: Part Two")).toEqual({ name: "Dune: Part Two" });
});

test("the playing screen names quality, source and language in plain words", () => {
  expect(plainQuality("1080p · VP9 · 30fps · 5.32 Mb/s · #614")).toBe("1080p");
  expect(plainQuality("1080p · AV1 · 60fps · 6 Mb/s")).toBe("1080p60");
  expect(plainQuality("1080p60 · AV1 · 60fps")).toBe("1080p60");
  expect(plainQuality(undefined)).toBeUndefined();
  expect(plainQuality("m3u8")).toBeUndefined();
  expect(plainSource("YouTube · primary connection")).toBe("YouTube");
  expect(plainSource("AllManga · server 2")).toBe("AllManga · server 2");
  expect(plainLanguages("ja, en")).toBe("Japanese, English");
  expect(plainLanguages("original")).toBe("original");
});

test.each([
  ["subtitle selected", "On"],
  ["subtitles off in mpv", "Off"],
  ["subtitles not found", "None found"],
  ["subtitle lookup pending", "Looking"],
  ["1 subtitle track available", "1 to pick from"],
  ["hardsub en", "In the picture"],
  ["subtitle playing · English", "subtitle playing · English"],
])("subtitles: %s is %s", (status, words) => {
  expect(compactPlaybackSubtitleStatus(status)).toBe(words);
});

test("numbered subtitles stay distinct while named tracks keep their labels", () => {
  expect(plainSubtitle("1.srt")).toBe("Track 1");
  expect(plainSubtitle("2.srt")).toBe("Track 2");
  expect(plainSubtitle("0.vtt")).toBe("Track 0");
  expect(plainSubtitle("English (CC)")).toBe("English (CC)");
  expect(plainSubtitle(undefined)).toBeUndefined();
});
