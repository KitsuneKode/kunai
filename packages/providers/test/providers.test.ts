import { afterEach, beforeEach, expect, test } from "bun:test";

import { createProviderEngine } from "@kunai/core";

import {
  allmangaProviderModule,
  buildAllmangaSourceInventorySeeds,
  buildMiruroCycleCandidates,
  createProviderLanguageEvidence,
  createProviderSourceEvidence,
  createSourceCandidateFromStream,
  createStreamId,
  createVariantCandidateFromStream,
  createMiruroResultFromPayload,
  createMiruroPipeRequestUrls,
  getMiruroEpisodesResponse,
  miruroProviderModule,
  MIRURO_SERVER_TRY_ORDER,
  normalizeIsoLanguageCode,
  normalizeProviderDisplayLabel,
  normalizeQualityLabel,
  parseSourceHost,
  qualityRankFromLabel,
  rivestreamProviderModule,
  stableProviderInventoryId,
  vidlinkProviderModule,
} from "../src/index";
import {
  clearRivestreamCachesForTest,
  RIVESTREAM_STATIC_PROVIDER_SERVICES,
} from "../src/rivestream/direct";

// Resolving through rivestream caches service discovery in module state, which
// outlives this file and leaks across sibling suites. Clear around every test
// so discovery-call assertions see the requests their own resolve issued.
beforeEach(() => {
  clearRivestreamCachesForTest();
});
afterEach(() => {
  clearRivestreamCachesForTest();
});

const FIXTURE_BASE = new URL("./fixtures/", import.meta.url);

test("provider engine exposes registered modules", () => {
  const engine = createProviderEngine({
    modules: [
      vidlinkProviderModule,
      rivestreamProviderModule,
      allmangaProviderModule,
      miruroProviderModule,
    ],
  });

  expect(engine.getProviderIds()).toEqual(["vidlink", "rivestream", "allanime", "miruro"]);
  expect(engine.get("vidlink")).toBe(vidlinkProviderModule);
  expect(engine.get("rivestream")).toBe(rivestreamProviderModule);
  expect(engine.get("allanime")).toBe(allmangaProviderModule);
  expect(engine.get("miruro")).toBe(miruroProviderModule);
});

test("rivestream falls back to static provider services when service discovery is unavailable", async () => {
  const sourceFixture = await readFixture<unknown>("rivestream/source-response.json");
  const requests: string[] = [];
  const result = await rivestreamProviderModule.resolve(
    {
      title: {
        id: "900000",
        tmdbId: "900000",
        kind: "movie",
        title: "Fallback Probe",
      },
      mediaKind: "movie",
      startupPriority: "balanced",
      intent: "play",
      allowedRuntimes: ["direct-http"],
    },
    {
      now: () => "2026-05-26T00:00:00.000Z",
      fetch: {
        runtime: "direct-http",
        fetch: async (input) => {
          const url = String(input);
          requests.push(url);
          if (url.includes("/api/providers")) return new Response("", { status: 503 });
          return rivestreamFixtureCdnResponse(url) ?? jsonResponse(sourceFixture);
        },
      },
    },
  );

  expect(result.status).toBe("resolved");
  expect(requests.some((url) => url.includes("/api/providers"))).toBe(true);
  // The first static backend answers when discovery is down.
  expect(
    requests.some((url) => url.includes(`provider=${RIVESTREAM_STATIC_PROVIDER_SERVICES[0]}`)),
  ).toBe(true);
});

