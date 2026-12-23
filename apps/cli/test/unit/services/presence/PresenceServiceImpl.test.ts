import { afterEach, describe, expect, test } from "bun:test";

import type { DiagnosticsStore } from "@/services/diagnostics/DiagnosticsStore";
import type { ConfigService, KitsuneConfig } from "@/services/persistence/ConfigService";
import { DEFAULT_CONFIG } from "@/services/persistence/ConfigStore";
import { resolveTuning } from "@/services/persistence/tuning";
import { buildPlayableWebUrlForActivity } from "@/services/presence/discord-activity-links";
import { discordOwnArt } from "@/services/presence/discord-art";
import {
  __testing as presenceTesting,
  buildDiscordActivity,
  buildPresenceSnapshot,
  describePresenceConfiguration,
  PRESENCE_SHUTDOWN_CLEAR_BUDGET_MS,
  PresenceServiceImpl,
  resolvePresenceClientId,
  resolvePresenceClientIdSource,
} from "@/services/presence/PresenceServiceImpl";

const erased = <V extends object>(value: V): object => value;

function createConfig(partial: Partial<KitsuneConfig>): ConfigService {
  const raw: KitsuneConfig = { ...DEFAULT_CONFIG, ...partial };
  return {
    ...raw,
    tuning: resolveTuning(raw.tuningOverrides),
    getRaw: () => ({ ...raw }),
    update: async () => undefined,
    applySessionOverrides: () => undefined,
    save: async () => undefined,
    recordAnalyticsPing: async () => false,
    readPersistedAnalyticsConsent: async () => ({ analytics: "unset", installId: "" }),
    rotateAnalyticsIdentity: async () => false,
    recordStremioAddonName: async () => undefined,
    flushPending: async () => undefined,
    reset: async () => undefined,
  };
}

function createDiagnostics(): DiagnosticsStore & {
  messages: string[];
  events: Parameters<DiagnosticsStore["record"]>[0][];
} {
  const messages: string[] = [];
  const events: Parameters<DiagnosticsStore["record"]>[0][] = [];
  return {
    messages,
    events,
    record: (event) => {
      events.push(event);
      messages.push(event.message);
    },
    getRecent: () => [],
    getSnapshot: () => [],
    clear: () => {
      messages.length = 0;
    },
  };
}

