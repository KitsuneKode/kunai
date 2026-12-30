import { expect, test } from "bun:test";

import { capQualityPreference } from "@/app/playback/playback-source-failover";
import {
  applyPreferredStreamSelection,
  buildPlaybackControlSummary,
  buildMediaTrackPickerOptions,
  buildQualityPickerOptions,
  buildSourcePickerOptions,
  buildStreamPickerOptions,
  buildStreamInventoryView,
  decodeMediaTrackPickerSelection,
  isCurrentStreamSelection,
  streamSelectionFromSource,
  streamSelectionFromStream,
  type StreamSelectionIntent,
  streamSelectionFromTrackPick,
  shouldOfferPrePlayConfirm,
  shouldSkipExternalSubtitleLookup,
} from "@/app/playback/source-quality";
import type { StreamInfo } from "@/domain/types";
import { providerResolveResultToStreamInfo } from "@/services/providers/provider-result-adapter";

const streamWithCandidates: StreamInfo = {
  url: "https://cdn.example/1080.m3u8",
  headers: { referer: "https://example.com" },
  timestamp: Date.now(),
  providerResolveResult: {
    status: "resolved",
    providerId: "vidking",
    selectedStreamId: "stream-1080",
    streams: [
      {
        id: "stream-1080",
        providerId: "vidking",
        sourceId: "source-a",
        protocol: "hls",
        container: "m3u8",
        audioLanguages: ["ja"],
        hardSubLanguage: "en",
        qualityLabel: "1080p",
        qualityRank: 1080,
        url: "https://cdn.example/1080.m3u8",
        headers: { referer: "https://example.com" },
        confidence: 0.9,
        cachePolicy: {
          ttlClass: "stream-manifest",
          scope: "local",
          keyParts: [],
        },
      },
      {
        id: "stream-720",
        providerId: "vidking",
        sourceId: "source-a",
        protocol: "hls",
        container: "m3u8",
        audioLanguages: ["en"],
        qualityLabel: "720p",
        qualityRank: 720,
        url: "https://cdn.example/720.m3u8",
        headers: { referer: "https://example.com" },
        confidence: 0.9,
        cachePolicy: {
          ttlClass: "stream-manifest",
          scope: "local",
          keyParts: [],
        },
      },
      {
        id: "stream-480-source-b",
        providerId: "vidking",
        sourceId: "source-b",
        protocol: "hls",
        qualityLabel: "480p",
        qualityRank: 480,
        url: "https://cdn.example/source-b-480.m3u8",
        headers: { referer: "https://example.com" },
        confidence: 0.9,
        cachePolicy: {
          ttlClass: "stream-manifest",
          scope: "local",
          keyParts: [],
        },
      },
    ],
    sources: [
      {
        id: "source-a",
        providerId: "vidking",
        kind: "mirror",
        status: "selected",
        confidence: 0.9,
      },
      {
        id: "source-b",
        providerId: "vidking",
        kind: "mirror",
        status: "available",
        confidence: 0.8,
      },
    ],
    subtitles: [],
    trace: {
      id: "trace-1",
      startedAt: new Date().toISOString(),
      cacheHit: false,
      title: {
        id: "1",
        kind: "series",
        title: "Demo",
      },
      steps: [],
      failures: [],
    },
    failures: [],
  },
};

const streamWithSubtitles: StreamInfo = {
  ...streamWithCandidates,
  providerResolveResult: {
    ...streamWithCandidates.providerResolveResult!,
    subtitles: [
      {
        id: "sub-en",
        providerId: "vidking",
        sourceId: "source-a",
        variantId: "variant-1080",
        url: "https://subs.example/en.vtt",
        language: "en",
        source: "provider",
        confidence: 0.9,
        cachePolicy: {
          ttlClass: "subtitle-list",
          scope: "local",
          keyParts: [],
        },
      },
      {
        id: "sub-fr",
        providerId: "vidking",
        sourceId: "source-a",
        url: "https://subs.example/fr.vtt",
        language: "fr",
        source: "provider",
        confidence: 0.8,
        cachePolicy: {
          ttlClass: "subtitle-list",
          scope: "local",
          keyParts: [],
        },
      },
    ],
    streams: streamWithCandidates.providerResolveResult!.streams.map((candidate) =>
      candidate.id === "stream-1080"
        ? {
            ...candidate,
            variantId: "variant-1080",
            artwork: { seekBarVttUrl: "https://cdn.example/timing.vtt" },
            metadata: { intro: { start: 90, end: 180 } },
          }
        : candidate,
    ),
  },
};

