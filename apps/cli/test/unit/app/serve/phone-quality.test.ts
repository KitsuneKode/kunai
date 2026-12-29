import { expect, test } from "bun:test";

import type { PhonePlay } from "@/app/serve/phone-types";

test("in-player quality picker exposes hls levels sorted high-to-low and switches currentLevel", async () => {
  const prevInside = Object.getOwnPropertyDescriptor(globalThis, "KunaiInside")?.value;
  const prevLocation = Object.getOwnPropertyDescriptor(globalThis, "location")?.value;

  class FakeHls {
    static Events = { ERROR: "error", MANIFEST_PARSED: "manifest" };
    static ErrorTypes = { MEDIA_ERROR: "media" };
    static DefaultConfig = {
      loader: function Loader() {},
      fragLoadPolicy: { default: { maxTimeToFirstByteMs: 1000, maxLoadTimeMs: 1000 } },
      playlistLoadPolicy: { default: { maxTimeToFirstByteMs: 1000, maxLoadTimeMs: 1000 } },
      manifestLoadPolicy: { default: { maxTimeToFirstByteMs: 1000, maxLoadTimeMs: 1000 } },
    };
    variants = [
      { height: 480, bitrate: 800_000 },
      { height: 1080, bitrate: 4_500_000 },
      { height: 1080, bitrate: 2_800_000 },
      { height: 720, bitrate: 1_500_000 },
    ];
    levels: typeof this.variants = [];
    manifest?: () => void;
    audioTracks: { name: string; lang: string }[] = [];
    audioTrack = 0;
    currentLevel = -1;
    autoLevelEnabled = true;
    media: HTMLVideoElement | null = null;
    constructor(readonly config: { audioPreference?: { lang: string } }) {
      instances.push(this);
    }
    startLevel = -1;
    loadLevel = -1;
    once(event: string, ready: () => void) {
      if (event === FakeHls.Events.MANIFEST_PARSED) this.manifest = ready;
    }
    on() {}
    attachMedia(v: HTMLVideoElement) {
      this.media = v;
    }
    loadSource() {}
    destroy() {
      this.media = null;
    }
  }
  const instances: FakeHls[] = [];

  Object.assign(globalThis, {
    location: { origin: "https://kunai.invalid" },
    KunaiInside: {
      player: async () => ({ default: FakeHls, FetchLoader: function FetchLoader() {} }),
    },
  });
  try {
    const stream = await import("@/app/serve/web/stream.js");
    const video: HTMLVideoElement = Object.assign(Object.create(null), {
      disableRemotePlayback: false,
    });
    const play: PhonePlay = {
      session: "s1",
      media: "/g/t/m",
      kind: "hls",
      title: "Test",
      start: 0,
      source: "Demo",
      sourceId: "demo",
      sources: [],
      showSubtitles: false,
      autoNext: false,
      subtitles: [],
    };
    const stop = await stream.playInPieces(video, play, 0, () => {}, new AbortController().signal);
    const menu = stream.quality(video);
    const instance = instances[0]!;
    instance.levels = instance.variants;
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
    const release = await stream.playInPieces(
      video,
      { ...play, audio: "dub" },
      33,
      () => {},
      new AbortController().signal,
      720,
    );
    const next = instances.at(-1)!;
    expect(next.config.audioPreference?.lang).toBe("en");
    expect(next.startLevel).toBe(-1);
    expect(next.loadLevel).toBe(-1);
    next.levels = next.variants;
    next.manifest?.();
    expect(next.startLevel).toBe(3);
    expect(instances.at(-1)?.loadLevel).toBe(3);
    release();
  } finally {
    Object.assign(globalThis, { KunaiInside: prevInside, location: prevLocation });
  }
});
