import { expect, test } from "bun:test";

test("in-player quality picker exposes hls levels sorted high-to-low and switches currentLevel", async () => {
  const prevInside = (globalThis as { KunaiInside?: unknown }).KunaiInside;
  const prevLocation = (globalThis as { location?: unknown }).location;
  const instances: {
    levels: { height: number; bitrate: number }[];
    audioTracks: { name: string; lang: string }[];
    audioTrack: number;
    currentLevel: number;
    autoLevelEnabled: boolean;
    media: unknown;
    on: () => void;
    attachMedia: (v: unknown) => void;
    loadSource: () => void;
    destroy: () => void;
  }[] = [];

  class FakeHls {
    static Events = { ERROR: "error" };
    static ErrorTypes = { MEDIA_ERROR: "media" };
    static DefaultConfig = {
      loader: function Loader() {},
      fragLoadPolicy: { default: { maxTimeToFirstByteMs: 1000, maxLoadTimeMs: 1000 } },
      playlistLoadPolicy: { default: { maxTimeToFirstByteMs: 1000, maxLoadTimeMs: 1000 } },
      manifestLoadPolicy: { default: { maxTimeToFirstByteMs: 1000, maxLoadTimeMs: 1000 } },
    };
    levels = [
      { height: 480, bitrate: 800_000 },
      { height: 1080, bitrate: 4_500_000 },
      { height: 1080, bitrate: 2_800_000 },
      { height: 720, bitrate: 1_500_000 },
    ];
    audioTracks = [];
    audioTrack = 0;
    currentLevel = -1;
    autoLevelEnabled = true;
    media: unknown = null;
    constructor() {
      instances.push(this as unknown as (typeof instances)[number]);
    }
    on() {}
    attachMedia(v: unknown) {
      this.media = v;
    }
    loadSource() {}
    destroy() {
      this.media = null;
    }
  }

  Object.assign(globalThis, {
    location: { origin: "https://kunai.invalid" },
    KunaiInside: {
      player: async () => ({ default: FakeHls, FetchLoader: function FetchLoader() {} }),
    },
  });
  try {
    const stream = await import("@/app/serve/web/stream.js");
    const video = { disableRemotePlayback: false } as unknown as HTMLVideoElement;
    const stop = await stream.playInPieces(
      video,
      { media: "/g/t/m", kind: "hls" } as never,
      0,
      () => {},
      new AbortController().signal,
    );
    const menu = stream.quality(video);
    const instance = instances[0]!;
    expect(menu.selected).toBe(-1);
    expect(menu.levels.map((l) => l.label)).toEqual([
      "1080p (4.5 Mbps)",
      "1080p (2.8 Mbps)",
      "720p",
      "480p",
    ]);
    expect(menu.choose(1)).toBe(true);
    expect(instance!.currentLevel).toBe(1);
    expect(menu.choose(99)).toBe(false);
    expect(menu.choose(-1)).toBe(true);
    expect(instance!.currentLevel).toBe(-1);
    stop();
    expect(stream.quality(video).levels).toEqual([]);
  } finally {
    Object.assign(globalThis, { KunaiInside: prevInside, location: prevLocation });
  }
});
