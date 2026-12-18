import { describe, expect, test } from "bun:test";

import { selectYoutubeQuality, youtubeQualityHeight } from "../../src/youtube/quality-selection";

describe("youtubeQualityHeight", () => {
  test("extracts height from valid labels including 4K/8K/2K variants", () => {
    expect(youtubeQualityHeight("1080p")).toBe(1080);
    expect(youtubeQualityHeight("720p")).toBe(720);
    expect(youtubeQualityHeight("4K")).toBe(2160);
    expect(youtubeQualityHeight("4K HDR")).toBe(2160);
    expect(youtubeQualityHeight("4k60")).toBe(2160);
    expect(youtubeQualityHeight("UHD")).toBe(2160);
    expect(youtubeQualityHeight("8K HDR")).toBe(4320);
    expect(youtubeQualityHeight("2K")).toBe(1440);
    expect(youtubeQualityHeight("QHD")).toBe(1440);
    expect(youtubeQualityHeight("2160p60")).toBe(2160);
    expect(youtubeQualityHeight("best")).toBeUndefined();
    expect(youtubeQualityHeight("auto")).toBeUndefined();
    expect(youtubeQualityHeight(undefined)).toBeUndefined();
  });
});

describe("selectYoutubeQuality", () => {
  const entries = [
    { label: "2160p · AV1 · 60fps · #401", rank: 2160, formatId: "401" },
    { label: "2160p · VP9 · 30fps · #313", rank: 2160, formatId: "313" },
    { label: "1080p", rank: 1080, formatId: "137" },
    { label: "720p", rank: 720, formatId: "136" },
    { label: "480p", rank: 480, formatId: "135" },
  ];

  test("returns best for undefined/best/auto", () => {
    expect(selectYoutubeQuality(entries, undefined)).toEqual(entries[0]);
    expect(selectYoutubeQuality(entries, "best")).toEqual(entries[0]);
    expect(selectYoutubeQuality(entries, "auto")).toEqual(entries[0]);
  });

  test("returns exact match by label or explicit format id", () => {
    expect(selectYoutubeQuality(entries, "720p")).toEqual(entries[3]);
    expect(selectYoutubeQuality(entries, "313")).toEqual(entries[1]);
    expect(selectYoutubeQuality(entries, "#313")).toEqual(entries[1]);
    expect(selectYoutubeQuality(entries, "4K HDR")).toEqual(entries[0]);
  });

  test("returns best under ceiling when exact match is missing", () => {
    const skip720 = [
      { label: "1080p", rank: 1080, formatId: "1080p" },
      { label: "480p", rank: 480, formatId: "480p" },
    ];
    expect(selectYoutubeQuality(skip720, "720p")).toEqual(skip720[1]);
  });

  test("returns smallest when all are above ceiling", () => {
    const onlyHigh = [
      { label: "1440p", rank: 1440, formatId: "1440p" },
      { label: "1080p", rank: 1080, formatId: "1080p" },
    ];
    expect(selectYoutubeQuality(onlyHigh, "720p")).toEqual(onlyHigh[1]);
  });
});
