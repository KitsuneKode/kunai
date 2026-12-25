import { describe, expect, test } from "bun:test";

import { buildPersistentLoadfileOptions } from "@/infra/player/mpv-stream-http-headers";
import { vlcItemOptions } from "@/infra/player/vlc/vlc-launch";
import { buildMpvArgs } from "@/mpv";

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
