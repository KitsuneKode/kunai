import { describe, expect, test } from "bun:test";

import { buildYoutubeYtdlProfile } from "../../src/youtube/ytdl-profile";

describe("buildYoutubeYtdlProfile", () => {
  test("builds 1080p DASH format selector for playback", () => {
    const profile = buildYoutubeYtdlProfile({ qualityLabel: "1080p" });
    expect(profile.formatSelector).toContain("bv*[height<=?1080]");
    expect(profile.mpvFormat).toBe(profile.formatSelector);
    expect(profile.mpvScriptOpts).toBe(
      "ytdlautoformat-domains=,ytdl_hook-exclude=%19%%.googlevideo%.com/",
    );
  });

  test("adds cookies and download merge flags", () => {
    const profile = buildYoutubeYtdlProfile({
      qualityLabel: "720p",
      cookiesFromBrowser: "firefox",
      cookiesFile: "/tmp/cookies.txt",
      extractorArgs: "youtube:player_client=android",
      sponsorblockRemove: "sponsor",
      forDownload: true,
    });
    expect(profile.cliArgs).toEqual(
      expect.arrayContaining([
        "--cookies-from-browser",
        "firefox",
        "--cookies",
        "/tmp/cookies.txt",
        "--extractor-args",
        "youtube:player_client=android",
        "--sponsorblock-remove",
        "sponsor",
        "--merge-output-format",
        "mp4",
        "--no-write-subs",
        "--no-write-auto-subs",
        "--no-embed-subs",
      ]),
    );
    expect(profile.formatSelector).toContain("bv*[height<=?720]");
    expect(profile.mpvRawOptions).toContain("cookies-from-browser");
  });

  test("uses live playback format when stream is live", () => {
    const profile = buildYoutubeYtdlProfile({ isLive: true, qualityLabel: "1080p" });
    expect(profile.formatSelector).toBe("bv*+ba/b/ba");
    expect(profile.cliArgs).toContain("--no-live-from-start");
  });

  test("applies preferred audio language to both VOD and live format selectors", () => {
    const vod = buildYoutubeYtdlProfile({ qualityLabel: "4K", audioLanguage: "es-419" });
    expect(vod.formatSelector).toContain("bv*[height<=?2160]+ba[language~='(?i)^es(?:[-_]|$)']/");
    const live = buildYoutubeYtdlProfile({ isLive: true, audioLanguage: "ja" });
    expect(live.formatSelector).toBe("bv*+ba[language~='(?i)^ja(?:[-_]|$)']/bv*+ba/b/ba");
  });
});