test("buildSourcePickerOptions includes current source label", () => {
  const options = buildSourcePickerOptions(streamWithCandidates);
  expect(options.find((option) => option.value === "source-a")?.label).toContain("current");
  expect(options.map((option) => option.value)).toEqual(["source-a", "source-b"]);
});

test("buildSourcePickerOptions summarizes quality and language inventory", () => {
  const options = buildSourcePickerOptions(streamWithCandidates);
  const current = options.find((option) => option.value === "source-a");
  expect(current?.detail).toContain("quality 1080p/720p");
  expect(current?.detail).toContain("audio ja/en");
  expect(current?.detail).toContain("hardsub en");
});

test("buildSourcePickerOptions includes provider health and host hints", () => {
  const stream = {
    ...streamWithCandidates,
    providerResolveResult: {
      ...streamWithCandidates.providerResolveResult!,
      sources: [
        {
          id: "source-a",
          providerId: "vidking",
          kind: "mirror",
          status: "selected",
          host: "fast.example",
          confidence: 0.9,
        },
        {
          id: "source-b",
          providerId: "vidking",
          kind: "mirror",
          status: "failed",
          host: "slow.example",
          confidence: 0.8,
        },
      ],
    },
  } satisfies StreamInfo;

  const options = buildSourcePickerOptions(stream);

  expect(options.find((option) => option.value === "source-a")?.detail).toContain(
    "selected, host fast.example",
  );
  expect(options.find((option) => option.value === "source-b")?.detail).toContain(
    "failed, host slow.example",
  );
});

test("buildSourcePickerOptions distinguishes soft subtitles from hardsub inventory", () => {
  const options = buildSourcePickerOptions(streamWithSubtitles);
  const current = options.find((option) => option.value === "source-a");
  expect(current?.detail).toContain("hardsub en");
  expect(current?.detail).toContain("soft subs en/fr");
});

test("buildQualityPickerOptions sorts by highest quality first", () => {
  const options = buildQualityPickerOptions(streamWithCandidates);
  expect(options.map((option) => option.value)).toEqual([
    "stream-1080",
    "stream-720",
    "stream-480-source-b",
  ]);
});

test("deferred-only streams stay resolvable but are excluded from manual quality picks", () => {
  const deferredOnly = {
    id: "stream-deferred",
    providerId: "vidking" as const,
    sourceId: "source-a",
    protocol: "hls" as const,
    container: "m3u8" as const,
    qualityLabel: "720p",
    qualityRank: 720,
    deferredLocator: "allmanga-ak:pending",
    confidence: 0.9,
    cachePolicy: {
      ttlClass: "stream-manifest" as const,
      scope: "local" as const,
      keyParts: [],
    },
  };
  const stream = {
    ...streamWithCandidates,
    providerResolveResult: {
      ...streamWithCandidates.providerResolveResult!,
      streams: [streamWithCandidates.providerResolveResult!.streams[0]!, deferredOnly],
    },
  } satisfies StreamInfo;

  expect(buildQualityPickerOptions(stream).map((option) => option.value)).toEqual(["stream-1080"]);
  expect(buildPlaybackControlSummary(stream).streamCount).toBe(1);

  const resolved = providerResolveResultToStreamInfo({
    result: {
      status: "resolved",
      providerId: "vidking",
      selectedStreamId: deferredOnly.id,
      streams: [deferredOnly],
      subtitles: [],
      trace: stream.providerResolveResult!.trace,
      failures: [],
    },
    title: "Deferred",
    subtitlePreference: "none",
  });
  expect(resolved?.deferredLocator).toBe("allmanga-ak:pending");
  expect(resolved?.url).toBe("allmanga-ak:pending");
});

