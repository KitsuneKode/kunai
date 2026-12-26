import { describe, expect, test } from "bun:test";

import { buildPersistentLoadfileOptions } from "@/infra/player/mpv-stream-http-headers";
import { streamLoadOptions } from "@/infra/player/stream-load-options";
import { vlcItemOptions } from "@/infra/player/vlc/vlc-launch";
import { buildMpvArgs } from "@/mpv";
import { buildSourceInventoryCacheKey } from "@/services/playback/SourceInventoryService";
import { configureYoutubeProvider } from "@kunai/providers/youtube";

describe("YouTube audio-only playback handoff", () => {
  test("mpv launch args disable video and window when audioOnly is enabled", () => {
    const args = buildMpvArgs(
      {
        url: "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
        headers: {},
        subtitle: null,
        displayTitle: "Podcast",
        requiresYtdl: true,
        ytdlFormat: "ba/b",
        audioOnly: true,
      },
      null,
    );
    expect(args).toContain("--vid=no");
    expect(args).toContain("--force-window=no");
    expect(args).not.toContain("--force-window=yes");
  });

  test("mpv persistent loadfile toggles vid=no on and resets vid=auto off", () => {
    const audioOpts = buildPersistentLoadfileOptions(
      "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
      0,
      {},
      { requiresYtdl: true, ytdlFormat: "ba/b", audioOnly: true },
    );
    expect(audioOpts.vid).toBe("no");

    const videoOpts = buildPersistentLoadfileOptions(
      "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
      0,
      {},
      { requiresYtdl: true, audioOnly: false },
    );
    expect(videoOpts.vid).toBe("auto");
    expect(audioOpts["force-window"]).toBe("no");
    expect(videoOpts["force-window"]).toBe("yes");
  });

  test("a window opened for sound only asks for the picture on every later video", () => {
    const stream = { url: "https://a.invalid/v", headers: {}, timestamp: 0 };
    const sound = { ...stream, audioOnly: true };
    expect(streamLoadOptions(stream, sound).audioOnly).toBe(false);
    expect(streamLoadOptions(sound, stream).audioOnly).toBe(true);
    expect(streamLoadOptions(stream, stream).audioOnly).toBeUndefined();
  });

  test("streams saved with sound only are not reused for a video", () => {
    const key = () =>
      buildSourceInventoryCacheKey({
        providerId: "youtube",
        mediaKind: "video",
        titleId: "youtube:dQw4w9WgXcQ",
      });
    configureYoutubeProvider({});
    const video = key();
    configureYoutubeProvider({ audioOnly: true });
    const sound = key();
    configureYoutubeProvider({});
    expect(sound).not.toBe(video);
    expect(key()).toBe(video);
  });

  test("VLC item options pass :no-video when audioOnly is enabled and omit it when off", () => {
    expect(
      vlcItemOptions({
        url: "https://cdn.example/audio.webm",
        title: "Podcast",
        audioOnly: true,
      }),
    ).toContain(":no-video");

    expect(
      vlcItemOptions({
        url: "https://cdn.example/video.mp4",
        title: "Video",
        audioOnly: false,
      }),
    ).not.toContain(":no-video");
  });
});