describe("PresenceServiceImpl", () => {
  const originalSetInterval = globalThis.setInterval;
  const originalClearInterval = globalThis.clearInterval;
  const originalDateNow = Date.now;
  const originalCreateDiscordClient = presenceTesting.runtime.createDiscordClient;

  afterEach(() => {
    globalThis.setInterval = originalSetInterval;
    globalThis.clearInterval = originalClearInterval;
    Date.now = originalDateNow;
    presenceTesting.runtime.createDiscordClient = originalCreateDiscordClient;
  });

  test("stays disabled by default", async () => {
    const diagnostics = createDiagnostics();
    const service = new PresenceServiceImpl({
      config: createConfig({ presenceProvider: "off" }),
      diagnostics: diagnostics,
    });

    await service.updatePlayback({
      mode: "series",
      title: { id: "1", type: "series", name: "Demo" },
      episode: { season: 1, episode: 2 },
      providerId: "vidking",
      startedAtMs: 1000,
    });

    expect(service.getStatus()).toBe("disabled");
    expect(diagnostics.messages).toEqual([]);
  });

  test("builds privacy-safe discord activity", () => {
    const activity = {
      mode: "series" as const,
      title: {
        id: "1",
        type: "series" as const,
        name: "Breaking Bad",
        posterUrl: "https://image.example/breaking-bad.jpg",
      },
      episode: { season: 4, episode: 9 },
      providerId: "vidking",
      startedAtMs: 1000,
      positionSeconds: 120,
      durationSeconds: 1500,
    };

    expect(buildDiscordActivity(activity, "full")).toMatchObject({
      details: "Breaking Bad",
      type: 3,
    });
    expect(String(buildDiscordActivity(activity, "full").state)).toContain("S4 E9");
    expect(buildDiscordActivity(activity, "full").playable_ref).toContain("kunai://play?");
    // No catalog ids, so there is no catalog button — but the play target is
    // still known, and it is the one button worth showing.
    expect(buildDiscordActivity(activity, "full").buttons).toEqual([
      { label: "Play on Kunai", url: buildPlayableWebUrlForActivity(activity, "full")! },
    ]);
    expect(buildDiscordActivity(activity, "private")).toMatchObject({
      details: "Watching with Kunai",
      state: "Playing",
      type: 3,
      assets: { large_image: discordOwnArt(false), large_text: "Kunai" },
    });
    expect(buildDiscordActivity(activity, "private").buttons).toBeUndefined();
    expect(buildDiscordActivity(activity, "private")).not.toHaveProperty("timestamps");
    expect(JSON.stringify(buildDiscordActivity(activity, "private"))).not.toContain("Breaking Bad");
    expect(JSON.stringify(buildDiscordActivity(activity, "private"))).not.toContain(
      "image.example",
    );
  });

  test("uses Discord IPC activity shape instead of discord-rpc npm aliases", () => {
    const activity = {
      mode: "series" as const,
      title: { id: "1", type: "series" as const, name: "Demo" },
      episode: { season: 1, episode: 1 },
      providerId: "vidking",
      startedAtMs: 1_000,
      positionSeconds: 30,
      durationSeconds: 600,
    };
    const payload = buildDiscordActivity(activity, "full");

    expect(payload).not.toHaveProperty("startTimestamp");
    expect(payload).not.toHaveProperty("endTimestamp");
    expect(payload).not.toHaveProperty("largeImageKey");
    expect(payload).not.toHaveProperty("largeImageText");
  });

  test("builds Discord media timestamps from playback progress", () => {
    const realDateNow = Date.now;
    Date.now = () => 1_000_000;
    try {
      const activity = {
        mode: "series" as const,
        title: { id: "1", type: "series" as const, name: "Breaking Bad" },
        episode: { season: 4, episode: 9 },
        providerId: "vidking",
        startedAtMs: 1000,
        positionSeconds: 120,
        durationSeconds: 1500,
      };

      expect(buildDiscordActivity(activity, "full")).toMatchObject({
        timestamps: { start: 880, end: 2380 },
        assets: { large_image: discordOwnArt(false) },
      });
      expect(buildDiscordActivity(activity, "full").assets).toMatchObject({
        large_image: discordOwnArt(false),
        large_text: "Breaking Bad",
      });
    } finally {
      Date.now = realDateNow;
    }
  });

  test("adds catalog links and safe poster art to full presence", () => {
    const activity = {
      mode: "anime" as const,
      title: {
        id: "anilist:154587",
        type: "series" as const,
        name: "Frieren: Beyond Journey's End",
        externalIds: { anilistId: "154587" },
        posterUrl: "https://image.example/frieren.jpg",
      },
      episode: { season: 1, episode: 14, name: "Smells Like Trouble" },
      providerId: "allanime",
      startedAtMs: 1000,
      positionSeconds: 734,
      durationSeconds: 1440,
      subtitleCount: 2,
      stream: {
        url: "https://signed-provider.example/video.m3u8",
        headers: { Referer: "https://provider.example/" },
        subtitle: "https://signed-provider.example/subs-en.vtt",
        timestamp: 1,
        providerResolveResult: {
          status: "resolved" as const,
          providerId: "allanime",
          selectedStreamId: "stream-1080",
          streams: [
            {
              id: "stream-1080",
              providerId: "allanime",
              sourceId: "source-a",
              url: "https://signed-provider.example/video.m3u8",
              protocol: "hls" as const,
              container: "m3u8" as const,
              presentation: "sub" as const,
              qualityLabel: "1080p",
              audioLanguages: ["ja"],
              headers: {},
              confidence: 1,
              cachePolicy: {
                ttlClass: "stream-manifest" as const,
                scope: "local" as const,
                keyParts: [],
              },
            },
          ],
          subtitles: [
            {
              id: "sub-en",
              providerId: "allanime",
              sourceId: "source-a",
              url: "https://signed-provider.example/subs-en.vtt",
              language: "en",
              source: "provider" as const,
              confidence: 1,
              cachePolicy: {
                ttlClass: "subtitle-list" as const,
                scope: "local" as const,
                keyParts: [],
              },
            },
          ],
          trace: {
            id: "trace-1",
            startedAt: "2026-01-01T00:00:00.000Z",
            cacheHit: false,
            title: { id: "1", kind: "series" as const, title: "Frieren" },
            steps: [],
            failures: [],
          },
          failures: [],
        },
      },
    };

    const payload = buildDiscordActivity(activity, "full");

    expect(payload).toMatchObject({
      details: "Frieren: Beyond Journey's End",
      details_url: "https://anilist.co/anime/154587",
      buttons: [
        { label: "Play on Kunai", url: buildPlayableWebUrlForActivity(activity, "full")! },
        { label: "View on AniList", url: "https://anilist.co/anime/154587" },
      ],
      assets: {
        large_image: "https://image.example/frieren.jpg",
        large_text: "Frieren: Beyond Journey's End",
        large_url: "https://anilist.co/anime/154587",
      },
    });
    // AniList has no per-episode page, so linking the state row would repeat the title link.
    expect(payload).not.toHaveProperty("state_url");
    expect(String(payload.state)).toContain("S1 E14: Smells Like Trouble");
    expect(payload).not.toHaveProperty("largeImageKey");
    expect(payload).not.toHaveProperty("smallImageKey");
    expect(JSON.stringify(payload)).not.toContain("signed-provider.example");
  });

  /**
   * The ref used to be appended to the visible state row, from when it could not
   * be a button. Discord truncates that row, so a long ref cut off mid-query and
   * crowded out the progress beside it. It now has a button and stays in
   * `playable_ref`, so the visible text must stay clean.
   */
  test("keeps the encoded ref out of the visible state row", () => {
    const activity = {
      mode: "series" as const,
      title: {
        id: "tmdb:969681",
        type: "movie" as const,
        name: "Spider-Man: Brand New Day",
        externalIds: { tmdbId: "969681" },
      },
      episode: { season: 1, episode: 1 },
      providerId: "videasy",
      startedAtMs: 1000,
      positionSeconds: 16,
      durationSeconds: 8220,
      paused: true,
    };

    const payload = buildDiscordActivity(activity, "full");

    expect(String(payload.state)).not.toContain("kunai://");
    expect(String(payload.state)).not.toContain("cat=tmdb");
    expect(String(payload.state)).toContain("Paused at");
    // Still exposed for anything reading the payload, and as a real button.
    expect(payload.playable_ref).toContain("kunai://play?");
    expect(payload.buttons).toEqual([
      { label: "Play on Kunai", url: buildPlayableWebUrlForActivity(activity, "full")! },
      {
        label: "View on TMDB",
        url: "https://www.themoviedb.org/movie/969681",
      },
    ]);
  });

  test("adds catalog buttons when ids are known", () => {
    const activity = {
      mode: "series" as const,
      title: {
        id: "tmdb:1396",
        type: "series" as const,
        name: "Breaking Bad",
        externalIds: { tmdbId: "1396" },
      },
      episode: { season: 4, episode: 9 },
      providerId: "vidking",
      startedAtMs: 1000,
    };

    expect(buildDiscordActivity(activity, "full").buttons).toEqual([
      { label: "Play on Kunai", url: buildPlayableWebUrlForActivity(activity, "full")! },
      {
        label: "View episode on TMDB",
        url: "https://www.themoviedb.org/tv/1396/season/4/episode/9",
      },
    ]);
  });

  test("shows paused progress without an advancing Discord timer", () => {
    const activity = {
      mode: "series" as const,
      title: { id: "1", type: "series" as const, name: "Breaking Bad" },
      episode: { season: 4, episode: 9 },
      providerId: "vidking",
      startedAtMs: 1000,
      positionSeconds: 734,
      durationSeconds: 1440,
      paused: true,
    };

    const payload = buildDiscordActivity(activity, "full");
    expect(payload.details).toBe("Breaking Bad");
    expect(String(payload.state)).toContain("S4 E9");
    // Discord advances the bar by its own clock, so a paused title has none.
    expect(payload.timestamps).toBeNull();
    expect(payload.state).toBe("S4 E9, paused at 12:14 / 24:00");
    expect(payload.assets).toMatchObject({ large_image: discordOwnArt(true) });
  });

  test("falls back to paused text when duration is unknown", () => {
    const activity = {
      mode: "series" as const,
      title: { id: "1", type: "series" as const, name: "Breaking Bad" },
      episode: { season: 4, episode: 9 },
      providerId: "vidking",
      startedAtMs: 1000,
      positionSeconds: 120,
      paused: true,
    };

    expect(buildDiscordActivity(activity, "full")).toMatchObject({
      timestamps: null,
    });
    expect(String(buildDiscordActivity(activity, "full").state)).toContain("S4 E9, paused at 2:00");
  });

  test("includes episode numbers even when the episode has a title", () => {
    const activity = {
      mode: "series" as const,
      title: { id: "1", type: "series" as const, name: "Love Your Enemy" },
      episode: { season: 1, episode: 5, name: "Jiwon&Jiwon" },
      providerId: "vidking",
      startedAtMs: 1000,
    };

    expect(String(buildDiscordActivity(activity, "full").state)).toContain("S1 E5: Jiwon&Jiwon");
  });

  test("appends binge session suffix after the configured threshold", () => {
    const activity = {
      mode: "series" as const,
      title: { id: "1", type: "series" as const, name: "Breaking Bad" },
      episode: { season: 4, episode: 9, name: "Bug" },
      providerId: "vidking",
      startedAtMs: 1000,
      positionSeconds: 120,
      durationSeconds: 1500,
    };

    expect(
      String(
        buildDiscordActivity(activity, "full", {
          sessionElapsedMs: 14 * 60_000,
          sessionShowAfterMs: 15 * 60_000,
        }).state,
      ),
    ).toContain("S4 E9: Bug");

    expect(
      String(
        buildDiscordActivity(activity, "full", {
          sessionElapsedMs: 46 * 60_000,
          sessionShowAfterMs: 15 * 60_000,
        }).state,
      ),
    ).toContain("S4 E9: Bug");
    expect(
      String(
        buildDiscordActivity(activity, "full", {
          sessionElapsedMs: 46 * 60_000,
          sessionShowAfterMs: 15 * 60_000,
        }).state,
      ),
    ).toContain("46m with Kunai");
  });

  test("clearPlayback resets dedupe hash and watch session state", async () => {
    const diagnostics = createDiagnostics();
    const service = new PresenceServiceImpl({
      config: createConfig({ presenceProvider: "discord" }),
      diagnostics,
    });
    const calls: string[] = [];

    Object.assign(service, {
      discordClient: {
        async login() {},
        async setActivity() {},
        async clearActivity() {
          calls.push("clear");
        },
        async destroy() {},
        on() {},
      },
      lastActivityHash: "stale-hash",
      lastActivityPayload: { details: "Still visible" },
      watchSessionStartedAtMs: Date.now(),
      watchSessionPausedTotalMs: 12_000,
      status: "ready",
    });

    await service.clearPlayback("test-clear");

    expect(calls).toEqual(["clear"]);
    // SAFETY: reads the private field the service declares for this probe.
    expect((erased(service) as { lastActivityHash: string | null }).lastActivityHash).toBeNull();
    expect(
      // SAFETY: reads the private field the service declares for this probe.
      (erased(service) as { watchSessionStartedAtMs: number | null }).watchSessionStartedAtMs,
    ).toBeNull();
  });

  test("a clear that fails during shutdown is teardown, not a fault", async () => {
    // The console log sink turns on once the Ink shell unmounts, which on Ctrl+C
    // happens before this runs — so recording a failure here printed a full
    // ERROR line on an ordinary non-debug quit, and promised an auto-retry that
    // can never happen because the process is exiting.
    const diagnostics = createDiagnostics();
    const service = new PresenceServiceImpl({
      config: createConfig({ presenceProvider: "discord" }),
      diagnostics,
    });

    Object.assign(service, {
      shuttingDown: true,
      discordClient: {
        async login() {},
        async setActivity() {},
        async clearActivity() {
          throw new Error("Discord IPC client destroyed");
        },
        async destroy() {},
        on() {},
      },
      status: "ready",
    });

    await service.clearPlayback("shutdown");

    // `level` is what decides whether this reaches the console sink at all.
    expect(diagnostics.events.some((event) => event.level === "error")).toBe(false);
    // SAFETY: reads the private field the service declares for this probe.
    expect((erased(service) as { status: string }).status).not.toBe("unavailable");
  });

  test("a clear that fails while running is still a real fault", async () => {
    // The shutdown exemption must not swallow a genuine mid-session IPC failure.
    const diagnostics = createDiagnostics();
    const service = new PresenceServiceImpl({
      config: createConfig({ presenceProvider: "discord" }),
      diagnostics,
    });

    Object.assign(service, {
      shuttingDown: false,
      discordClient: {
        async login() {},
        async setActivity() {},
        async clearActivity() {
          throw new Error("Discord IPC client destroyed");
        },
        async destroy() {},
        on() {},
      },
      status: "ready",
    });

    await service.clearPlayback("test-clear");

    expect(diagnostics.events.some((event) => event.level === "error")).toBe(true);
    // SAFETY: reads the private field the service declares for this probe.
    expect((erased(service) as { status: string }).status).toBe("unavailable");
  });

  test("describes effective discord client id source", () => {
    expect(
      describePresenceConfiguration(createConfig({ presenceProvider: "off" }), {
        KUNAI_DISCORD_CLIENT_ID: "env-id",
      }),
    ).toBe("Off");
    expect(
      describePresenceConfiguration(
        createConfig({ presenceProvider: "discord", presenceDiscordClientId: "config-id" }),
        {},
      ),
    ).toContain("with your own Discord app");
    expect(
      describePresenceConfiguration(createConfig({ presenceProvider: "discord" }), {
        KUNAI_DISCORD_CLIENT_ID: "env-id",
      }),
    ).toContain("with your own Discord app");
  });

  test("resolves Discord client id and source deterministically", () => {
    expect(
      resolvePresenceClientId(createConfig({ presenceDiscordClientId: " config-id " }), {
        KUNAI_DISCORD_CLIENT_ID: "env-id",
      }),
    ).toBe("config-id");
    expect(
      resolvePresenceClientId(createConfig({ presenceDiscordClientId: "" }), {
        KUNAI_DISCORD_CLIENT_ID: " env-id ",
      }),
    ).toBe("env-id");
    expect(resolvePresenceClientId(createConfig({ presenceDiscordClientId: "" }), {})).toBe(
      "1502307419047461025",
    );
    expect(
      resolvePresenceClientIdSource(
        createConfig({ presenceProvider: "discord", presenceDiscordClientId: "config-id" }),
        {},
      ),
    ).toBe("config");
    expect(
      resolvePresenceClientIdSource(createConfig({ presenceProvider: "discord" }), {
        KUNAI_DISCORD_CLIENT_ID: "env-id",
      }),
    ).toBe("environment");
  });

  test("builds user-facing presence status snapshots", () => {
    expect(
      buildPresenceSnapshot({
        provider: "off",
        status: "idle",
        privacy: "full",
        clientIdSource: "config",
        unavailableUntilRestart: false,
      }),
    ).toMatchObject({ status: "disabled", detail: "Off", canConnect: false });

    expect(
      buildPresenceSnapshot({
        provider: "discord",
        status: "ready",
        privacy: "private",
        clientIdSource: "config",
        unavailableUntilRestart: false,
      }),
    ).toMatchObject({
      status: "ready",
      detail: "Connected to Discord",
      canConnect: true,
    });
  });

  test("browsing updates honor elapsed reconnect backoff and start heartbeat", async () => {
    const diagnostics = createDiagnostics();
    const service = new PresenceServiceImpl({
      config: createConfig({ presenceProvider: "discord" }),
      diagnostics: diagnostics,
    });
    const activities: unknown[] = [];
    let intervalCount = 0;
    // SAFETY: the fake timer stub only counts invocations; the service never
    // inspects the handle Bun would return.
    globalThis.setInterval = erased((_callback: (...args: unknown[]) => void) => {
      intervalCount += 1;
      return intervalCount;
    }) as typeof setInterval;
    // SAFETY: the fake clock only exposes the fields the service calls.
    globalThis.clearInterval = (() => {}) as typeof clearInterval;
    Date.now = () => 10_000;

    Object.assign(service, {
      discordClient: {
        async login() {},
        async setActivity<T>(activity: T) {
          activities.push(activity);
        },
        async clearActivity() {},
        async destroy() {},
        on() {},
      },
      unavailableUntilRestart: true,
      unavailableRetryAtMs: 9_000,
    });

    await service.updateBrowsing({ view: "discover", detail: "Trending" });

    expect(service.getStatus()).toBe("ready");
    expect(activities).toHaveLength(1);
    expect(intervalCount).toBe(1);
    expect(service.getSnapshot().detail).toBe("Connected to Discord");
  });

  test("connects through Bun-native Discord IPC without a Node bridge", async () => {
    const diagnostics = createDiagnostics();
    const loginCalls: string[] = [];

    const fakeDiscordClient = {
      async login(input: { clientId: string }) {
        loginCalls.push(`ipc:${input.clientId}`);
      },
      async setActivity() {},
      async clearActivity() {},
      async destroy() {},
      on() {},
    };

    presenceTesting.runtime.createDiscordClient = () => fakeDiscordClient;

    const service = new PresenceServiceImpl({
      config: createConfig({
        presenceProvider: "discord",
        presenceDiscordClientId: "bun-client-id",
      }),
      diagnostics: diagnostics,
    });

    const snapshot = await service.connect();

    expect(snapshot.status).toBe("ready");
    expect(loginCalls).toEqual(["ipc:bun-client-id"]);
    expect(diagnostics.events.at(-1)).toMatchObject({
      category: "presence",
      message: "Discord presence connected",
      context: { provider: "discord", transport: "bun-discord-ipc" },
    });
  });

  test("shutdown clears Discord activity before destroying the client", async () => {
    const diagnostics = createDiagnostics();
    const service = new PresenceServiceImpl({
      config: createConfig({ presenceProvider: "discord" }),
      diagnostics: diagnostics,
    });
    const calls: string[] = [];

    Object.assign(service, {
      discordClient: {
        async login() {},
        async setActivity() {},
        async clearActivity() {
          calls.push("clear");
        },
        async destroy() {
          calls.push("destroy");
        },
        on() {},
      },
      lastActivityHash: "activity-hash",
      lastActivityPayload: { details: "Still visible" },
      status: "ready",
    });

    await service.shutdown();

    expect(calls).toEqual(["clear", "destroy"]);
    expect(diagnostics.messages).toContain("Presence cleared");
    expect(service.getStatus()).toBe("idle");
  });

  test("ignores playback updates after shutdown begins", async () => {
    const diagnostics = createDiagnostics();
    const service = new PresenceServiceImpl({
      config: createConfig({ presenceProvider: "discord" }),
      diagnostics: diagnostics,
    });
    const setActivityCalls: unknown[] = [];

    Object.assign(service, {
      discordClient: {
        async login() {},
        async setActivity<T>(payload: T) {
          setActivityCalls.push(payload);
        },
        async clearActivity() {},
        async destroy() {},
        on() {},
      },
      status: "ready",
    });

    await service.shutdown();
    await service.updatePlayback({
      mode: "series",
      title: { id: "tmdb:1", type: "series", name: "Demo" },
      episode: { season: 1, episode: 1 },
      providerId: "videasy",
      stream: { url: "https://cdn.example/stream.mp4", headers: {}, timestamp: 1 },
      startedAtMs: Date.now(),
      positionSeconds: 0,
    });

    expect(setActivityCalls).toEqual([]);
  });

  test("shutdown clears a Discord client that finishes connecting during exit", async () => {
    const diagnostics = createDiagnostics();
    const service = new PresenceServiceImpl({
      config: createConfig({ presenceProvider: "discord" }),
      diagnostics: diagnostics,
    });
    const calls: string[] = [];
    const client = {
      async login() {},
      async setActivity() {
        calls.push("set");
      },
      async clearActivity() {
        calls.push("clear");
      },
      async destroy() {
        calls.push("destroy");
      },
      on() {},
    };

    Object.assign(service, {
      connectPromise: Promise.resolve(client),
      lastActivityHash: "activity-hash",
      lastActivityPayload: { details: "Connecting while exiting" },
      status: "connecting",
    });

    await service.shutdown();

    expect(calls).toEqual(["clear", "destroy"]);
    expect(service.getStatus()).toBe("idle");
  });

  test("reports unavailable when Discord IPC cannot connect", async () => {
    const diagnostics = createDiagnostics();
    presenceTesting.runtime.createDiscordClient = () => {
      throw new Error("Could not connect to Discord IPC");
    };

    const service = new PresenceServiceImpl({
      config: createConfig({ presenceProvider: "discord" }),
      diagnostics: diagnostics,
    });

    const snapshot = await service.connect();

    expect(snapshot.status).toBe("unavailable");
    expect(snapshot.detail).toContain("Could not connect to Discord IPC");
    expect(diagnostics.messages).toContain("Discord presence unavailable");
  });
});