test("buildQualityPickerOptions exposes audio and hard-subtitle language details", () => {
  const options = buildQualityPickerOptions(streamWithCandidates);
  expect(options[0]?.detail).toContain("hls, m3u8, audio ja, hardsub en");
  expect(options[1]?.detail).toContain("hls, m3u8, audio en");
});

test("buildQualityPickerOptions shows soft subtitles linked to the selected variant", () => {
  const options = buildQualityPickerOptions(streamWithSubtitles);
  expect(options[0]?.detail).toContain("hls, m3u8, audio ja, hardsub en, soft subs en");
});

test("buildQualityPickerOptions includes selected host timing and subtitle hints", () => {
  const options = buildQualityPickerOptions(streamWithSubtitles);
  expect(options[0]?.detail).toContain("selected");
  expect(options[0]?.detail).toContain("host cdn.example");
  expect(options[0]?.detail).toContain("has timing");
  expect(options[0]?.detail).toContain("seek thumbnails");
  expect(options[0]?.detail).toContain("1 subtitle");
});

test("buildPlaybackControlSummary exposes compact hybrid UI affordances", () => {
  const summary = buildPlaybackControlSummary({
    ...streamWithSubtitles,
    subtitle: "https://subs.example/en.vtt",
  });

  expect(summary).toMatchObject({
    hasInventory: true,
    sourceCount: 2,
    streamCount: 3,
    qualityCount: 3,
    audioLanguages: ["ja", "en"],
    hardSubLanguages: ["en"],
    softSubtitleLanguages: ["en", "fr"],
    showSourceControl: true,
    showQualityControl: true,
    showMediaTrackControl: true,
    summary: "vidking",
  });
  expect(summary.detail).toContain("2 sources");
  expect(summary.detail).toContain("quality 1080p/720p/480p");
  expect(summary.detail).toContain("audio ja/en");
  expect(summary.detail).toContain("soft subs en/fr");
});

test("buildPlaybackControlSummary keeps one-off direct streams compact", () => {
  expect(buildPlaybackControlSummary(null)).toEqual({
    hasInventory: false,
    sourceCount: 0,
    streamCount: 0,
    qualityCount: 0,
    audioLanguages: [],
    hardSubLanguages: [],
    softSubtitleLanguages: [],
    showSourceControl: false,
    showQualityControl: false,
    showMediaTrackControl: false,
    summary: "direct stream",
  });
});

test("buildStreamPickerOptions combines source quality audio and subtitle details", () => {
  const options = buildStreamPickerOptions(streamWithCandidates);

  expect(options.map((option) => option.value)).toEqual([
    "stream-1080",
    "stream-720",
    "stream-480-source-b",
  ]);
  expect(options[0]?.label).toBe("source-a, 1080p, current");
  expect(options[0]?.detail).toBe("hls, m3u8, audio ja, hardsub en");
  expect(options[1]?.label).toBe("source-a, 720p");
  expect(options[1]?.detail).toBe("hls, m3u8, audio en");
});

test("buildMediaTrackPickerOptions combines streams and soft subtitle controls", () => {
  const options = buildMediaTrackPickerOptions({
    ...streamWithSubtitles,
    subtitle: "https://subs.example/en.vtt",
    subtitleList: [
      { url: "https://subs.example/en.vtt", language: "en", display: "English" },
      { url: "https://subs.example/fr.vtt", language: "fr", display: "French" },
    ],
  });

  expect(options.map((option) => option.value)).toEqual([
    "stream:stream-1080",
    "stream:stream-720",
    "stream:stream-480-source-b",
    "audio:ja:stream-1080",
    "audio:en:stream-720",
    "hardsub:en:stream-1080",
    "subtitle:https%3A%2F%2Fsubs.example%2Fen.vtt",
    "subtitle:https%3A%2F%2Fsubs.example%2Ffr.vtt",
    "subtitle:none",
  ]);
  // Language badges come from the normalized ISO code + role via the typed seam.
  expect(options.find((option) => option.value === "audio:ja:stream-1080")?.label).toBe(
    "JA audio, current",
  );
  expect(options.find((option) => option.value === "audio:en:stream-720")?.detail).toContain(
    "Switches to cached stream inventory",
  );
  expect(options.find((option) => option.value === "hardsub:en:stream-1080")?.label).toBe(
    "EN hardsub, current",
  );
  expect(options.find((option) => option.value === "subtitle:none")?.label).toBe("Subtitles off");
});