test("rivestream evidence fixture preserves provider server label and normalized language", async () => {
  const services = await readFixture<unknown>("rivestream/services-response.json");
  const sourceFixture = await readFixture<unknown>("rivestream/source-response.json");
  const expected = await readFixture<{
    readonly serverLabel: string;
    readonly nativeLanguageLabel: string;
    readonly normalizedLanguage: string;
    readonly subtitleLanguage: string;
    readonly sourceHost: string;
    readonly quality: string;
  }>("rivestream/expected-normalized.json");
  const requests: string[] = [];
  const result = await rivestreamProviderModule.resolve(
    {
      title: {
        id: "438631",
        tmdbId: "438631",
        kind: "movie",
        title: "Dune",
        year: 2021,
      },
      mediaKind: "movie",
      intent: "play",
      allowedRuntimes: ["direct-http"],
    },
    {
      now: () => "2026-05-19T00:00:00.000Z",
      fetch: {
        runtime: "direct-http",
        fetch: async (input) => {
          const url = String(input);
          requests.push(url);
          return (
            rivestreamFixtureCdnResponse(url) ??
            jsonResponse(url.includes("/api/providers") ? services : sourceFixture)
          );
        },
      },
    },
  );

  expect(requests.some((url) => url.includes("/api/providers"))).toBe(true);
  expect(result.status).toBe("resolved");
  expect(result.trace.events?.map((event) => event.type)).toEqual(
    expect.arrayContaining(["source:start", "source:success", "provider:success"]),
  );
  expect(result.sources?.[0]).toMatchObject({
    label: `${expected.serverLabel} · ${expected.normalizedLanguage.toUpperCase()}`,
    sourceEvidence: [
      expect.objectContaining({
        nativeLabel: expected.serverLabel,
        host: expected.sourceHost,
      }),
    ],
  });
  expect(result.sources?.map((candidate) => candidate.id)).toEqual([
    "source:rivestream:hindicast",
    "source:rivestream:flowcast",
  ]);
  expect(result.sources?.map((candidate) => candidate.status)).toEqual(["selected", "skipped"]);
  expect(result.streams[0]).toMatchObject({
    qualityLabel: normalizeQualityLabel(expected.quality),
    audioLanguages: [expected.normalizedLanguage],
    languageEvidence: [
      expect.objectContaining({
        nativeLabel: expected.nativeLanguageLabel,
        normalizedLanguage: expected.normalizedLanguage,
      }),
    ],
  });
  expect(result.subtitles[0]?.language).toBe(expected.subtitleLanguage);
  expect(result.selectionDecision).toMatchObject({
    startupPriority: "balanced",
    reason: "balanced-1080",
    selectedQualityRank: 1080,
  });
});

test("rivestream fixture fast startup keeps the first ready stream", async () => {
  const services = await readFixture<unknown>("rivestream/services-response.json");
  const source = await readFixture<unknown>("rivestream/source-response.json");
  const result = await rivestreamProviderModule.resolve(
    {
      title: {
        id: "438631",
        tmdbId: "438631",
        kind: "movie",
        title: "Dune",
        year: 2021,
      },
      mediaKind: "movie",
      startupPriority: "fast",
      intent: "play",
      allowedRuntimes: ["direct-http"],
    },
    {
      now: () => "2026-05-20T00:00:00.000Z",
      fetch: {
        runtime: "direct-http",
        fetch: async (input) =>
          rivestreamFixtureCdnResponse(String(input)) ??
          jsonResponse(String(input).includes("/api/providers") ? services : source),
      },
    },
  );

  expect(result.status).toBe("resolved");
  expect(result.selectedStreamId).toBe(result.streams[0]?.id);
  expect(result.selectionDecision).toMatchObject({
    startupPriority: "fast",
    reason: "fast-start",
    selectedQualityRank: result.streams[0]?.qualityRank,
  });
});

