import { describe, expect, test } from "bun:test";

import {
  buildAboutPanelLines,
  buildDiagnosticsPanelLines,
  buildProviderPickerOptions,
} from "@/app-shell/panel-data";
import { createInitialState } from "@/domain/session/SessionState";
import { DEFAULT_CONFIG } from "@/services/persistence/ConfigStore";
import type { ProviderResolveResult } from "@kunai/types";

describe("panel-data", () => {
  test("buildAboutPanelLines includes default mode summary", () => {
    const lines = buildAboutPanelLines({
      config: {
        ...DEFAULT_CONFIG,
        defaultMode: "anime",
        provider: "braflix",
        animeProvider: "allanime",
        skipRecap: true,
        skipPreview: true,
      },
      state: createInitialState("vidking", "allanime", {
        anime: { audio: "original", subtitle: "en" },
        series: { audio: "original", subtitle: "none" },
        movie: { audio: "original", subtitle: "en" },
      }),
    });

    expect(lines.find((line) => line.label === "Starts on")?.detail).toStartWith("Anime");
    expect(lines.find((line) => line.label === "Downloads")?.detail).toBe("Off");
  });

  test("buildAboutPanelLines reports the real package version", async () => {
    const packageJson = (await import("../../../package.json", { with: { type: "json" } }))
      .default as { version: string };
    const lines = buildAboutPanelLines({
      config: { ...DEFAULT_CONFIG },
      state: createInitialState("vidking", "allanime", {
        anime: { audio: "original", subtitle: "en" },
        series: { audio: "original", subtitle: "none" },
        movie: { audio: "original", subtitle: "en" },
      }),
    });

    // Was a hardcoded "v0.1.0" long after the package reached 0.3.0.
    expect(lines.find((line) => line.label === "Version")?.detail).toBe(`v${packageJson.version}`);
  });

  test("buildDiagnosticsPanelLines surfaces missing subtitles clearly", () => {
    const state = createInitialState("vidking", "allanime", {
      anime: { audio: "original", subtitle: "en" },
      series: { audio: "original", subtitle: "en" },
      movie: { audio: "original", subtitle: "en" },
    });
    const lines = buildDiagnosticsPanelLines({
      state,
      recentEvents: [],
      presenceSnapshot: {
        provider: "discord",
        status: "unavailable",
        privacy: "full",
        clientIdSource: "missing",
        canConnect: false,
        detail: "missing Discord application client id",
      },
    });

    expect(lines.find((line) => line.label === "Subtitles")?.detail).toBe("Nothing is playing");
    expect(lines.find((line) => line.label === "Discord")?.detail).toContain("Unavailable");
    expect(lines.find((line) => line.label === "Discord")?.tone).toBe("warning");
  });

  test("buildDiagnosticsPanelLines surfaces YouTube probe rows", () => {
    const state = createInitialState("youtube", "youtube", {
      anime: { audio: "original", subtitle: "en" },
      series: { audio: "original", subtitle: "en" },
      movie: { audio: "original", subtitle: "en" },
    });
    const lines = buildDiagnosticsPanelLines({
      state,
      recentEvents: [],
      youtubeProbe: {
        ytDlp: {
          available: true,
          version: new Date().toISOString().slice(0, 10).replaceAll("-", "."),
        },
        invidious: {
          ok: true,
          instance: "https://yewtu.be",
          latencyMs: 120,
          instanceCount: 3,
        },
        poToken: { provider: true, plugins: ["BgUtilHTTP"] },
      },
    });

    expect(lines.find((line) => line.label === "YouTube playback")?.detail).toContain("yt-dlp");
    expect(lines.find((line) => line.label === "YouTube search")?.detail).toContain("yewtu.be");
    expect(lines.find((line) => line.label === "YouTube playback")?.tone).toBe("success");
  });

  test("buildDiagnosticsPanelLines surfaces the latest playback problem", () => {
    const state = {
      ...createInitialState("vidking", "allanime", {
        anime: { audio: "original", subtitle: "en" },
        series: { audio: "original", subtitle: "none" },
        movie: { audio: "original", subtitle: "en" },
      }),
      playbackStatus: "error",
      playbackProblem: {
        stage: "mpv",
        severity: "recoverable",
        cause: "expired-stream",
        userMessage: "The stream expired.",
        recommendedAction: "refresh",
        secondaryActions: ["diagnostics"],
      },
    } as const;
    const lines = buildDiagnosticsPanelLines({
      state,
      recentEvents: [],
    });

    // The problem is reported on its own subsystem row. It used to be repeated
    // verbatim as a Verdict row above it; that duplicate is now suppressed when
    // a single health row already says the same thing.
    const lead = lines.find((line) => line.label === "Why it didn't start");
    expect(lead?.detail).toBe("The stream expired.");
    expect(lead?.tone).toBe("warning");

    const playback = lines.find((line) => line.label === "Playback");
    expect(playback?.detail).toContain("stream expired");
    expect(playback?.detail).toMatch(/reload the stream/i);
    expect(playback?.tone).toBe("warning");

    const verdict = lines.find((line) => line.label === "In short");
    expect(verdict).toBeUndefined();
  });

  test("buildDiagnosticsPanelLines surfaces direct provider trace summary", () => {
    const state = {
      ...createInitialState("vidking", "allanime", {
        anime: { audio: "original", subtitle: "en" },
        series: { audio: "original", subtitle: "none" },
        movie: { audio: "original", subtitle: "en" },
      }),
      provider: "rivestream",
    } as const;
    const lines = buildDiagnosticsPanelLines({
      state,
      recentEvents: [
        {
          timestamp: 3000,
          level: "info",
          category: "provider",
          operation: "provider",
          message: "Provider resolve trace completed",
          context: {
            trace: {
              id: "trace-1",
              startedAt: "2026-05-06T00:00:00.000Z",
              endedAt: "2026-05-06T00:00:01.100Z",
              title: { id: "1396", name: "Breaking Bad", type: "series" },
              selectedProviderId: "rivestream",
              selectedStreamId: "stream-1",
              cacheHit: false,
              runtime: "direct-http",
              steps: [
                {
                  at: "2026-05-06T00:00:01.100Z",
                  stage: "provider",
                  message: "Resolved Rivestream through local MurmurHash",
                  providerId: "rivestream",
                  attributes: { streams: 2 },
                },
              ],
              failures: [],
            },
            streamCandidates: 2,
            subtitleCandidates: 3,
          },
        },
      ],
    });

    const provider = lines.find((line) => line.label === "Source");
    expect(provider?.detail).toContain("Rivestream");
    expect(provider?.detail).toContain("2 streams");
    expect(provider?.tone).toBe("success");
  });

  test("buildDiagnosticsPanelLines points to export commands instead of a smoke-test dump", () => {
    const lines = buildDiagnosticsPanelLines({
      state: createInitialState("vidking", "allanime", {
        anime: { audio: "original", subtitle: "en" },
        series: { audio: "original", subtitle: "none" },
        movie: { audio: "original", subtitle: "en" },
      }),
      recentEvents: [],
    });

    expect(lines.some((line) => line.label === "/export-diagnostics")).toBe(true);
    expect(lines.some((line) => line.label === "/report-issue")).toBe(true);
    expect(lines.some((line) => line.label === "─── Smoke tests")).toBe(false);
  });

  test("buildDiagnosticsPanelLines renders provider timeline summaries", () => {
    const lines = buildDiagnosticsPanelLines({
      state: createInitialState("vidking", "allanime", {
        anime: { audio: "original", subtitle: "en" },
        series: { audio: "original", subtitle: "none" },
        movie: { audio: "original", subtitle: "en" },
      }),
      recentEvents: [
        {
          timestamp: 1,
          level: "info",
          category: "provider",
          operation: "provider.resolve.timeline",
          message: "Recovered via Rivestream",
          traceId: "provider:abc",
          providerId: "rivestream",
          context: {
            status: "recovered",
            attempts: 2,
            attemptTimeline: [
              {
                providerId: "vidking",
                status: "failed",
                failureClass: "timeout",
              },
              {
                providerId: "rivestream",
                status: "succeeded",
              },
            ],
            primaryFailure: "VidKing timed out",
            failureClass: "timeout",
          },
        },
      ],
    });

    expect(lines.find((line) => line.label === "Source")?.detail).toContain("rivestream");
    expect(lines.find((line) => line.label === "Provider timeline")?.detail).toContain(
      "vidking failed (timeout) -> rivestream succeeded",
    );
  });

  test("buildDiagnosticsPanelLines renders provider source attempts from timeline diagnostics", () => {
    const lines = buildDiagnosticsPanelLines({
      state: createInitialState("videasy", "allanime", {
        anime: { audio: "original", subtitle: "en" },
        series: { audio: "original", subtitle: "none" },
        movie: { audio: "original", subtitle: "en" },
      }),
      recentEvents: [
        {
          timestamp: 1,
          level: "warn",
          category: "provider",
          operation: "provider.resolve.timeline",
          message: "Videasy did not produce a playable source",
          providerId: "videasy",
          context: {
            status: "failed",
            attempts: 1,
            sourceAttemptCount: 2,
            sourceAttempts: [
              {
                type: "source:start",
                message: "Trying Luffy",
                sourceId: "source:videasy:mb-flix",
                serverId: "mb-flix",
                stage: "source",
                at: "2026-06-21T00:00:01.000Z",
              },
              {
                type: "source:failed",
                message: "Luffy returned no playable candidates",
                sourceId: "source:videasy:mb-flix",
                failureClass: "candidate-empty",
                serverId: "mb-flix",
                stage: "decrypt",
                at: "2026-06-21T00:00:02.000Z",
              },
            ],
          },
        },
      ],
    });

    const sourceAttempts = lines.find((line) => line.label === "Source attempts");
    expect(sourceAttempts?.detail).toContain("mb-flix, decrypt failed");
    expect(sourceAttempts?.detail).toContain("candidate-empty");
    expect(sourceAttempts?.tone).toBe("warning");
  });

  test("buildDiagnosticsPanelLines renders playback startup timing summaries", () => {
    const lines = buildDiagnosticsPanelLines({
      state: createInitialState("vidking", "allanime", {
        anime: { audio: "original", subtitle: "en" },
        series: { audio: "original", subtitle: "none" },
        movie: { audio: "original", subtitle: "en" },
      }),
      recentEvents: [
        {
          timestamp: 1,
          level: "info",
          category: "playback",
          operation: "playback.startup.timeline",
          message: "Playback startup first-progress",
          context: {
            stage: "first-progress",
            summary:
              "resolve-complete 420ms (+420ms) -> player-ready 1.4s (+980ms) -> first-progress 2.1s (+700ms)",
          },
        },
      ],
    });

    expect(lines.find((line) => line.label === "Playback startup")?.detail).toContain(
      "first-progress 2.1s",
    );
    expect(lines.find((line) => line.label === "Slowest step")?.detail).toBeDefined();
  });

  test("buildDiagnosticsPanelLines surfaces correlated runtime evidence honestly", () => {
    const lines = buildDiagnosticsPanelLines({
      state: createInitialState("vidking", "allanime", {
        anime: { audio: "original", subtitle: "en" },
        series: { audio: "original", subtitle: "none" },
        movie: { audio: "original", subtitle: "en" },
      }),
      recentEvents: [
        {
          timestamp: 4,
          level: "info",
          category: "subtitle",
          operation: "subtitle.attach.outcome",
          message: "Attached late subtitles",
          playbackCycleId: "cycle-42",
          providerAttemptId: "provider-42",
          traceId: "trace-42",
          context: {
            outcome: "attached",
            delivery: "late",
            attachedCount: 2,
          },
        },
        {
          timestamp: 3,
          level: "warn",
          category: "provider",
          operation: "provider.resolve.fallback",
          message: "Provider fallback started",
          playbackCycleId: "cycle-42",
          providerAttemptId: "provider-42",
          traceId: "trace-42",
          providerId: "rivestream",
          context: {
            fromProviderId: "vidking",
            toProviderId: "rivestream",
          },
        },
        {
          timestamp: 2,
          level: "warn",
          category: "provider",
          operation: "provider.resolve.attempt",
          message: "Provider resolve attempt failed",
          playbackCycleId: "cycle-42",
          providerAttemptId: "provider-42",
          traceId: "trace-42",
          providerId: "vidking",
          context: {
            phase: "failed",
            elapsedMs: 742,
            failureCode: "timeout",
          },
        },
        {
          timestamp: 1,
          level: "info",
          category: "playback",
          operation: "playback.startup.timeline",
          message: "Playback startup player-ready",
          playbackCycleId: "cycle-42",
          providerAttemptId: "provider-42",
          traceId: "trace-42",
          context: {
            stage: "player-ready",
            timeline: {
              startedAtMs: 0,
              marks: [
                { stage: "resolve-started", atMs: 100, elapsedMs: 100, deltaMs: 100 },
                { stage: "resolve-complete", atMs: 950, elapsedMs: 950, deltaMs: 850 },
                { stage: "player-ready", atMs: 1200, elapsedMs: 1200, deltaMs: 250 },
              ],
            },
          },
        },
      ],
      downloadSummary: null,
    });

    expect(lines).toContainEqual(
      expect.objectContaining({
        label: "Correlation",
        detail: expect.stringContaining("cycle-42"),
      }),
    );
    expect(lines).toContainEqual(
      expect.objectContaining({
        label: "Slowest step",
        detail: expect.stringContaining("resolve-complete"),
      }),
    );
    expect(lines).toContainEqual(
      expect.objectContaining({
        label: "Provider attempts",
        detail: expect.stringContaining("vidking failed"),
      }),
    );
    expect(lines).toContainEqual(
      expect.objectContaining({
        label: "Subtitles",
        detail: expect.stringContaining("Attached"),
      }),
    );
    expect(lines).toContainEqual(
      expect.objectContaining({
        label: "Downloads",
        detail: "Not used yet",
        tone: "neutral",
      }),
    );
  });

  test("buildDiagnosticsPanelLines summarizes resolved source inventory for support triage", () => {
    const providerResolveResult = {
      status: "resolved",
      providerId: "rivestream",
      selectedStreamId: "stream-1",
      streams: [
        {
          id: "stream-1",
          providerId: "rivestream",
          sourceId: "source-1",
          protocol: "hls",
          container: "m3u8",
          url: "https://cdn.example/private-stream.m3u8",
          confidence: 0.9,
          qualityLabel: "720p",
          audioLanguages: ["en"],
          cachePolicy: {
            ttlClass: "stream-manifest",
            scope: "local",
            keyParts: [],
          },
        },
      ],
      subtitles: [
        {
          id: "sub-en",
          providerId: "rivestream",
          sourceId: "source-1",
          url: "https://subs.example/private-en.vtt",
          language: "en",
          label: "English",
          source: "provider",
          confidence: 0.9,
          cachePolicy: {
            ttlClass: "subtitle-list",
            scope: "local",
            keyParts: [],
          },
        },
      ],
      trace: {
        id: "trace-1",
        startedAt: "2026-05-19T00:00:00.000Z",
        cacheHit: false,
        title: { id: "demo", kind: "series", title: "Demo" },
        steps: [],
        failures: [],
      },
      failures: [],
    } satisfies ProviderResolveResult;
    const state = {
      ...createInitialState("vidking", "allanime", {
        anime: { audio: "original", subtitle: "en" },
        series: { audio: "original", subtitle: "none" },
        movie: { audio: "original", subtitle: "en" },
      }),
      stream: {
        url: "https://cdn.example/private-stream.m3u8",
        headers: {},
        subtitle: "https://subs.example/private-en.vtt",
        subtitleList: [
          {
            url: "https://subs.example/private-en.vtt",
            display: "English",
            language: "en",
          },
        ],
        subtitleSource: "provider" as const,
        timestamp: 0,
        providerResolveResult,
      },
    };
    const lines = buildDiagnosticsPanelLines({
      state,
      recentEvents: [],
    });

    const provider = lines.find((line) => line.label === "Source");
    expect(provider?.detail).toContain("Playing in 720p. Found 1 stream");
    expect(provider?.detail).toContain("Found 1 stream,");
    expect(provider?.detail).toContain("1 quality,");
    expect(provider?.detail).toContain("2 subtitles");
    expect(provider?.detail).not.toContain("private-stream");
    expect(provider?.detail).not.toContain("private-en.vtt");
    expect(provider?.tone).toBe("success");
  });

  test("buildDiagnosticsPanelLines includes concise selected source hints", () => {
    const providerResolveResult = {
      status: "resolved",
      providerId: "rivestream",
      selectedStreamId: "stream-1",
      streams: [
        {
          id: "stream-1",
          providerId: "rivestream",
          sourceId: "source-1",
          protocol: "hls",
          container: "m3u8",
          url: "https://cdn.example/private-stream.m3u8",
          confidence: 0.9,
          qualityLabel: "720p",
          artwork: { seekBarVttUrl: "https://cdn.example/timing.vtt" },
          metadata: { intro: { start: 90, end: 180 } },
          cachePolicy: {
            ttlClass: "stream-manifest",
            scope: "local",
            keyParts: [],
          },
        },
      ],
      sources: [
        {
          id: "source-1",
          providerId: "rivestream",
          kind: "mirror",
          status: "selected",
          host: "cdn.example",
          confidence: 0.9,
        },
      ],
      subtitles: [
        {
          id: "sub-en",
          providerId: "rivestream",
          sourceId: "source-1",
          url: "https://subs.example/private-en.vtt",
          language: "en",
          source: "provider",
          confidence: 0.9,
          cachePolicy: {
            ttlClass: "subtitle-list",
            scope: "local",
            keyParts: [],
          },
        },
      ],
      trace: {
        id: "trace-1",
        startedAt: "2026-05-19T00:00:00.000Z",
        cacheHit: false,
        title: { id: "demo", kind: "series", title: "Demo" },
        steps: [],
        failures: [],
      },
      failures: [],
    } satisfies ProviderResolveResult;
    const state = {
      ...createInitialState("vidking", "allanime", {
        anime: { audio: "original", subtitle: "en" },
        series: { audio: "original", subtitle: "none" },
        movie: { audio: "original", subtitle: "en" },
      }),
      stream: {
        url: "https://cdn.example/private-stream.m3u8",
        headers: {},
        subtitle: "https://subs.example/private-en.vtt",
        timestamp: 0,
        providerResolveResult,
      },
    };

    const provider = buildDiagnosticsPanelLines({ state, recentEvents: [] }).find(
      (line) => line.label === "Source",
    );

    expect(provider?.detail).toContain("Found 1 stream,");
    expect(provider?.detail).toContain("host cdn.example");
    expect(provider?.detail).toContain("has timing");
    expect(provider?.detail).toContain("seek thumbnails");
    expect(provider?.detail).toContain("1 subtitle");
    expect(provider?.detail).not.toContain("private-stream");
    expect(provider?.detail).not.toContain("private-en.vtt");
  });

  test("buildDiagnosticsPanelLines puts plain-language health summary before technical sections", () => {
    const lines = buildDiagnosticsPanelLines({
      state: {
        ...createInitialState("vidking", "allanime", {
          anime: { audio: "original", subtitle: "en" },
          series: { audio: "original", subtitle: "none" },
          movie: { audio: "original", subtitle: "en" },
        }),
        playbackStatus: "stalled",
      },
      recentEvents: [
        {
          timestamp: 1,
          level: "warn",
          category: "cache",
          operation: "resolve.refetch.failed.cached-fallback",
          message: "Playback resolve fresh-source-failed-using-cache",
        },
        {
          timestamp: 2,
          level: "warn",
          category: "playback",
          operation: "playback.refresh.cooldown",
          message: "Source was refreshed recently. Continuing current stream.",
        },
      ],
      downloadSummary: { active: 0, completed: 2, failed: 1 },
      releaseSummary: { titleCount: 2, episodeCount: 4 },
      releaseDiagnostics: {
        trackedCount: 5,
        activeTitleCount: 2,
        activeEpisodeCount: 4,
        lastCheckedAt: "2026-06-13T10:00:00.000Z",
        nextDueAt: "2026-06-13T12:00:00.000Z",
        staleCount: 0,
        errorTitleCount: 0,
        dueNowCount: 1,
      },
      presenceSnapshot: {
        provider: "discord",
        status: "ready",
        privacy: "full",
        clientIdSource: "config",
        canConnect: true,
        detail: "connected",
      },
    });

    expect(lines[0]?.label).toBe("─── Right now");
    expect(lines.find((line) => line.label === "In short")?.detail).toMatch(/stopped/i);
    expect(lines.find((line) => line.label === "Downloads")?.tone).toBe("warning");
    expect(lines.find((line) => line.label === "New episodes")?.detail).toContain("4 new episodes");
    expect(lines.find((line) => line.label === "New episodes")?.detail).toContain(
      "5 titles followed",
    );
    expect(lines.findIndex((line) => line.label === "─── Right now")).toBeLessThan(
      lines.findIndex((line) => line.label === "─── Send a report"),
    );
  });

  test("buildProviderPickerOptions marks current provider", () => {
    const options = buildProviderPickerOptions({
      currentProvider: "allanime",
      previewImageUrl: "https://img.example/poster.jpg",
      providers: [
        {
          id: "allanime",
          name: "AllAnime",
          description: "Anime source",
          isAnimeProvider: true,
          isYoutubeProvider: false,
          providerLane: "anime",
        },
        {
          id: "cineby-anime",
          name: "Cineby Anime",
          description: "Fallback anime provider",
          isAnimeProvider: true,
          isYoutubeProvider: false,
          providerLane: "anime",
        },
      ],
    });

    expect(options[0]?.label).toContain("current");
    expect(options[1]?.label).not.toContain("current");
    expect(options.map((option) => option.previewImageUrl)).toEqual([
      "https://img.example/poster.jpg",
      "https://img.example/poster.jpg",
    ]);
  });

  test("buildProviderPickerOptions states each provider's health once, as the row badge", () => {
    const now = new Date("2026-11-27T12:00:00.000Z");
    const anime = (id: string, name: string) => ({
      id,
      name,
      description: "Anime source",
      isAnimeProvider: true,
      isYoutubeProvider: false,
      providerLane: "anime" as const,
    });
    const options = buildProviderPickerOptions({
      currentProvider: "miruro",
      providers: [
        anime("miruro", "Miruro"),
        anime("allanime", "AllAnime"),
        anime("hianime", "HiAnime"),
      ],
      getProviderHealth: (providerId) =>
        providerId === "hianime"
          ? undefined
          : {
              providerId,
              status: "down",
              checkedAt: "2026-11-27T11:58:00.000Z",
              consecutiveFailures: 7,
            },
      now,
    });

    // Config order is the caller's and survives: a down provider is not re-sorted.
    expect(options.map((option) => option.value)).toEqual(["miruro", "allanime", "hianime"]);

    const [miruro, allanime, hianime] = options;
    expect(miruro?.badge).toBe("not working, 2m ago");
    expect(miruro?.tone).toBe("error");
    // The state lives in the badge alone; the name and detail no longer repeat it.
    expect(miruro?.label).not.toContain("down");
    expect(miruro?.detail).not.toContain("Health:");
    // The playing provider is running, not skipped — the auto-fallback note
    // would be a false statement next to "current".
    expect(miruro?.detail).not.toContain("skipped until it works again");
    expect(miruro?.previewBody).toContain("It is in use now");
    // A non-current provider keeps the honest auto-fallback explanation, first.
    expect(allanime?.detail).toStartWith("skipped until it works again");
    expect(allanime?.previewBody).toContain("You can still try it");
    // No record is its own state, not an empty row that reads as fine.
    expect(hianime?.badge).toBe("not tried yet");
    expect(hianime?.tone).toBe("neutral");
  });

  test("buildProviderPickerOptions renders aliases and the manifest's known issue", () => {
    const options = buildProviderPickerOptions({
      currentProvider: "vidlink",
      compact: true,
      providers: [
        {
          id: "vidrock",
          name: "VidRock",
          aliases: ["Granite"],
          description: "Backup source",
          isAnimeProvider: false,
          isYoutubeProvider: false,
          providerLane: "series",
          knownIssue: { since: "2026-11-27", summary: "streams answer HTTP 502" },
        },
      ],
    });

    expect(options[0]?.detail).toBe("streams answer HTTP 502, Backup source, also called Granite");
    expect(options[0]?.badge).toBe("problem");
    expect(options[0]?.tone).toBe("error");
  });

  test("buildDiagnosticsPanelLines includes provider memory section", () => {
    const state = createInitialState("miruro", "allanime", {
      anime: { audio: "original", subtitle: "en" },
      series: { audio: "original", subtitle: "en" },
      movie: { audio: "original", subtitle: "en" },
    });
    const lines = buildDiagnosticsPanelLines({
      state: { ...state, mode: "anime" },
      recentEvents: [],
      providers: [
        {
          id: "miruro",
          name: "Miruro",
          description: "Anime source",
          isAnimeProvider: true,
          isYoutubeProvider: false,
          providerLane: "anime",
        },
      ],
      getProviderHealth: () => ({
        providerId: "miruro",
        status: "down",
        checkedAt: new Date().toISOString(),
        consecutiveFailures: 5,
      }),
    });

    expect(lines.find((line) => line.label === "Sources")).toBeDefined();
    expect(lines.some((line) => line.detail?.includes("not working"))).toBe(true);
  });

  test("buildDiagnosticsPanelLines exposes memory trend as a runtime-only diagnostic", () => {
    const lines = buildDiagnosticsPanelLines({
      state: createInitialState("vidking", "allanime", {
        anime: { audio: "original", subtitle: "en" },
        series: { audio: "original", subtitle: "none" },
        movie: { audio: "original", subtitle: "en" },
      }),
      recentEvents: [],
      memorySamples: [
        {
          timestamp: 1000,
          snapshot: {
            appRssBytes: 256 * 1024 * 1024,
            appHeapUsedBytes: 80 * 1024 * 1024,
            appHeapTotalBytes: 128 * 1024 * 1024,
            playbackChildRssBytes: 0,
            playbackChildSwapBytes: 0,
            playbackChildCount: 0,
          },
        },
        {
          timestamp: 31_000,
          snapshot: {
            appRssBytes: 400 * 1024 * 1024,
            appHeapUsedBytes: 190 * 1024 * 1024,
            appHeapTotalBytes: 220 * 1024 * 1024,
            playbackChildRssBytes: 20 * 1024 * 1024,
            playbackChildSwapBytes: 0,
            playbackChildCount: 1,
          },
        },
      ],
    });

    const memoryTrend = lines.find((line) => line.label === "Memory trend");
    expect(memoryTrend?.detail?.toLowerCase()).toContain("growing");
    expect(memoryTrend?.tone).toBe("warning");
  });
});