test("decodeMediaTrackPickerSelection decodes stream language subtitle and subtitle-off choices", () => {
  expect(decodeMediaTrackPickerSelection("stream:stream-720")).toEqual({
    kind: "stream",
    streamId: "stream-720",
  });
  expect(decodeMediaTrackPickerSelection("audio:en:stream-720")).toEqual({
    kind: "audio",
    language: "en",
    streamId: "stream-720",
  });
  expect(decodeMediaTrackPickerSelection("hardsub:en:stream-1080")).toEqual({
    kind: "hardsub",
    language: "en",
    streamId: "stream-1080",
  });
  expect(decodeMediaTrackPickerSelection("subtitle:https%3A%2F%2Fsubs.example%2Fen.vtt")).toEqual({
    kind: "subtitle",
    subtitleUrl: "https://subs.example/en.vtt",
  });
  expect(decodeMediaTrackPickerSelection("subtitle:none")).toEqual({
    kind: "subtitle-off",
  });
});

test("applyPreferredStreamSelection prefers explicit stream id override", () => {
  const next = applyPreferredStreamSelection(
    streamWithCandidates,
    streamSelectionFromStream("stream-720"),
  );
  expect(next.url).toBe("https://cdn.example/720.m3u8");
  expect(next.audioLanguages).toEqual(["en"]);
  expect(next.hardSubLanguage).toBeUndefined();
  expect(next.providerResolveResult?.selectedStreamId).toBe("stream-720");
});

test("a hand-picked stream may open its own quality; anything else keeps to the setting", () => {
  const limit = (selection: StreamSelectionIntent) =>
    applyPreferredStreamSelection(streamWithCandidates, selection, "720p").qualityLimit;

  expect(limit(streamSelectionFromStream("stream-1080"))).toBe("1080p");
  expect(limit({ sourceId: null, streamId: null })).toBe("720p");
  expect(limit(streamSelectionFromStream("a stream that is gone"))).toBe("720p");
});

test("applyPreferredStreamSelection drops reachability attestation when the selection changes", () => {
  const verified = {
    ...streamWithCandidates,
    providerResolveResult: {
      ...streamWithCandidates.providerResolveResult!,
      streamReachabilityVerified: true,
    },
  } satisfies StreamInfo;

  const switched = applyPreferredStreamSelection(verified, streamSelectionFromStream("stream-720"));
  expect(switched.providerResolveResult?.selectedStreamId).toBe("stream-720");
  expect(switched.providerResolveResult?.streamReachabilityVerified).toBe(false);

  const noop = applyPreferredStreamSelection(verified, streamSelectionFromStream("stream-1080"));
  expect(noop.providerResolveResult?.streamReachabilityVerified).toBe(true);
});

test("isCurrentStreamSelection detects no-op stream and source selections", () => {
  expect(
    isCurrentStreamSelection(streamWithCandidates, streamSelectionFromStream("stream-1080")),
  ).toBe(true);
  expect(
    isCurrentStreamSelection(streamWithCandidates, streamSelectionFromStream("stream-720")),
  ).toBe(false);
  expect(
    isCurrentStreamSelection(streamWithCandidates, streamSelectionFromSource("source-a")),
  ).toBe(true);
  expect(
    isCurrentStreamSelection(streamWithCandidates, streamSelectionFromSource("source-b")),
  ).toBe(false);
});