test("rivestream fast startup selects provider ready-order before returned quality sort", async () => {
  const services = { data: ["FlowCast"] };
  const source = {
    data: {
      sources: [
        {
          url: "https://cdn.rivestream.example/flowcast/720/index.m3u8",
          quality: "720p",
          format: "hls",
        },
        {
          url: "https://cdn.rivestream.example/flowcast/1080/index.m3u8",
          quality: "1080p",
          format: "hls",
        },
      ],
    },
  };

  const resolveWithPriority = (startupPriority: "balanced" | "fast") =>
    rivestreamProviderModule.resolve(
      {
        title: {
          id: "438631",
          tmdbId: "438631",
          kind: "movie",
          title: "Dune",
          year: 2021,
        },
        mediaKind: "movie",
        startupPriority,
        intent: "play",
        allowedRuntimes: ["direct-http"],
      },
      {
        now: () => "2026-05-22T00:00:00.000Z",
        fetch: {
          runtime: "direct-http",
          fetch: async (input) =>
            rivestreamFixtureCdnResponse(String(input)) ??
            jsonResponse(String(input).includes("/api/providers") ? services : source),
        },
      },
    );

  const fast = await resolveWithPriority("fast");
  expect(fast.status).toBe("resolved");
  expect(fast.streams.map((stream) => stream.qualityRank)).toEqual([1080, 720]);
  expect(fast.streams.find((stream) => stream.id === fast.selectedStreamId)).toMatchObject({
    qualityRank: 720,
    url: "https://cdn.rivestream.example/flowcast/720/index.m3u8",
  });
  expect(fast.selectionDecision).toMatchObject({
    startupPriority: "fast",
    reason: "fast-start",
    selectedQualityRank: 720,
  });

  const balanced = await resolveWithPriority("balanced");
  expect(balanced.status).toBe("resolved");
  expect(balanced.streams.find((stream) => stream.id === balanced.selectedStreamId)).toMatchObject({
    qualityRank: 1080,
    url: "https://cdn.rivestream.example/flowcast/1080/index.m3u8",
  });
  expect(balanced.selectionDecision).toMatchObject({
    startupPriority: "balanced",
    reason: "balanced-1080",
    selectedQualityRank: 1080,
  });
});

test("rivestream caches provider services across cold resolves", async () => {
  const services = await readFixture<unknown>("rivestream/services-response.json");
  const source = await readFixture<unknown>("rivestream/source-response.json");
  const requests: string[] = [];

  for (const tmdbId of ["900001", "900002"]) {
    const result = await rivestreamProviderModule.resolve(
      {
        title: {
          id: tmdbId,
          tmdbId,
          kind: "movie",
          title: `Cache Probe ${tmdbId}`,
        },
        mediaKind: "movie",
        intent: "play",
        allowedRuntimes: ["direct-http"],
      },
      {
        now: () => "2026-05-26T00:00:00.000Z",
        fetch: {
          runtime: "direct-http",
          fetch: async (input) => {
            const url = String(input);
            requests.push(url);
            return (
              rivestreamFixtureCdnResponse(url) ??
              jsonResponse(url.includes("/api/providers") ? services : source)
            );
          },
        },
      },
    );

    expect(result.status).toBe("resolved");
  }

  // Services discovery is cached across cold resolves (1 call). Each resolve
  // warms only the next service; the first fixture name returns a stream, so
  // the second name is never fetched (1 source call per resolve).
  expect(requests.filter((url) => url.includes("/api/providers"))).toHaveLength(1);
  expect(requests.filter((url) => url.includes("/api/provider?"))).toHaveLength(2);
});

