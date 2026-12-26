import { describe, expect, test } from "bun:test";

import {
  configureYoutubeProvider,
  getYoutubeProviderConfig,
  normalizeYtDlpVideoInfo,
  toYoutubeVideoCatalogId,
  youtubeProviderModule,
} from "@kunai/providers/youtube";
import type { ProviderResolveInput, ProviderRuntimeContext } from "@kunai/types";

const TEST_CONTEXT: ProviderRuntimeContext = {
  providerId: "youtube",
  now: () => new Date().toISOString(),
};

const FIXTURE_VIDEO_ID = "jNQXAC9IVRw";

function buildResolveInput(): ProviderResolveInput {
  return {
    title: {
      id: toYoutubeVideoCatalogId(FIXTURE_VIDEO_ID),
      kind: "video",
      title: "Me at the zoo",
      externalIds: { youtubeId: FIXTURE_VIDEO_ID },
    },
    mediaKind: "video",
    preferredSubtitleLanguage: "en",
    qualityPreference: "best",
    intent: "play",
    allowedRuntimes: ["direct-http"],
  };
}

// Binary presence is what the resolve path gates on; metadata is injected
// so the binary is never invoked. skipIf keeps a missing binary a visible
// skip instead of a silent pass (#468).
const hasYtDlp = () => Boolean(Bun.which("yt-dlp"));
const ytdlpTest = test.skipIf(!hasYtDlp());

describe("resolveYoutube", () => {
  test("configureYoutubeProvider replaces previous runtime config", () => {
    configureYoutubeProvider({
      cookiesFromBrowser: "chrome",
      sponsorblockRemove: "sponsor,intro",
    });
    configureYoutubeProvider({});

    expect(getYoutubeProviderConfig().cookiesFromBrowser).toBeUndefined();
    expect(getYoutubeProviderConfig().sponsorblockRemove).toBeUndefined();
  });

  test.skipIf(hasYtDlp())("returns yt-dlp-missing when yt-dlp is absent", async () => {
    const resolve = youtubeProviderModule.resolve;
    if (!resolve) throw new Error("YouTube provider resolve adapter is not configured");

    const result = await resolve(buildResolveInput(), TEST_CONTEXT);
    expect(result.status).not.toBe("resolved");
    expect(result.failures.some((failure) => failure.code === "yt-dlp-missing")).toBe(true);
  });

  ytdlpTest("resolves watch URL candidates with requiresYtdl from metadata cache", async () => {
    const cache = new Map<string, unknown>();
    configureYoutubeProvider({
      metadataCache: {
        // SAFETY: deliberately partial test stub — the test only exercises the members it defines.
        get: (videoId) => cache.get(videoId) as never,
        set: (videoId, info) => {
          cache.set(videoId, info);
        },
      },
    });
    cache.set(
      FIXTURE_VIDEO_ID,
      normalizeYtDlpVideoInfo(
        {
          id: FIXTURE_VIDEO_ID,
          title: "Me at the zoo",
          duration: 19,
          formats: [
            { format_id: "18", height: 360, vcodec: "avc1", acodec: "mp4a", tbr: 500 },
            { format_id: "22", height: 720, vcodec: "avc1", acodec: "mp4a", tbr: 2000 },
          ],
        },
        FIXTURE_VIDEO_ID,
      ),
    );

    const resolve = youtubeProviderModule.resolve;
    if (!resolve) throw new Error("YouTube provider resolve adapter is not configured");

    const result = await resolve(buildResolveInput(), TEST_CONTEXT);
    expect(result.status).toBe("resolved");
    const selected = result.streams.find((stream) => stream.id === result.selectedStreamId);
    expect(selected?.url).toContain("youtube.com/watch");
    expect(selected?.requiresYtdl).toBe(true);
    expect(result.streams.length).toBeGreaterThan(0);
  });

  ytdlpTest("a live stream never goes above the quality asked for", async () => {
    const format = (format_id: string, height: number, acodec: string) => ({
      format_id,
      height,
      vcodec: "avc1",
      acodec,
      tbr: height,
    });
    const info = normalizeYtDlpVideoInfo(
      {
        id: FIXTURE_VIDEO_ID,
        title: "Live",
        is_live: true,
        formats: [format("high", 1080, "mp4a"), format("low", 480, "none")],
      },
      FIXTURE_VIDEO_ID,
    );
    configureYoutubeProvider({ metadataCache: { get: () => info, set: () => {} } });
    const resolve = youtubeProviderModule.resolve;
    if (!resolve) throw new Error("YouTube provider resolve adapter is not configured");
    const result = await resolve(
      { ...buildResolveInput(), qualityPreference: "480p" },
      TEST_CONTEXT,
    );
    const selected = result.streams.find((stream) => stream.id === result.selectedStreamId);
    expect(selected?.qualityLabel).toContain("480");
  });

  /**
   * Each configured player client becomes its own source. Clients fail
   * independently — one answers 403 on media URLs while another plays the same
   * video — so this is what lets startup source failover retry a different client
   * instead of ending playback.
   */
  describe("player-client failover lanes", () => {
    function seedMetadataCache() {
      const cache = new Map<string, unknown>();
      const seeded = normalizeYtDlpVideoInfo(
        {
          id: FIXTURE_VIDEO_ID,
          title: "Me at the zoo",
          duration: 19,
          formats: [{ format_id: "18", height: 360, vcodec: "avc1", acodec: "mp4a", tbr: 500 }],
        },
        FIXTURE_VIDEO_ID,
      );
      return {
        get: (videoId: string) => (videoId === FIXTURE_VIDEO_ID ? seeded : cache.get(videoId)),
        set: (videoId: string, info: unknown) => {
          cache.set(videoId, info);
        },
      } as never;
    }

    ytdlpTest("one source per configured client, each carrying only its own client", async () => {
      configureYoutubeProvider({
        metadataCache: seedMetadataCache(),
        extractorArgs: "youtube:player_client=mweb,tv_simply",
      });

      const resolve = youtubeProviderModule.resolve;
      if (!resolve) throw new Error("YouTube provider resolve adapter is not configured");
      const result = await resolve(buildResolveInput(), TEST_CONTEXT);

      expect(result.status).toBe("resolved");
      expect(result.sources?.map((source) => source.id)).toEqual([
        "source:youtube:mweb",
        "source:youtube:tv_simply",
      ]);
      // Exactly one selected lane; the rest are failover candidates.
      expect(result.sources?.filter((source) => source.status === "selected")).toHaveLength(1);

      const args = result.streams.map(
        (stream) => (stream.metadata as { extractorArgs?: string }).extractorArgs,
      );
      expect(args).toContain("youtube:player_client=mweb");
      expect(args).toContain("youtube:player_client=tv_simply");
      // A lane must never carry the full multi-client list, or failover is a no-op.
      expect(args.some((value) => value?.includes(","))).toBe(false);
    });

    ytdlpTest(
      "each quality variant lists every lane so a chosen quality can still fail over",
      async () => {
        configureYoutubeProvider({
          metadataCache: seedMetadataCache(),
          extractorArgs: "youtube:player_client=mweb,tv_simply",
        });

        const resolve = youtubeProviderModule.resolve;
        if (!resolve) throw new Error("YouTube provider resolve adapter is not configured");
        const result = await resolve(buildResolveInput(), TEST_CONTEXT);

        expect(result.variants?.length).toBeGreaterThan(0);
        for (const variant of result.variants ?? []) {
          expect(variant.streamIds).toHaveLength(2);
          expect(new Set(variant.streamIds).size).toBe(2);
        }
      },
    );

    ytdlpTest("a single configured client stays a single source", async () => {
      configureYoutubeProvider({
        metadataCache: seedMetadataCache(),
        extractorArgs: "youtube:player_client=mweb",
      });

      const resolve = youtubeProviderModule.resolve;
      if (!resolve) throw new Error("YouTube provider resolve adapter is not configured");
      const result = await resolve(buildResolveInput(), TEST_CONTEXT);

      expect(result.sources).toHaveLength(1);
      expect(result.sources?.[0]?.id).toBe("source:youtube:mweb");
    });
  });
});