test("applyPreferredStreamSelection falls back to best quality in preferred source", () => {
  const next = applyPreferredStreamSelection(
    streamWithCandidates,
    streamSelectionFromSource("source-b"),
  );
  expect(next.url).toBe("https://cdn.example/source-b-480.m3u8");
  expect(next.audioLanguages).toBeUndefined();
  expect(next.hardSubLanguage).toBeUndefined();
  expect(next.providerResolveResult?.selectedStreamId).toBe("stream-480-source-b");
});

test("applyPreferredStreamSelection fails over to a same-label sibling when the pinned stream is dead", () => {
  const result = streamWithCandidates.providerResolveResult;
  if (!result) throw new Error("fixture needs an inventory");
  const deadFirst = {
    ...streamWithCandidates,
    providerResolveResult: {
      ...result,
      selectedStreamId: "stream-1080-dead",
      streams: [
        {
          id: "stream-1080-dead",
          providerId: "vidking",
          sourceId: "source-a",
          protocol: "hls" as const,
          container: "m3u8" as const,
          qualityLabel: "1080p",
          qualityRank: 1080,
          headers: { referer: "https://example.com" },
          confidence: 0.9,
          cachePolicy: {
            ttlClass: "stream-manifest" as const,
            scope: "local" as const,
            keyParts: [],
          },
        },
        {
          id: "stream-1080-live",
          providerId: "vidking",
          sourceId: "source-a",
          protocol: "hls" as const,
          container: "m3u8" as const,
          qualityLabel: "1080p",
          qualityRank: 1080,
          url: "https://cdn2.example/1080.m3u8",
          headers: { referer: "https://example.com" },
          confidence: 0.9,
          cachePolicy: {
            ttlClass: "stream-manifest" as const,
            scope: "local" as const,
            keyParts: [],
          },
        },
      ],
    },
  };

  const next = applyPreferredStreamSelection(
    deadFirst,
    streamSelectionFromStream("stream-1080-dead"),
    "720p",
  );
  expect(next.url).toBe("https://cdn2.example/1080.m3u8");
  // Still the quality that was picked by hand, not the 720p in Settings.
  expect(next.qualityLimit).toBe("1080p");
  expect(next.providerResolveResult?.selectedStreamId).toBe("stream-1080-live");
});

test("applyPreferredStreamSelection clears provider subtitle from a different source", () => {
  const next = applyPreferredStreamSelection(
    {
      ...streamWithSubtitles,
      subtitle: "https://subs.example/fr.vtt",
      subtitleSource: "provider",
    },
    streamSelectionFromSource("source-b"),
  );

  expect(next.providerResolveResult?.selectedStreamId).toBe("stream-480-source-b");
  expect(next.subtitle).toBeUndefined();
  expect(next.subtitleSource).toBe("none");
});

test("applyPreferredStreamSelection keeps non-provider subtitle on stream switch", () => {
  const next = applyPreferredStreamSelection(
    {
      ...streamWithSubtitles,
      subtitle: "https://wyzie.example/en.vtt",
      subtitleSource: "wyzie",
    },
    streamSelectionFromSource("source-b"),
  );

  expect(next.providerResolveResult?.selectedStreamId).toBe("stream-480-source-b");
  expect(next.subtitle).toBe("https://wyzie.example/en.vtt");
  expect(next.subtitleSource).toBe("wyzie");
});

test("streamSelectionFromTrackPick maps each panel section to a restart intent", () => {
  expect(streamSelectionFromTrackPick({ section: "source", value: "source-b" })).toEqual({
    sourceId: "source-b",
    streamId: null,
  });
  expect(streamSelectionFromTrackPick({ section: "quality", value: "stream-720" })).toEqual({
    sourceId: null,
    streamId: "stream-720",
  });
  expect(streamSelectionFromTrackPick({ section: "audio", value: "stream-jp" })).toEqual({
    sourceId: null,
    streamId: "stream-jp",
  });
  expect(streamSelectionFromTrackPick({ section: "hardsub", value: "stream-en" })).toEqual({
    sourceId: null,
    streamId: "stream-en",
  });
  expect(streamSelectionFromTrackPick({ section: "provider", value: "miruro" })).toEqual({
    sourceId: null,
    streamId: null,
    providerId: "miruro",
  });
  expect(streamSelectionFromTrackPick({ section: "audio", value: "audio-mode:dub" })).toEqual({
    sourceId: null,
    streamId: null,
    audioMode: "dub",
  });
  // Subtitles attach in mpv — no pre-play restart path.
  expect(
    streamSelectionFromTrackPick({ section: "subtitle", value: "https://x/sub.vtt" }),
  ).toBeNull();
});