test("miruro evidence fixture preserves server evidence subtitles and seek thumbnails", async () => {
  const sourceData = await readFixture<
    Parameters<typeof createMiruroResultFromPayload>[0]["sourceData"]
  >("miruro/source-response.json");
  const expected = await readFixture<{
    readonly serverLabel: string;
    readonly serverId: "kiwi" | "bee";
    readonly audioLanguage: string;
    readonly hardSubLanguage: string;
    readonly presentation: "sub" | "dub";
    readonly subtitleLanguage: string;
    readonly seekBarVttUrl: string;
  }>("miruro/expected-normalized.json");

  const result = await createMiruroResultFromPayload({
    input: {
      title: {
        id: "anilist:999",
        anilistId: "999",
        kind: "anime",
        title: "Evidence Fox",
      },
      episode: { episode: 1 },
      mediaKind: "anime",
      startupPriority: "balanced",
      intent: "play",
      allowedRuntimes: ["direct-http"],
    },
    sourceData,
    audioCategory: expected.presentation,
    serverProfile: {
      id: expected.serverId,
      label: expected.serverLabel,
      subtitleDelivery: "hardcoded",
      hardSubLanguage: expected.hardSubLanguage,
    },
    context: { now: () => "2026-05-19T00:00:00.000Z" },
  });

  expect(result?.status).toBe("resolved");
  expect(result?.artwork?.seekBarVttUrl).toBe(expected.seekBarVttUrl);
  expect(result?.sources?.[0]).toMatchObject({
    label: "Gintoki",
    artwork: { seekBarVttUrl: expected.seekBarVttUrl },
    sourceEvidence: [
      expect.objectContaining({
        serverId: expected.serverId,
        nativeLabel: expected.serverLabel,
      }),
    ],
  });
  expect(result?.sources?.[0]?.metadata).toMatchObject({
    nativeLabel: expected.serverLabel,
    sourceDetail: expect.stringContaining("Sub ·"),
  });
  expect(result?.streams[0]).toMatchObject({
    audioLanguages: [expected.audioLanguage],
    presentation: expected.presentation,
    subtitleDelivery: "embedded",
    subtitleLanguages: [expected.subtitleLanguage],
    artwork: { seekBarVttUrl: expected.seekBarVttUrl },
    metadata: {
      intro: { start: 90, end: 180 },
      outro: { start: 1320, end: 1410 },
    },
  });
  expect(result?.subtitles[0]?.language).toBe(expected.subtitleLanguage);
  expect(result?.selectionDecision).toMatchObject({
    startupPriority: "balanced",
    reason: "balanced-1080",
    selectedQualityRank: 1080,
  });
});

test("miruro infers hardsub when sub stream has no pipe subtitles", async () => {
  const result = await createMiruroResultFromPayload({
    input: {
      title: {
        id: "anilist:999",
        anilistId: "999",
        kind: "anime",
        title: "Evidence Fox",
      },
      episode: { episode: 1 },
      mediaKind: "anime",
      startupPriority: "balanced",
      intent: "play",
      allowedRuntimes: ["direct-http"],
      preferredSubtitleLanguage: "en",
    },
    sourceData: {
      streams: [
        {
          url: "https://cdn.miruro.example/kiwi/1080/index.m3u8",
          type: "hls",
          quality: "1080p",
        },
      ],
      subtitles: [],
    },
    audioCategory: "sub",
    serverProfile: {
      id: "kiwi",
      label: "Kiwi hardsub",
      subtitleDelivery: "unknown",
    },
    context: { now: () => "2026-05-19T00:00:00.000Z" },
  });

  expect(result?.streams[0]).toMatchObject({
    presentation: "sub",
    subtitleDelivery: "hardcoded",
    hardSubLanguage: "en",
  });
  expect(result?.subtitles).toHaveLength(0);
});

test("miruro fixture fast startup keeps the first ready stream", async () => {
  const sourceData = await readFixture<
    Parameters<typeof createMiruroResultFromPayload>[0]["sourceData"]
  >("miruro/source-response.json");
  const result = await createMiruroResultFromPayload({
    input: {
      title: {
        id: "anilist:999",
        anilistId: "999",
        kind: "anime",
        title: "Evidence Fox",
      },
      episode: { episode: 1 },
      mediaKind: "anime",
      startupPriority: "fast",
      intent: "play",
      allowedRuntimes: ["direct-http"],
    },
    sourceData,
    audioCategory: "sub",
    serverProfile: {
      id: "kiwi",
      label: "Kiwi",
      subtitleDelivery: "hardcoded",
      hardSubLanguage: "en",
    },
    context: { now: () => "2026-05-20T00:00:00.000Z" },
  });

  expect(result?.selectedStreamId).toBe(result?.streams[0]?.id);
  expect(result?.selectionDecision).toMatchObject({
    startupPriority: "fast",
    reason: "fast-start",
    selectedQualityRank: result?.streams[0]?.qualityRank,
  });
});