ytdlpTest(
  "exact format selection survives resolve and clients are labelled as connection fallbacks",
  async () => {
    const metadata = normalizeYtDlpVideoInfo(
      {
        id: FIXTURE_VIDEO_ID,
        title: "Me at the zoo",
        formats: [
          { format_id: "137", height: 1080, vcodec: "avc1", acodec: "none", fps: 30, tbr: 4500 },
          { format_id: "248", height: 1080, vcodec: "vp9", acodec: "none", fps: 60, tbr: 3000 },
          { format_id: "18", height: 360, vcodec: "avc1", acodec: "mp4a" },
        ],
      },
      FIXTURE_VIDEO_ID,
    );
    configureYoutubeProvider({
      extractorArgs: "youtube:player_client=visionos,web",
      metadataCache: { get: () => metadata, set: () => {} },
    });
    const resolve = youtubeProviderModule.resolve;
    if (!resolve) throw new Error("YouTube provider resolve adapter is not configured");
    const result = await resolve(buildResolveInput(), TEST_CONTEXT);
    expect(result.streams).toHaveLength(6);
    expect(new Set(result.streams.map((stream) => stream.id)).size).toBe(6);
    expect(result.variants).toHaveLength(3);
    expect(
      result.streams
        .filter((stream) => stream.metadata?.formatId === "137")
        .every((stream) => stream.metadata?.ytdlFormat === "137+ba"),
    ).toBe(true);
    expect(
      result.streams.find((stream) => stream.metadata?.formatId === "18")?.metadata?.ytdlFormat,
    ).toBe("18");
    expect(result.sources?.[0]?.label).toBe("YouTube · primary connection");
    expect(result.sources?.[1]?.label).toBe("YouTube · fallback connection 1");
  },
);