test("shouldSkipExternalSubtitleLookup is true when hardsub satisfies preference", () => {
  expect(shouldSkipExternalSubtitleLookup(streamWithCandidates, "en")).toBe(true);
  expect(shouldSkipExternalSubtitleLookup(streamWithCandidates, "interactive")).toBe(false);
});

test("shouldOfferPrePlayConfirm honors the mode contract", () => {
  const withChoices = buildPlaybackControlSummary(streamWithSubtitles);
  expect(shouldOfferPrePlayConfirm("off", withChoices)).toBe(false);
  expect(shouldOfferPrePlayConfirm("when-choices", withChoices)).toBe(true);
  expect(shouldOfferPrePlayConfirm("always", withChoices)).toBe(true);

  // A bare direct stream has no inventory to confirm — never prompt on it.
  const direct = buildPlaybackControlSummary(null);
  expect(shouldOfferPrePlayConfirm("when-choices", direct)).toBe(false);
  expect(shouldOfferPrePlayConfirm("always", direct)).toBe(false);
});

test("shouldOfferPrePlayConfirm skips inventories with nothing switchable", () => {
  const summary = buildPlaybackControlSummary(streamWithSubtitles);
  // Same inventory shape but a single source, a single playable stream, and
  // no track controls — "when-choices" must not nag on a dead-simple play.
  expect(
    shouldOfferPrePlayConfirm("when-choices", {
      ...summary,
      sourceCount: 1,
      showSourceControl: true,
      showQualityControl: false,
      showMediaTrackControl: false,
    }),
  ).toBe(false);
  // Multiple real sources still prompt even when quality is fixed.
  expect(
    shouldOfferPrePlayConfirm("when-choices", {
      ...summary,
      sourceCount: 2,
      showQualityControl: false,
      showMediaTrackControl: false,
    }),
  ).toBe(true);
});

test("late attached subtitles reach the Tracks view without rewriting provider inventory", () => {
  const providerResult = streamWithSubtitles.providerResolveResult!;
  const before = JSON.stringify(providerResult);
  const url = "https://wyzie.example/es.vtt";
  const view = buildStreamInventoryView({
    ...streamWithSubtitles,
    subtitle: url,
    subtitleList: [
      { url, language: "es", display: "Spanish · search" },
      { url, language: "es", display: "Duplicate search row" },
      { url: "https://subs.example/en.vtt", language: "en" },
    ],
  });
  const attached = view?.subtitleOptions.filter((option) => option.subtitleUrl === url);
  expect(attached).toHaveLength(1);
  expect(attached?.[0]).toMatchObject({
    label: "Spanish · search",
    state: "selected",
    delivery: "external",
    restartRequired: false,
  });
  expect(
    view?.subtitleOptions.filter((option) => option.subtitleUrl === "https://subs.example/en.vtt"),
  ).toHaveLength(1);
  expect(
    view?.subtitleOptions.find((option) => option.subtitleUrl === "https://subs.example/fr.vtt"),
  ).toBeDefined();
  expect(JSON.stringify(providerResult)).toBe(before);
});

test("late subtitle view can select Off without losing attached track choices", () => {
  const view = buildStreamInventoryView({
    ...streamWithCandidates,
    subtitle: undefined,
    subtitleList: [{ url: "https://wyzie.example/es.vtt", language: "es" }],
  });
  expect(view?.subtitleOptions.find((option) => option.delivery === "off")?.state).toBe("selected");
  expect(
    view?.subtitleOptions.find((option) => option.subtitleUrl === "https://wyzie.example/es.vtt"),
  ).toMatchObject({ state: "available", restartRequired: false });
});