test("miruro source cycling orders preferred subtitle delivery before fallback audio", () => {
  const candidates = buildMiruroCycleCandidates({
    episodes: {
      sub: [{ id: "sub-1", number: 1 }],
      dub: [{ id: "dub-1", number: 1 }],
    },
    episodeNum: 1,
    targetAudio: "dub",
    fallbackAudio: "sub",
  });

  const dub = candidates.filter((candidate) => candidate.presentation === "dub");
  const sub = candidates.filter((candidate) => candidate.presentation === "sub");

  // Every preferred-audio candidate comes before any fallback-audio candidate.
  expect(candidates.slice(0, dub.length)).toEqual(dub);
  expect(candidates.slice(dub.length)).toEqual(sub);
  expect(candidates.map((candidate) => candidate.normalizedAudioLanguage)).toEqual([
    ...dub.map(() => "en"),
    ...sub.map(() => "ja"),
  ]);

  // Within each audio lane the servers follow the one canonical try order.
  const canonical = [...MIRURO_SERVER_TRY_ORDER];
  expect(dub.map((candidate) => candidate.serverId)).toEqual(canonical);
  expect(sub.map((candidate) => candidate.serverId)).toEqual(canonical);
  expect(dub.map((candidate) => candidate.label).slice(0, 3)).toEqual(["Soyo", "Kyubei", "Okita"]);
  expect(sub.map((candidate) => candidate.label).slice(0, 3)).toEqual([
    "Soyo",
    "Kyubei",
    "Shinpachi",
  ]);
});

test("miruro source cycling builds candidates from every matching provider key", async () => {
  const fixture = await readFixture<{
    readonly providers: Parameters<typeof buildMiruroCycleCandidates>[0]["providers"];
  }>("miruro/multi-provider-episodes.json");
  const candidates = buildMiruroCycleCandidates({
    providers: fixture.providers,
    episodeNum: 1,
    targetAudio: "sub",
    fallbackAudio: "dub",
  });

  expect(candidates.map((candidate) => candidate.serverId)).toEqual(
    expect.arrayContaining(["ANIMEKAI", "ANIMEZ", "kiwi", "hop"]),
  );
  expect(candidates.map((candidate) => candidate.serverId)).not.toContain("ZORO");
  expect(candidates.every((candidate) => candidate.metadata?.episodeId)).toBe(true);
  expect(candidates).toContainEqual(
    expect.objectContaining({
      serverId: "ANIMEKAI",
      label: "Takasugi",
      nativeLabel: "AnimeKai",
      metadata: expect.objectContaining({
        audioCategory: "sub",
        serverId: "ANIMEKAI",
        subtitleDelivery: "hardcoded",
        sourceDetail: "Sub · hard sub",
      }),
    }),
  );
});

test("miruro stream selection prefers active CDN HLS over direct kwik candidates", async () => {
  const result = await createMiruroResultFromPayload({
    input: {
      title: {
        id: "anilist:999",
        anilistId: "999",
        kind: "anime",
        title: "Evidence Fox",
      },
      episode: { episode: 1 },
      mediaKind: "anime",
      intent: "play",
      allowedRuntimes: ["direct-http"],
    },
    sourceData: {
      streams: [
        {
          url: "https://kwik.cx/f/direct-1080.m3u8",
          type: "hls",
          quality: "1080p",
          isActive: true,
          referer: "https://kwik.cx/",
        },
        {
          url: "https://vault-15.owocdn.top/inactive-1080/index.m3u8",
          type: "hls",
          quality: "1080p",
          isActive: false,
          referer: "https://kwik.cx/",
        },
        {
          url: "https://vault-06.uwucdn.top/active-720/index.m3u8",
          type: "hls",
          quality: "720p",
          isActive: true,
          referer: "https://kwik.cx/",
        },
      ],
    },
    audioCategory: "sub",
    serverProfile: {
      id: "kiwi",
      label: "Kiwi",
      subtitleDelivery: "unknown",
    },
    context: { now: () => "2026-05-26T00:00:00.000Z" },
  });

  const selected = result?.streams.find((stream) => stream.id === result.selectedStreamId);
  expect(new URL(selected?.url ?? "").hostname).toContain("uwucdn");
  expect(result?.streams).toHaveLength(3);
});