ytdlpTest(
  "preserves 4K explicit formats, alternate audio preference, and audio inventory without extra fetches",
  async () => {
    const metadata = normalizeYtDlpVideoInfo(
      {
        id: FIXTURE_VIDEO_ID,
        title: "4K Multi-Audio",
        formats: [
          {
            format_id: "401",
            width: 3840,
            height: 2160,
            vcodec: "av01.0.12M.08",
            acodec: "none",
            fps: 60,
            tbr: 18000,
          },
          {
            format_id: "313",
            width: 2160,
            height: 3840,
            vcodec: "vp9",
            acodec: "none",
            fps: 30,
            tbr: 15000,
          },
          {
            format_id: "18",
            width: 640,
            height: 360,
            vcodec: "avc1",
            acodec: "mp4a",
            language: "en",
          },
          {
            format_id: "251",
            vcodec: "none",
            acodec: "opus",
            language: "en-US",
            language_preference: 10,
          },
          {
            format_id: "251-1",
            vcodec: "none",
            acodec: "opus",
            language: "es-419",
            language_preference: -1,
          },
          {
            format_id: "251-2",
            vcodec: "none",
            acodec: "opus",
            language: "ja",
            language_preference: -1,
          },
        ],
      },
      FIXTURE_VIDEO_ID,
    );
    let fetches = 0;
    configureYoutubeProvider({
      extractorArgs: "youtube:player_client=visionos,web",
      metadataService: {
        get: () => metadata,
        getOrFetch: async () => {
          fetches += 1;
          return metadata;
        },
      },
    });
    const resolve = youtubeProviderModule.resolve;
    if (!resolve) throw new Error("YouTube provider resolve adapter is not configured");

    const esResult = await resolve(
      { ...buildResolveInput(), qualityPreference: "4K", preferredAudioLanguage: "es" },
      TEST_CONTEXT,
    );
    const selected4k = esResult.streams.find((stream) => stream.id === esResult.selectedStreamId);
    expect(selected4k?.metadata?.formatId).toBe("401");
    expect(selected4k?.metadata?.ytdlFormat).toBe("401+ba[language~='(?i)^es(?:[-_]|$)']/401+ba");
    expect(selected4k?.audioLanguages).toEqual(["en", "es", "ja"]);
    expect(
      esResult.streams.find((stream) => stream.metadata?.formatId === "18")?.audioLanguages,
    ).toEqual(["en"]);
    expect(
      esResult.streams.find((stream) => stream.metadata?.formatId === "18")?.metadata?.ytdlFormat,
    ).toBe("18");

    // Explicit format id selection preserves #313 (portrait 4K) and switches audio cleanly.
    const explicitResult = await resolve(
      { ...buildResolveInput(), qualityPreference: "#313", preferredAudioLanguage: "ja" },
      TEST_CONTEXT,
    );
    const selected313 = explicitResult.streams.find(
      (stream) => stream.id === explicitResult.selectedStreamId,
    );
    expect(selected313?.qualityRank).toBe(2160);
    expect(selected313?.metadata?.formatId).toBe("313");
    expect(selected313?.metadata?.ytdlFormat).toBe("313+ba[language~='(?i)^ja(?:[-_]|$)']/313+ba");
    expect(fetches).toBe(2);

    // Default "original" audio on a multi-audio video explicitly targets the original language.
    const origResult = await resolve(
      { ...buildResolveInput(), qualityPreference: "4K", preferredAudioLanguage: "original" },
      TEST_CONTEXT,
    );
    const selectedOrig = origResult.streams.find(
      (stream) => stream.id === origResult.selectedStreamId,
    );
    expect(selectedOrig?.metadata?.ytdlFormat).toBe("401+ba[language~='(?i)^en(?:[-_]|$)']/401+ba");

    // Audio-only mode emits a dedicated audio selector and marks audioOnly on metadata.
    configureYoutubeProvider({
      extractorArgs: "youtube:player_client=visionos,web",
      audioOnly: true,
      metadataService: {
        get: () => metadata,
        getOrFetch: async () => metadata,
      },
    });
    const audioOnlyResult = await resolve(
      { ...buildResolveInput(), preferredAudioLanguage: "es" },
      TEST_CONTEXT,
    );
    const audioStream = audioOnlyResult.streams.find(
      (stream) => stream.id === audioOnlyResult.selectedStreamId,
    );
    expect(audioStream?.qualityLabel).toBe("Audio only");
    expect(audioStream?.metadata?.audioOnly).toBe(true);
    expect(audioStream?.metadata?.ytdlFormat).toBe("ba[language~='(?i)^es(?:[-_]|$)']/ba/b");
  },
);