test("a source switch retains the requested quality and Auto can reverse it", () => {
  const selection = streamSelectionFromSource("source-a");
  expect(
    applyPreferredStreamSelection(streamWithCandidates, selection, "720p").providerResolveResult
      ?.selectedStreamId,
  ).toBe("stream-720");
  expect(
    applyPreferredStreamSelection(streamWithCandidates, selection, "best").providerResolveResult
      ?.selectedStreamId,
  ).toBe("stream-1080");
  expect(
    applyPreferredStreamSelection(
      streamWithCandidates,
      streamSelectionFromStream("stream-720"),
      "best",
    ).providerResolveResult?.selectedStreamId,
  ).toBe("stream-720");
  expect(streamSelectionFromTrackPick({ section: "quality", value: "quality:auto" })).toEqual({
    sourceId: null,
    streamId: null,
    automaticQuality: true,
  });
});

test("a recovery step-down lands on 1080p even after the re-resolve rotates stream ids", () => {
  // The re-resolve after a failure hands back fresh URLs, so stream ids (URL
  // hashes) change; the step-down holds because it is a ceiling, not an id.
  const base = streamWithCandidates.providerResolveResult!;
  const rotated = base.streams.map((candidate) => ({
    ...candidate,
    id: `${candidate.id}-rotated`,
    url: `${candidate.url}?token=fresh`,
  }));
  const fourK = {
    ...rotated[0]!,
    id: "stream-2160-rotated",
    qualityLabel: "4K",
    qualityRank: 2160,
  };
  const reResolved: StreamInfo = {
    ...streamWithCandidates,
    providerResolveResult: {
      ...base,
      selectedStreamId: fourK.id,
      streams: [fourK, ...rotated],
    },
  };
  const ceiling = { sourceId: "source-a", maxRank: 1080 };
  expect(
    applyPreferredStreamSelection(
      reResolved,
      streamSelectionFromSource("source-a"),
      capQualityPreference("best", ceiling),
    ).providerResolveResult?.selectedStreamId,
  ).toBe("stream-1080-rotated");
});

test("source switches respect a quality ceiling when the exact resolution is absent", () => {
  expect(
    applyPreferredStreamSelection(
      streamWithCandidates,
      streamSelectionFromSource("source-a"),
      "900p",
    ).providerResolveResult?.selectedStreamId,
  ).toBe("stream-720");
});

test("YouTube quality picker offers each exact format once and keeps the active connection", () => {
  const base = streamWithCandidates.providerResolveResult!;
  const youtube: StreamInfo = {
    ...streamWithCandidates,
    providerResolveResult: {
      ...base,
      providerId: "youtube",
      selectedStreamId: "web-137",
      streams: ["visionos", "web"].flatMap((client) =>
        ["137", "248"].map((formatId) => ({
          ...base.streams[0]!,
          id: `${client}-${formatId}`,
          providerId: "youtube",
          protocol: "youtube" as const,
          sourceId: client,
          variantId: `format-${formatId}`,
          qualityLabel: `1080p · #${formatId}`,
        })),
      ),
    },
  };
  const options = buildQualityPickerOptions(youtube);
  expect(options.map((option) => option.value)).toEqual(["web-137", "web-248"]);
  expect(options.filter((option) => option.label.includes("current"))).toHaveLength(1);
  const changed = applyPreferredStreamSelection(
    youtube,
    streamSelectionFromStream(options[1]!.value),
  );
  expect(changed.providerResolveResult?.selectedStreamId).toBe("web-248");
});