test("miruro pipe requests cover every official mirror", () => {
  // `www.` only: that is what the browser hits for /api/secure/pipe, and the
  // bare hosts just redirect. All four served the pipe on 2026-09-11; the
  // earlier "miruro.tv/.to are TLS-dead" reading came from a network whose
  // reachability to them flaps.
  expect(createMiruroPipeRequestUrls("payload")).toEqual([
    "https://www.miruro.bz/api/secure/pipe?e=payload",
    "https://www.miruro.ru/api/secure/pipe?e=payload",
    "https://www.miruro.to/api/secure/pipe?e=payload",
    "https://www.miruro.tv/api/secure/pipe?e=payload",
    "https://www.miruro.cx/api/secure/pipe?e=payload",
  ]);
});

test("miruro pipe requests follow a supplied mirror order", () => {
  expect(createMiruroPipeRequestUrls("payload", ["https://www.miruro.to"])).toEqual([
    "https://www.miruro.to/api/secure/pipe?e=payload",
  ]);
});

test("miruro episode lookup preserves network failures as provider evidence", async () => {
  await expect(
    getMiruroEpisodesResponse(
      {
        providerId: "miruro",
        now: () => new Date().toISOString(),
        fetch: {
          runtime: "direct-http",
          fetch: async () => {
            throw new TypeError("ConnectionRefused");
          },
        },
      },
      "999001",
    ),
  ).rejects.toThrow("Miruro pipe network request failed: ConnectionRefused");
});

test("miruro resolve times the episodes stage even when it fails", async () => {
  // The ~10s success-path latency was undiagnosable because no stage was timed.
  // The episodes fetch is where the time was proven to go, and a Cloudflare
  // block throws there — so that failure path must still emit a timed stage.
  const events: { readonly sourceId?: string; readonly durationMs?: number }[] = [];
  const { resolve: resolveMiruro } = miruroProviderModule;
  if (!resolveMiruro) throw new Error("miruro module must expose resolve");
  const result = await resolveMiruro(
    {
      title: { id: "anilist:999", anilistId: "999", kind: "anime", title: "Evidence Fox" },
      episode: { episode: 1 },
      mediaKind: "anime",
      startupPriority: "balanced",
      intent: "play",
      allowedRuntimes: ["direct-http"],
      preferredAudioLanguage: "original",
    } as never,
    {
      providerId: "miruro",
      now: () => new Date().toISOString(),
      emit: (event: { readonly sourceId?: string; readonly durationMs?: number }) =>
        events.push(event),
      fetch: {
        runtime: "direct-http",
        fetch: async () => {
          throw new TypeError("ConnectionRefused");
        },
      },
    } as never,
  );

  expect(result.status).toBe("exhausted");
  const episodeStage = events.find((event) => event.sourceId === "source:miruro:episodes");
  expect(episodeStage).toBeDefined();
  expect(typeof episodeStage?.durationMs).toBe("number");
});

test("negative fixture keeps rivestream parse failures inspectable", async () => {
  const services = await readFixture<unknown>("negative/rivestream-services-response.json");
  const malformed = await readTextFixture("negative/rivestream-parse-missing.txt");
  const result = await rivestreamProviderModule.resolve(
    {
      title: {
        id: "438631",
        tmdbId: "438631",
        kind: "movie",
        title: "Dune",
      },
      mediaKind: "movie",
      intent: "play",
      allowedRuntimes: ["direct-http"],
    },
    {
      now: () => "2026-05-19T00:00:00.000Z",
      fetch: {
        runtime: "direct-http",
        fetch: async (input) => {
          const url = String(input);
          if (url.includes("/api/providers")) return jsonResponse(services);
          return new Response(malformed, {
            status: 200,
            headers: { "Content-Type": "application/json" },
          });
        },
      },
    },
  );

  expect(result.status).toBe("exhausted");
  expect(result.failures[0]).toMatchObject({
    code: "parse-failed",
    retryable: false,
  });
  expect(result.trace.failures[0]?.code).toBe("parse-failed");
});