/**
 * Discord kept showing "Watching kunai …" after a crash.
 *
 * Two deadlines made the clear unwinnable. A Discord IPC frame is allowed 10s,
 * and `clearPlayback` went through the serial presence-operation queue, so it
 * also waited behind whatever `setActivity` was already in flight. The shutdown
 * coordinator force-exits after 4s. The process was gone before the clear frame
 * was attempted, and the card outlived the session that published it.
 */
describe("presence clear during shutdown", () => {
  test("does not wait behind an in-flight presence update", async () => {
    const diagnostics = createDiagnostics();
    const service = new PresenceServiceImpl({
      config: createConfig({ presenceProvider: "discord" }),
      diagnostics,
    });
    const order: string[] = [];
    let releaseStuckUpdate: (() => void) | undefined;
    const stuckUpdate = new Promise<void>((resolve) => {
      releaseStuckUpdate = resolve;
    });

    Object.assign(service, {
      discordClient: {
        async login() {},
        async setActivity() {
          order.push("update-start");
          await stuckUpdate;
          order.push("update-end");
        },
        async clearActivity() {
          order.push("clear");
        },
        async destroy() {},
        on() {},
      },
      status: "ready",
    });

    // An update the socket never answers — the state a crash interrupts.
    const pendingUpdate = service.updatePlayback({
      mode: "series",
      title: { id: "1", type: "series", name: "Demo" },
      episode: { season: 1, episode: 2 },
      providerId: "vidking",
      startedAtMs: 1000,
    });

    await service.shutdown();

    // The clear landed while the update was still hanging: `update-end` has not
    // been recorded, so the socket never answered. Queued behind that update,
    // the clear could only have run after it — i.e. never, within the budget.
    expect(order).toContain("clear");
    expect(order).not.toContain("update-end");

    releaseStuckUpdate?.();
    await pendingUpdate.catch(() => undefined);
  });

  test("gives up inside the shutdown budget when the socket never answers", async () => {
    const diagnostics = createDiagnostics();
    const service = new PresenceServiceImpl({
      config: createConfig({ presenceProvider: "discord" }),
      diagnostics,
    });

    Object.assign(service, {
      discordClient: {
        async login() {},
        async setActivity() {},
        // The real client would reject only after its own 10s frame timeout.
        clearActivity: () => new Promise<void>(() => {}),
        async destroy() {},
        on() {},
      },
      status: "ready",
    });

    const startedAt = Date.now();
    await service.shutdown();
    const elapsed = Date.now() - startedAt;

    // Well inside the coordinator's 4s force-exit, rather than the 10s a single
    // Discord IPC frame is otherwise allowed.
    expect(elapsed).toBeLessThan(PRESENCE_SHUTDOWN_CLEAR_BUDGET_MS + 1_000);
  });

  test("clears the card and drops the payload that would redraw it", async () => {
    const diagnostics = createDiagnostics();
    const service = new PresenceServiceImpl({
      config: createConfig({ presenceProvider: "discord" }),
      diagnostics,
    });
    const calls: string[] = [];

    Object.assign(service, {
      discordClient: {
        async login() {},
        async setActivity() {},
        async clearActivity() {
          calls.push("clear");
        },
        async destroy() {
          calls.push("destroy");
        },
        on() {},
      },
      lastActivityPayload: { details: "Still visible" },
      lastActivityHash: "stale-hash",
      status: "ready",
    });

    await service.shutdown();

    expect(calls).toEqual(["clear", "destroy"]);
    // SAFETY: reads the private field the service declares for this probe.
    expect((erased(service) as { lastActivityPayload: unknown }).lastActivityPayload).toBeNull();
    // SAFETY: reads the private field the service declares for this probe.
    expect((erased(service) as { lastActivityHash: string | null }).lastActivityHash).toBeNull();
  });
});