test("YouTube format and connection picks update the options shipped to mpv", () => {
  const base = streamWithCandidates.providerResolveResult!;
  const youtube = {
    ...streamWithCandidates,
    requiresYtdl: true,
    ytdlFormat: "137+ba",
    ytdlRawOptions: "extractor-args=%30%youtube:player_client=visionos,sub-langs=%3%all",
    providerResolveResult: {
      ...base,
      providerId: "youtube",
      selectedStreamId: "visionos-137",
      streams: ["visionos", "web"].flatMap((client) =>
        ["248", "137"].map((formatId) => ({
          ...base.streams[0]!,
          id: `${client}-${formatId}`,
          providerId: "youtube",
          sourceId: client,
          variantId: `format-${formatId}`,
          requiresYtdl: true,
          protocol: "youtube" as const,
          qualityLabel: `1080p · #${formatId}`,
          metadata: {
            ytdlFormat: `${formatId}+ba`,
            extractorArgs: `youtube:player_client=${client}`,
          },
        })),
      ),
    },
  };
  const formatPick = applyPreferredStreamSelection(
    youtube,
    streamSelectionFromStream("web-248"),
    undefined,
    "fr",
  );
  expect(formatPick.ytdlFormat).toBe("248+ba");
  expect(formatPick.ytdlRawOptions).toContain("player_client=web");
  expect(formatPick.ytdlRawOptions).not.toContain("sub-langs=");
  const withoutSubtitles = applyPreferredStreamSelection(
    youtube,
    streamSelectionFromStream("web-248"),
    undefined,
    "none",
  );
  expect(withoutSubtitles.ytdlRawOptions).not.toContain("sub-langs=");
  // A connection change alone must not silently change the codec/format.
  const connectionPick = applyPreferredStreamSelection(
    youtube,
    streamSelectionFromSource("web"),
    "1080p",
    "fr",
  );
  expect(connectionPick.providerResolveResult?.selectedStreamId).toBe("web-137");
  expect(connectionPick.ytdlFormat).toBe("137+ba");
  const automaticPick = applyPreferredStreamSelection(
    youtube,
    { sourceId: "web", streamId: null, automaticQuality: true },
    "best",
    "fr",
  );
  expect(automaticPick.providerResolveResult?.selectedStreamId).toBe("web-248");
});

test("a single YouTube format across two connections does not advertise a quality choice", () => {
  const base = streamWithCandidates.providerResolveResult!;
  const youtube = {
    ...streamWithCandidates,
    providerResolveResult: {
      ...base,
      providerId: "youtube",
      selectedStreamId: "web-137",
      streams: ["visionos", "web"].map((client) => ({
        ...base.streams[0]!,
        id: `${client}-137`,
        providerId: "youtube",
        sourceId: client,
        variantId: "format-137",
        qualityLabel: "1080p",
      })),
    },
  };
  expect(buildPlaybackControlSummary(youtube).showQualityControl).toBe(false);
  expect(buildPlaybackControlSummary(youtube).qualityCount).toBe(1);
});

test("applyPreferredStreamSelection keeps remembered audio language across source switches and falls back quietly", () => {
  const base = streamWithCandidates.providerResolveResult!;
  const multiAudio = {
    ...streamWithCandidates,
    providerResolveResult: {
      ...base,
      selectedStreamId: "a-en",
      streams: [
        {
          ...base.streams[0]!,
          id: "a-en",
          sourceId: "src-a",
          audioLanguages: ["en"],
          qualityRank: 1080,
        },
        {
          ...base.streams[0]!,
          id: "a-fr",
          sourceId: "src-a",
          audioLanguages: ["fr"],
          qualityRank: 1080,
        },
        {
          ...base.streams[0]!,
          id: "b-en",
          sourceId: "src-b",
          audioLanguages: ["en"],
          qualityRank: 1080,
        },
        {
          ...base.streams[0]!,
          id: "b-fr",
          sourceId: "src-b",
          audioLanguages: ["fra"],
          qualityRank: 720,
        },
        {
          ...base.streams[0]!,
          id: "c-en",
          sourceId: "src-c",
          audioLanguages: ["en"],
          qualityRank: 1080,
        },
      ],
    },
  };

  expect(
    applyPreferredStreamSelection(
      multiAudio,
      { sourceId: "src-b", streamId: null },
      "best",
      undefined,
      undefined,
      "fr",
    ).providerResolveResult?.selectedStreamId,
  ).toBe("b-fr");

  expect(
    applyPreferredStreamSelection(
      multiAudio,
      { sourceId: "src-c", streamId: null },
      "best",
      undefined,
      undefined,
      "fr",
    ).providerResolveResult?.selectedStreamId,
  ).toBe("c-en");
});