test("source inventory helpers create stable ids and provider evidence", () => {
  const first = stableProviderInventoryId({
    prefix: "source",
    parts: ["vidking", "Kiwi", "https://cdn.example/1080/index.m3u8"],
  });
  const second = stableProviderInventoryId({
    prefix: "source",
    parts: ["vidking", "Kiwi", "https://cdn.example/1080/index.m3u8"],
  });

  expect(first).toBe(second);
  expect(first.startsWith("source_")).toBe(true);
  expect(
    createStreamId("vidking", ["https://cdn.example/1080/index.m3u8"]).startsWith("stream_"),
  ).toBe(true);
  expect(parseSourceHost("https://cdn.example/1080/index.m3u8")).toBe("cdn.example");
  expect(parseSourceHost("not a url")).toBeUndefined();
  expect(normalizeQualityLabel("Full HD")).toBe("1080p");
  expect(normalizeQualityLabel("4K")).toBe("2160p");
  expect(qualityRankFromLabel("720p")).toBe(720);
  // Adaptive "auto" ladders are ranked as 1080 so they are not sorted below 360p rows.
  expect(qualityRankFromLabel("auto")).toBe(1080);
  expect(normalizeProviderDisplayLabel("mb-flix")).toBe("MB Flix");
  expect(normalizeProviderDisplayLabel("primevids")).toBe("PrimeVids");
  expect(normalizeProviderDisplayLabel("flow_cast")).toBe("Flow Cast");
  expect(normalizeProviderDisplayLabel("fm-hls")).toBe("FM HLS");
  expect(normalizeProviderDisplayLabel("yt-mp4")).toBe("YT MP4");
  expect(normalizeProviderDisplayLabel("kiwi")).toBe("Kiwi");

  expect(
    createProviderSourceEvidence({
      sourceId: "source:vidking:kiwi",
      serverId: "kiwi",
      nativeLabel: "kiwi",
      url: "https://kiwi.example/master.m3u8",
    }),
  ).toMatchObject({
    sourceId: "source:vidking:kiwi",
    serverId: "kiwi",
    nativeLabel: "kiwi",
    host: "kiwi.example",
  });

  const providerAliasEvidence = createProviderLanguageEvidence({
    role: "audio",
    nativeLabel: "HindiCast",
    sourceId: "source:vidking:hindi",
  });
  expect(providerAliasEvidence).toMatchObject({
    role: "audio",
    nativeLabel: "HindiCast",
    sourceId: "source:vidking:hindi",
  });
  expect(providerAliasEvidence.normalizedLanguage).toBeUndefined();
});

test("strict language normalizer keeps provider aliases out of public language fields", () => {
  expect(normalizeIsoLanguageCode("English CC")).toBe("en");
  expect(normalizeIsoLanguageCode("Portuguese (BR)")).toBe("pt");
  expect(normalizeIsoLanguageCode("pt-br")).toBe("pt");
  expect(normalizeIsoLanguageCode("Vietnamese")).toBe("vi");
  expect(normalizeIsoLanguageCode("may")).toBe("ms");
  expect(normalizeIsoLanguageCode("Vietsub")).toBeUndefined();
  expect(normalizeIsoLanguageCode("HindiCast")).toBeUndefined();
  expect(normalizeIsoLanguageCode("killjoy")).toBeUndefined();
  expect(normalizeIsoLanguageCode("FlowCast")).toBeUndefined();
});

test("source inventory helpers project streams into source and variant candidates", () => {
  const stream = {
    id: "stream:vidking:1080",
    providerId: "videasy",
    sourceId: "source:vidking:kiwi",
    url: "https://kiwi.example/master.m3u8",
    protocol: "hls",
    container: "m3u8",
    presentation: "dub",
    audioLanguages: ["en"],
    qualityLabel: "1080p",
    qualityRank: 1080,
    serverName: "Kiwi",
    confidence: 0.9,
    cachePolicy: {
      ttlClass: "stream-manifest",
      scope: "local",
      keyParts: ["vidking", "kiwi"],
    },
    sourceEvidence: [
      createProviderSourceEvidence({
        sourceId: "source:vidking:kiwi",
        nativeLabel: "kiwi",
        url: "https://kiwi.example/master.m3u8",
      }),
    ],
    languageEvidence: [
      createProviderLanguageEvidence({
        role: "audio",
        value: "English",
        nativeLabel: "English",
      }),
    ],
  } as const;

  const source = createSourceCandidateFromStream({
    providerId: "videasy",
    stream,
    selected: true,
  });
  const variant = createVariantCandidateFromStream({
    providerId: "videasy",
    stream,
    selected: true,
  });

  expect(source).toMatchObject({
    id: "source:vidking:kiwi",
    label: "Kiwi",
    host: "kiwi.example",
    status: "selected",
  });
  expect(variant).toMatchObject({
    sourceId: "source:vidking:kiwi",
    label: "Dub 1080p",
    qualityRank: 1080,
    selected: true,
    streamIds: ["stream:vidking:1080"],
  });
});

test("allmanga source candidates preserve separate source families", () => {
  const sources = buildAllmangaSourceInventorySeeds(
    [
      {
        id: "stream:hls:1080",
        providerId: "allanime",
        sourceId: "source:allanime:fm-hls",
        url: "https://cdn.example/hls.m3u8",
        protocol: "hls",
        confidence: 0.95,
        cachePolicy: {
          ttlClass: "stream-manifest",
          scope: "local",
          keyParts: [],
        },
      },
      {
        id: "stream:mp4:720",
        providerId: "allanime",
        sourceId: "source:allanime:vid-mp4",
        url: "https://cdn.example/720.mp4",
        protocol: "mp4",
        confidence: 0.85,
        cachePolicy: {
          ttlClass: "stream-manifest",
          scope: "local",
          keyParts: [],
        },
      },
    ],
    {
      ttlClass: "stream-manifest",
      scope: "local",
      keyParts: [],
    },
  );

  expect(sources.map((source) => source.id)).toEqual([
    "source:allanime:fm-hls",
    "source:allanime:vid-mp4",
  ]);
  expect(sources[0]?.metadata?.streamIds).toBe("stream:hls:1080");
});

async function readFixture<T>(path: string): Promise<T> {
  return JSON.parse(await Bun.file(new URL(path, FIXTURE_BASE)).text()) as T;
}

async function readTextFixture(path: string): Promise<string> {
  return Bun.file(new URL(path, FIXTURE_BASE)).text();
}

/**
 * Rivestream segment-probes a stream before accepting the candidate, so a
 * fixture CDN has to answer like one: a media playlist that names a segment,
 * and a segment with enough bytes to satisfy the range probe. Returning the
 * source JSON for these too reads as a playlist with no segments — which is
 * exactly what a dead mirror looks like, and the gate would reject it.
 */
function rivestreamFixtureCdnResponse(url: string): Response | null {
  if (url.endsWith(".m3u8")) {
    return new Response("#EXTM3U\n#EXTINF:4.0,\nsegment-0.ts\n", {
      status: 200,
      headers: { "Content-Type": "application/vnd.apple.mpegurl" },
    });
  }
  if (url.includes("segment-0.ts")) {
    return new Response("0".repeat(2048), {
      status: 206,
      headers: { "Content-Range": "bytes 0-2047/2048" },
    });
  }
  return null;
}

function jsonResponse(value: unknown, status = 200): Response {
  return new Response(JSON.stringify(value), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}
