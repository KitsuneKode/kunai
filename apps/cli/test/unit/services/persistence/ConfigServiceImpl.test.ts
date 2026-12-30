import { describe, expect, test } from "bun:test";

import { settingsDraftPatch } from "@/app-shell/settings/persist";
import { languageSettingsRows } from "@/app-shell/settings/registry/language";
import { resolveSessionConfigOverrides } from "@/app/session/session-overrides";
import type { KitsuneConfig } from "@/services/persistence/ConfigService";
import { ConfigServiceImpl } from "@/services/persistence/ConfigServiceImpl";
import { DEFAULT_CONFIG, type ConfigStore } from "@/services/persistence/ConfigStore";

class MemoryConfigStore implements ConfigStore {
  constructor(private loaded: Partial<KitsuneConfig> = {}) {}

  async load(): Promise<Partial<KitsuneConfig>> {
    return this.loaded;
  }

  async save(config: KitsuneConfig): Promise<void> {
    this.loaded = config;
  }

  async reset(): Promise<void> {
    this.loaded = {};
  }
}

describe("ConfigServiceImpl", () => {
  test("migrates a pre-opt-in analytics preference to unset and clears its legacy id", async () => {
    const store = new MemoryConfigStore({ analytics: "enabled", installId: "legacy-install-id" });
    const service = await ConfigServiceImpl.load(store);

    expect(service.analytics).toBe("unset");
    expect(service.installId).toBe("");
    expect(service.analyticsNoticeShown).toBe(false);
    expect((await store.load()).installId).toBe("");
  });

  test("repairs and persists an orphan install id for every non-enabled preference", async () => {
    for (const analytics of ["disabled", "unset"] as const) {
      const store = new MemoryConfigStore({
        analytics,
        analyticsNoticeShown: false,
        installId: `${analytics}-orphan-id`,
      });

      const service = await ConfigServiceImpl.load(store);

      expect(service.analytics).toBe(analytics);
      expect(service.installId).toBe("");
      expect((await store.load()).installId).toBe("");
    }
  });

  test("keeps a cohort only beside an enabled identity", async () => {
    const UUID = "11111111-2222-4333-8444-555555555555";
    const enabled = await ConfigServiceImpl.load(
      new MemoryConfigStore({
        analytics: "enabled",
        analyticsNoticeShown: true,
        installId: UUID,
        analyticsCohort: "2026-10",
      }),
    );
    expect(enabled.analyticsCohort).toBe("2026-10");

    for (const loaded of [
      {
        analytics: "disabled",
        analyticsNoticeShown: true,
        installId: "",
        analyticsCohort: "2026-10",
      },
      {
        analytics: "enabled",
        analyticsNoticeShown: true,
        installId: "",
        analyticsCohort: "2026-10",
      },
      { analytics: "enabled", analyticsNoticeShown: true, installId: UUID, analyticsCohort: "Nov" },
      // Pre-opt-in configs read as unset, so their cohort goes with the id.
      { analytics: "enabled", installId: UUID, analyticsCohort: "2026-10" },
    ] as const) {
      const service = await ConfigServiceImpl.load(new MemoryConfigStore({ ...loaded }));
      expect(service.analyticsCohort).toBe("");
    }
  });

  test("a ping completion backfills a missing cohort but never replaces one", async () => {
    const UUID = "11111111-2222-4333-8444-555555555555";
    const base = { analytics: "enabled", analyticsNoticeShown: true, installId: UUID } as const;
    for (const [stored, expected] of [
      ["", "2026-11"],
      ["2026-03", "2026-03"],
    ] as const) {
      const store = new MemoryConfigStore({ ...base, analyticsCohort: stored });
      const service = await ConfigServiceImpl.load(store);
      await service.recordAnalyticsPing({
        installId: UUID,
        analyticsRetryAfter: 0,
        lastAnalyticsPingAt: 1,
        analyticsCohort: "2026-11",
      });
      expect((await store.load()).analyticsCohort).toBe(expected);
      expect(service.analyticsCohort).toBe(expected);
    }
  });

  test("loads the default startup mode when persisted config overrides it", async () => {
    const service = await ConfigServiceImpl.load(
      new MemoryConfigStore({
        defaultMode: "anime",
        provider: "vidking",
        animeProvider: "allanime",
      }),
    );

    expect(service.defaultMode).toBe("anime");
    expect(service.getRaw().defaultMode).toBe("anime");
  });

  test("persists default startup mode updates alongside other preferences", async () => {
    const store = new MemoryConfigStore();
    const service = await ConfigServiceImpl.load(store);

    await service.update({ defaultMode: "anime", footerHints: "minimal" });
    await service.save();

    expect((await store.load()).defaultMode).toBe("anime");
    expect((await store.load()).footerHints).toBe("minimal");
  });

  test("defaults startup priority to balanced and persists fast", async () => {
    const store = new MemoryConfigStore();
    const service = await ConfigServiceImpl.load(store);

    expect(service.startupPriority).toBe("balanced");

    await service.update({ startupPriority: "fast" });
    await service.save();

    expect((await store.load()).startupPriority).toBe("fast");
  });

  test("loads, normalizes, and persists mpv playback quality preferences", async () => {
    const store = new MemoryConfigStore({
      mpvHwdec: "videotoolbox",
      mpvAvsyncRecovery: false,
    });
    const service = await ConfigServiceImpl.load(store);

    expect(service.mpvHwdec).toBe("videotoolbox");
    expect(service.mpvAvsyncRecovery).toBe(false);

    await service.update({ mpvHwdec: "auto-safe", mpvAvsyncRecovery: true });
    await service.save();
    expect((await store.load()).mpvHwdec).toBe("auto-safe");
    expect((await store.load()).mpvAvsyncRecovery).toBe(true);

    const malformed = await ConfigServiceImpl.load(
      new MemoryConfigStore({
        // SAFETY: deliberately malformed persisted JSON verifies normalization
        // of a value the typed writer cannot produce.
        mpvHwdec: "cuda" as never,
      }),
    );
    expect(malformed.mpvHwdec).toBe("mpv-default");
  });

  test("normalizes provider priority lists on load and update", async () => {
    const store = new MemoryConfigStore({
      providerPriority: [" vidking ", "rivestream", "vidking", ""],
      animeProviderPriority: [" miruro ", "allanime", "miruro"],
    });
    const service = await ConfigServiceImpl.load(store);

    expect(service.providerPriority).toEqual(["rivestream"]);
    expect(service.animeProviderPriority).toEqual(["miruro", "allanime"]);

    await service.update({
      providerPriority: ["vidlink", " vidking ", "vidlink"],
      animeProviderPriority: ["allanime", " miruro "],
    });
    await service.save();

    expect((await store.load()).providerPriority).toEqual(["vidlink"]);
    expect((await store.load()).animeProviderPriority).toEqual(["allanime", "miruro"]);
  });

  test("normalizes the disabled-providers list on load and update", async () => {
    const store = new MemoryConfigStore({
      // SAFETY: deliberately poisoned JSON shape — validates the non-string guard.
      disabledProviders: [" videasy ", "videasy", "", 42 as never],
    });
    const service = await ConfigServiceImpl.load(store);

    expect(service.disabledProviders).toEqual([]);
    expect(service.getRaw().disabledProviders).toEqual([]);

    await service.update({ disabledProviders: [" miruro ", "anidb", "miruro"] });
    await service.save();

    expect((await store.load()).disabledProviders).toEqual(["miruro"]);
  });

  test("a null sync sub-object on disk cannot collapse the live config shape", async () => {
    // SAFETY: models a hand-edited config.json — `{"sync":{"anilist":null}}` is
    // valid JSON but violates the declared KitsuneConfig shape.
    const store = new MemoryConfigStore({
      sync: { anilist: null, tmdb: { enabled: true } } as never,
    });
    const service = await ConfigServiceImpl.load(store);

    expect(service.sync.anilist).toEqual(DEFAULT_CONFIG.sync.anilist);
    expect(service.sync.tmdb.enabled).toBe(true);
    expect(service.sync.anilist.enabled).toBe(DEFAULT_CONFIG.sync.anilist.enabled);
  });

  test("a null sync section on disk falls back to the default sync config", async () => {
    // SAFETY: deliberately poisoned JSON shape — validates the non-object guard.
    const store = new MemoryConfigStore({ sync: null as never });
    const service = await ConfigServiceImpl.load(store);

    expect(service.sync).toEqual(DEFAULT_CONFIG.sync);
  });

  test("normalizes invalid stored startup priority to balanced", async () => {
    const service = await ConfigServiceImpl.load(
      new MemoryConfigStore({
        // SAFETY: deliberately partial test stub — the test only exercises the members it defines.
        startupPriority: "turbo" as never,
      }),
    );

    expect(service.startupPriority).toBe("balanced");
    expect(service.getRaw().startupPriority).toBe("balanced");
  });

  test("caps persisted same-url mpv reconnect attempts to avoid dead-stream loops", async () => {
    const service = await ConfigServiceImpl.load(
      new MemoryConfigStore({
        mpvInProcessStreamReconnectMaxAttempts: 3,
      }),
    );

    expect(service.mpvInProcessStreamReconnectMaxAttempts).toBe(1);
    expect(service.getRaw().mpvInProcessStreamReconnectMaxAttempts).toBe(1);
  });

  test("defaults presence integrations off and persists explicit privacy choices", async () => {
    const store = new MemoryConfigStore();
    const service = await ConfigServiceImpl.load(store);

    expect(service.presenceProvider).toBe("off");
    expect(service.presencePrivacy).toBe("full");

    await service.update({ presenceProvider: "discord", presencePrivacy: "private" });
    await service.save();

    expect((await store.load()).presenceProvider).toBe("discord");
    expect((await store.load()).presencePrivacy).toBe("private");
  });

  test("defaults downloads off and persists the offline path gate", async () => {
    const store = new MemoryConfigStore();
    const service = await ConfigServiceImpl.load(store);

    expect(service.downloadsEnabled).toBe(false);
    expect(service.downloadPath).toBe("");
    expect(service.autoCleanupWatched).toBe(false);
    expect(service.recoveryMode).toBe("guided");
    expect(service.offlineArtworkCacheEnabled).toBe(true);
    expect(service.offlineFreeSpaceReserveBytes).toBe(2 * 1024 * 1024 * 1024);
    expect(service.offlineUnknownEpisodeEstimateBytes).toBe(768 * 1024 * 1024);
    expect(service.offlineDefaultRunwayTarget).toBe(2);
    expect(service.powerSaverMode).toBe(false);
    expect(service.autoCleanupGraceDays).toBe(7);
    expect(service.protectedDownloadJobIds).toEqual([]);
    expect(service.updateChecksEnabled).toBe(true);
    expect(service.updateCheckIntervalDays).toBe(1);
    expect(service.updateSnoozedUntil).toBe(0);

    await service.update({
      downloadsEnabled: true,
      downloadPath: "~/Videos/Kunai",
      autoCleanupWatched: true,
      recoveryMode: "fallback-first",
      offlineArtworkCacheEnabled: false,
      offlineFreeSpaceReserveBytes: 100,
      offlineUnknownEpisodeEstimateBytes: 200,
      offlineDefaultRunwayTarget: 5,
      powerSaverMode: true,
      autoCleanupGraceDays: 3,
      protectedDownloadJobIds: ["job-a", "job-a", " job-b "],
      updateChecksEnabled: false,
      updateSnoozedUntil: 123,
    });
    await service.save();

    expect((await store.load()).downloadsEnabled).toBe(true);
    expect((await store.load()).downloadPath).toBe("~/Videos/Kunai");
    expect((await store.load()).autoCleanupWatched).toBe(true);
    expect((await store.load()).recoveryMode).toBe("fallback-first");
    expect((await store.load()).offlineArtworkCacheEnabled).toBe(false);
    expect((await store.load()).offlineFreeSpaceReserveBytes).toBe(100);
    expect((await store.load()).offlineUnknownEpisodeEstimateBytes).toBe(200);
    expect((await store.load()).offlineDefaultRunwayTarget).toBe(5);
    expect((await store.load()).powerSaverMode).toBe(true);
    expect((await store.load()).autoCleanupGraceDays).toBe(3);
    expect((await store.load()).protectedDownloadJobIds).toEqual(["job-a", "job-b"]);
    expect((await store.load()).updateChecksEnabled).toBe(false);
    expect((await store.load()).updateSnoozedUntil).toBe(123);
  });

  test("normalizes unknown recovery modes to guided", async () => {
    const service = await ConfigServiceImpl.load(
      new MemoryConfigStore({
        // SAFETY: deliberately partial test stub — the test only exercises the members it defines.
        recoveryMode: "surprise-me" as never,
      }),
    );

    expect(service.recoveryMode).toBe("guided");
  });

  test("migrates legacy profile subtitle preference fzf to interactive", async () => {
    const service = await ConfigServiceImpl.load(
      new MemoryConfigStore({
        animeLanguageProfile: { audio: "original", subtitle: "fzf" },
      }),
    );

    expect(service.animeLanguageProfile.subtitle).toBe("interactive");
  });

  test("normalizes media quality preferences on load and update", async () => {
    const store = new MemoryConfigStore({
      animeLanguageProfile: { audio: "original", subtitle: "en", quality: " 1080P " },
      seriesLanguageProfile: { audio: "original", subtitle: "none", quality: "" },
    });
    const service = await ConfigServiceImpl.load(store);

    expect(service.animeLanguageProfile.quality).toBe("1080p");
    expect(service.seriesLanguageProfile.quality).toBe("best");

    await service.update({
      movieLanguageProfile: { audio: "original", subtitle: "en", quality: "720P" },
    });
    await service.save();

    expect((await store.load()).movieLanguageProfile?.quality).toBe("720p");
  });

  test("moves an inherited AniDB anime default to the current one, keeping the rest behind it", async () => {
    // ConfigStore saves the whole merged config, so this pair sits on disk for
    // every user who saved any setting while AniDB was the shipped default.
    const store = new MemoryConfigStore({
      animeProvider: "anidb",
      animeProviderPriority: ["anidb"],
    });
    const service = await ConfigServiceImpl.load(store);

    expect(service.animeProvider).toBe(DEFAULT_CONFIG.animeProvider);
    expect(service.animeProviderPriority).toEqual([...DEFAULT_CONFIG.animeProviderPriority]);
    const persisted = await store.load();
    expect(persisted.animeProvider).toBe(DEFAULT_CONFIG.animeProvider);
    expect(persisted.animeProviderPriority).toEqual([...DEFAULT_CONFIG.animeProviderPriority]);
    expect(persisted.providerDefaultsRevision).toBe(DEFAULT_CONFIG.providerDefaultsRevision);
  });

  test("moves inherited Miruro defaults from revisions 1 and 2 to the current ones", async () => {
    // Revision 1's list grew twice across stacked changes, and revision 2 added
    // the independent backends; a build released between any of them left one
    // of these on disk.
    for (const [revision, inherited] of [
      [1, ["miruro", "anidb", "allanime"]],
      [1, ["miruro", "animegg", "anidb", "allanime"]],
      [2, ["miruro", "kickassanime", "animegg", "anidb", "allanime"]],
    ] as const) {
      const store = new MemoryConfigStore({
        animeProvider: "miruro",
        animeProviderPriority: inherited,
        providerDefaultsRevision: revision,
      });
      const service = await ConfigServiceImpl.load(store);

      expect(service.animeProvider).toBe(DEFAULT_CONFIG.animeProvider);
      expect(service.animeProviderPriority).toEqual([...DEFAULT_CONFIG.animeProviderPriority]);
      expect((await store.load()).providerDefaultsRevision).toBe(
        DEFAULT_CONFIG.providerDefaultsRevision,
      );
    }
  });

  test("maps a revision-1 AniDB re-pick to the live anime default", async () => {
    const store = new MemoryConfigStore({
      animeProvider: "anidb",
      animeProviderPriority: ["anidb"],
      providerDefaultsRevision: 1,
    });
    const service = await ConfigServiceImpl.load(store);

    expect(service.animeProvider).toBe(DEFAULT_CONFIG.animeProvider);
    expect(service.animeProviderPriority).toEqual([]);
  });

  test("a revision-1 list the user reordered is left alone", async () => {
    const store = new MemoryConfigStore({
      animeProvider: "miruro",
      animeProviderPriority: ["miruro", "allanime", "anidb"],
      providerDefaultsRevision: 1,
    });
    const service = await ConfigServiceImpl.load(store);

    expect(service.animeProviderPriority).toEqual(["miruro", "allanime"]);
  });

  test("moves an AniDB default that predates the priority list", async () => {
    const store = new MemoryConfigStore({ animeProvider: "anidb" });
    const service = await ConfigServiceImpl.load(store);

    expect(service.animeProvider).toBe(DEFAULT_CONFIG.animeProvider);
    expect(service.animeProviderPriority).toEqual([...DEFAULT_CONFIG.animeProviderPriority]);
  });

  test("leaves a customised anime lane alone when it does not reference retired ids", async () => {
    const loaded = { animeProvider: "allanime", animeProviderPriority: ["allanime", "miruro"] };
    const store = new MemoryConfigStore(loaded);
    const before = await store.load();
    const service = await ConfigServiceImpl.load(store);

    expect(service.animeProvider).toBe(loaded.animeProvider);
    expect(service.animeProviderPriority).toEqual(loaded.animeProviderPriority);
    expect(await store.load()).toBe(before);
  });

  test("strips retired ids from a customised anime lane without changing the lead", async () => {
    const store = new MemoryConfigStore({
      animeProvider: "allanime",
      animeProviderPriority: ["allanime", "anidb"],
    });
    const service = await ConfigServiceImpl.load(store);

    expect(service.animeProvider).toBe("allanime");
    expect(service.animeProviderPriority).toEqual(["allanime"]);
  });

  test("cannot persist AniDB as the anime lane selection after retirement", async () => {
    const store = new MemoryConfigStore({
      animeProvider: "anidb",
      animeProviderPriority: ["anidb"],
    });
    const service = await ConfigServiceImpl.load(store);
    expect(service.animeProvider).toBe(DEFAULT_CONFIG.animeProvider);

    await service.update({ animeProvider: "anidb", animeProviderPriority: ["anidb"] });
    await service.save();

    const reloaded = await ConfigServiceImpl.load(store);
    expect(reloaded.animeProvider).toBe(DEFAULT_CONFIG.animeProvider);
    expect(reloaded.animeProviderPriority).toEqual([]);
  });

  test("a fresh install starts on the defaults without writing a config file", async () => {
    const store = new MemoryConfigStore({});
    const service = await ConfigServiceImpl.load(store);

    expect(service.animeProvider).toBe(DEFAULT_CONFIG.animeProvider);
    expect(await store.load()).toEqual({});
  });

  test("an update keeps the session expiry while a session token is paired", async () => {
    const expiresAt = Date.now() + 3_600_000;
    const paired = await ConfigServiceImpl.load(
      new MemoryConfigStore({ videasySessionToken: "paired-session" }),
    );
    await paired.update({ videasySessionExpiresAt: expiresAt });
    expect(paired.videasySessionExpiresAt).toBe(expiresAt);

    // Without a token there is no session to expire.
    const unpaired = await ConfigServiceImpl.load(new MemoryConfigStore({}));
    await unpaired.update({ videasySessionExpiresAt: expiresAt });
    expect(unpaired.videasySessionExpiresAt).toBe(0);
  });

  test("round-trips legacy profile subtitle preference as interactive on save", async () => {
    const store = new MemoryConfigStore({
      animeLanguageProfile: { audio: "original", subtitle: "fzf" },
    });
    const service = await ConfigServiceImpl.load(store);

    expect(service.animeLanguageProfile.subtitle).toBe("interactive");

    await service.save();
    const persisted = await store.load();
    expect(persisted.animeLanguageProfile?.subtitle).toBe("interactive");
  });

  describe("provider defaults revision", () => {
    // save() persists the whole merged config, so the shipped anime default sits
    // on disk looking like a user choice. The revision stamp lets load() move
    // only configs still carrying a previously shipped pair to the current
    // defaults — exactly once.

    test("moves an un-stamped config on a shipped anidb pair to the current defaults", async () => {
      const store = new MemoryConfigStore({
        animeProvider: "anidb",
        animeProviderPriority: ["anidb"],
      });
      const service = await ConfigServiceImpl.load(store);

      expect(service.animeProvider).toBe(DEFAULT_CONFIG.animeProvider);
      expect(service.animeProviderPriority).toEqual([...DEFAULT_CONFIG.animeProviderPriority]);
      const persisted = await store.load();
      expect(persisted.animeProviderPriority).toEqual([...DEFAULT_CONFIG.animeProviderPriority]);
      expect(persisted.providerDefaultsRevision).toBe(DEFAULT_CONFIG.providerDefaultsRevision);
    });

    test("migrates every pair shape anidb-era defaults shipped", async () => {
      for (const priority of [undefined, ["anidb"], ["anidb", "allanime"]]) {
        const store = new MemoryConfigStore({
          animeProvider: "anidb",
          ...(priority && { animeProviderPriority: priority }),
        });
        const service = await ConfigServiceImpl.load(store);

        expect(service.animeProvider).toBe(DEFAULT_CONFIG.animeProvider);
        expect(service.animeProviderPriority).toEqual([...DEFAULT_CONFIG.animeProviderPriority]);
      }
    });

    test("leaves a deliberate anime provider pick alone but stamps the revision", async () => {
      const store = new MemoryConfigStore({
        animeProvider: "allanime",
        animeProviderPriority: ["allanime", "miruro", "anidb"],
      });
      const service = await ConfigServiceImpl.load(store);

      expect(service.animeProvider).toBe("allanime");
      expect(service.animeProviderPriority).toEqual(["allanime", "miruro"]);
      expect(service.getRaw().providerDefaultsRevision).toBe(
        DEFAULT_CONFIG.providerDefaultsRevision,
      );
    });

    test("maps a reordered list that still names anidb as the lane pick", async () => {
      const store = new MemoryConfigStore({
        animeProvider: "anidb",
        animeProviderPriority: ["allanime", "miruro"],
      });
      const service = await ConfigServiceImpl.load(store);

      expect(service.animeProvider).toBe(DEFAULT_CONFIG.animeProvider);
      expect(service.animeProviderPriority).toEqual(["allanime", "miruro"]);
    });

    test("heals a stamped config that still names the retired adapter", async () => {
      const store = new MemoryConfigStore({
        animeProvider: "anidb",
        animeProviderPriority: ["anidb"],
        providerDefaultsRevision: DEFAULT_CONFIG.providerDefaultsRevision,
      });
      await ConfigServiceImpl.load(store);

      const persisted = await store.load();
      expect(persisted.animeProvider).toBe(DEFAULT_CONFIG.animeProvider);
      expect(persisted.animeProviderPriority).toEqual([]);
    });

    test("moves every revision-1/2 miruro default pair to the current defaults", async () => {
      for (const [revision, inherited] of [
        [1, ["miruro", "anidb", "allanime"]],
        [1, ["miruro", "animegg", "anidb", "allanime"]],
        [2, ["miruro", "kickassanime", "animegg", "anidb", "allanime"]],
      ] as const) {
        const store = new MemoryConfigStore({
          animeProvider: "miruro",
          animeProviderPriority: [...inherited],
          providerDefaultsRevision: revision,
        });
        const service = await ConfigServiceImpl.load(store);

        expect(service.animeProvider).toBe(DEFAULT_CONFIG.animeProvider);
        expect(service.animeProviderPriority).toEqual([...DEFAULT_CONFIG.animeProviderPriority]);
        expect((await store.load()).providerDefaultsRevision).toBe(
          DEFAULT_CONFIG.providerDefaultsRevision,
        );
      }
    });

    test("upgrades the revision-6 anime order and preserves a customized order", async () => {
      const previousDefault = ["kickassanime", "animegg", "allanime", "miruro"];
      const inherited = new MemoryConfigStore({
        animeProvider: "hianime",
        animeProviderPriority: previousDefault,
        providerDefaultsRevision: 6,
      });
      const service = await ConfigServiceImpl.load(inherited);
      expect(service.animeProviderPriority).toEqual([...DEFAULT_CONFIG.animeProviderPriority]);
      expect((await inherited.load()).providerDefaultsRevision).toBe(
        DEFAULT_CONFIG.providerDefaultsRevision,
      );

      const customOrder = ["miruro", "kickassanime", "animegg", "allanime"];
      const custom = new MemoryConfigStore({
        animeProvider: "hianime",
        animeProviderPriority: customOrder,
        providerDefaultsRevision: 6,
      });
      expect((await ConfigServiceImpl.load(custom)).animeProviderPriority).toEqual(customOrder);

      await service.update({ animeProviderPriority: previousDefault });
      const saving = service.save();
      await service.flushPending();
      await saving;
      expect((await ConfigServiceImpl.load(inherited)).animeProviderPriority).toEqual(
        previousDefault,
      );
    });

    test("revision 12 moves an untouched revision-11 anime order and leaves a custom one", async () => {
      const untouched = new MemoryConfigStore({
        provider: "vidlink",
        providerPriority: ["movy", "rivestream", "vidrock", "videasy", "vidbolt", "filesun"],
        animeProvider: "hianime",
        animeProviderPriority: [
          "kickassanime",
          "animegg",
          "miruro",
          "allanime",
          "anilight",
          "anidap",
          "animeparadise",
        ],
        providerDefaultsRevision: 11,
      });
      const migrated = await ConfigServiceImpl.load(untouched);
      expect(migrated.providerPriority).toEqual([...DEFAULT_CONFIG.providerPriority]);
      expect(migrated.animeProviderPriority).toEqual([...DEFAULT_CONFIG.animeProviderPriority]);
      expect(migrated.animeProviderPriority.at(-1)).toBe("miruro");
      expect((await untouched.load()).providerDefaultsRevision).toBe(
        DEFAULT_CONFIG.providerDefaultsRevision,
      );

      const customOrder = ["allanime", "kickassanime", "animegg", "miruro", "anilight", "anidap"];
      const custom = new MemoryConfigStore({
        animeProvider: "hianime",
        animeProviderPriority: customOrder,
        providerDefaultsRevision: 11,
      });
      expect((await ConfigServiceImpl.load(custom)).animeProviderPriority).toEqual(customOrder);
    });

    test("only an inherited revision 29 film order changes, preserving anime and disabled choices", async () => {
      const saved = {
        providerDefaultsRevision: 29,
        provider: "vidrock",
        providerPriority: [
          "imovies",
          "movy",
          "cineruv",
          "kaizoku-films",
          "rivestream",
          "cyneva",
          "vumeto",
          "modiplay",
          "punkflix",
          "vidlink",
        ],
        animeProvider: "hianime",
        animeProviderPriority: ["kaizoku", "anilight"],
        disabledProviders: ["movy"],
      };
      const store = new MemoryConfigStore(saved);
      const loaded = await ConfigServiceImpl.load(store);
      expect(loaded.getRaw()).toMatchObject({
        provider: "imovies",
        providerPriority: DEFAULT_CONFIG.providerPriority,
        animeProvider: saved.animeProvider,
        animeProviderPriority: saved.animeProviderPriority,
        disabledProviders: saved.disabledProviders,
      });
      expect((await store.load()).providerDefaultsRevision).toBe(
        DEFAULT_CONFIG.providerDefaultsRevision,
      );
      for (const custom of [
        { ...saved, provider: "punkflix" },
        { ...saved, providerPriority: saved.providerPriority.toReversed() },
      ]) {
        const kept = await ConfigServiceImpl.load(new MemoryConfigStore(custom));
        expect(kept.getRaw()).toMatchObject({
          provider: custom.provider,
          providerPriority: custom.providerPriority,
        });
      }
    });

    test("only unchanged revision 23 fallback lists inherit the latest order", async () => {
      const shipped = {
        provider: "vidrock",
        providerPriority: [
          "cineruv",
          "kaizoku-films",
          "imovies",
          "punkflix",
          "movy",
          "vidlink",
          "rivestream",
          "modiplay",
        ],
        animeProvider: "anizone",
        animeProviderPriority: [
          "animegg",
          "anidap",
          "hianime",
          "kaizoku",
          "koianime",
          "kickassanime",
          "anilight",
          "piratexplay",
          "allanime",
          "miruro",
        ],
        providerDefaultsRevision: 23,
      };
      const config = await ConfigServiceImpl.load(new MemoryConfigStore(shipped));
      expect(config.animeProvider).toBe(DEFAULT_CONFIG.animeProvider);
      expect(config.animeProviderPriority).toEqual(DEFAULT_CONFIG.animeProviderPriority);
      expect(config.providerPriority).toEqual(DEFAULT_CONFIG.providerPriority);
      const custom = {
        ...shipped,
        providerPriority: ["movy", "vidrock"],
        animeProviderPriority: ["anidap", "kaizoku"],
        disabledProviders: ["hianime"],
      };
      const kept = await ConfigServiceImpl.load(new MemoryConfigStore(custom));
      expect(kept.providerPriority).toEqual(custom.providerPriority);
      expect(kept.animeProviderPriority).toEqual(custom.animeProviderPriority);
      expect(kept.getRaw().disabledProviders).toEqual(["hianime"]);
    });

    test("untouched defaults from revision 22 move to the sources whose servers keep up", async () => {
      const shipped = {
        provider: "movy",
        providerPriority: [
          "vidrock",
          "punkflix",
          "kaizoku-films",
          "cineruv",
          "vidlink",
          "imovies",
          "rivestream",
          "modiplay",
        ],
        animeProvider: "anilight",
        animeProviderPriority: [
          "anizone",
          "kaizoku",
          "anidap",
          "kickassanime",
          "piratexplay",
          "koianime",
          "hianime",
          "animegg",
          "allanime",
          "miruro",
        ],
        providerDefaultsRevision: 22,
      };
      const store = new MemoryConfigStore(shipped);
      const moved = await ConfigServiceImpl.load(store);
      expect(moved.getRaw()).toMatchObject({
        provider: DEFAULT_CONFIG.provider,
        providerPriority: DEFAULT_CONFIG.providerPriority,
        animeProvider: "aniclover",
        animeProviderPriority: DEFAULT_CONFIG.animeProviderPriority,
      });

      const own = [...shipped.providerPriority].toReversed();
      const kept = await ConfigServiceImpl.load(
        new MemoryConfigStore({ ...shipped, providerPriority: own }),
      );
      expect(kept.getRaw()).toMatchObject({ provider: "movy", providerPriority: own });
    });

    test("revision 9 moves an untouched revision-7 order in both lanes, and only that", async () => {
      const untouched = new MemoryConfigStore({
        provider: "vidlink",
        providerPriority: ["rivestream", "vidrock", "movy", "videasy"],
        animeProvider: "hianime",
        animeProviderPriority: ["animegg", "kickassanime", "miruro", "allanime"],
        providerDefaultsRevision: 7,
      });
      const migrated = await ConfigServiceImpl.load(untouched);
      expect(migrated.providerPriority).toEqual([...DEFAULT_CONFIG.providerPriority]);
      expect(migrated.animeProviderPriority).toEqual([...DEFAULT_CONFIG.animeProviderPriority]);
      expect((await untouched.load()).providerDefaultsRevision).toBe(
        DEFAULT_CONFIG.providerDefaultsRevision,
      );

      // A reordered list is a choice, even when it holds the same providers.
      const chosen = ["vidrock", "rivestream", "movy", "videasy"];
      const custom = new MemoryConfigStore({
        provider: "vidlink",
        providerPriority: chosen,
        animeProvider: "hianime",
        animeProviderPriority: ["miruro", "animegg", "kickassanime", "allanime"],
        providerDefaultsRevision: 7,
      });
      const kept = await ConfigServiceImpl.load(custom);
      expect(kept.providerPriority).toEqual(chosen.filter((id) => id !== "videasy"));
      expect(kept.animeProviderPriority).toEqual(["miruro", "animegg", "kickassanime", "allanime"]);
    });

    test("upgrading the anime defaults retires a revision-6 Videasy selection", async () => {
      const store = new MemoryConfigStore({
        provider: "videasy",
        providerPriority: ["rivestream", "vidlink"],
        animeProvider: "hianime",
        animeProviderPriority: ["kickassanime", "animegg", "allanime", "miruro"],
        providerDefaultsRevision: 6,
      });
      const service = await ConfigServiceImpl.load(store);
      expect(service.provider).toBe(DEFAULT_CONFIG.provider);
      expect(service.providerPriority).toEqual(["rivestream", "vidlink"]);
      expect(service.animeProviderPriority).toEqual(DEFAULT_CONFIG.animeProviderPriority);
      expect((await store.load()).provider).toBe(DEFAULT_CONFIG.provider);
    });

    test("maps a stamped AniDB re-pick at revision 1 to the live default", async () => {
      const store = new MemoryConfigStore({
        animeProvider: "anidb",
        animeProviderPriority: ["anidb"],
        providerDefaultsRevision: 1,
      });
      const service = await ConfigServiceImpl.load(store);

      expect(service.animeProvider).toBe(DEFAULT_CONFIG.animeProvider);
      expect(service.animeProviderPriority).toEqual([]);
    });

    test("moves an un-stamped config on the shipped videasy pair to the current defaults", async () => {
      const store = new MemoryConfigStore({
        provider: "videasy",
        providerPriority: ["rivestream", "vidlink"],
      });
      const service = await ConfigServiceImpl.load(store);

      expect(service.provider).toBe(DEFAULT_CONFIG.provider);
      expect(service.providerPriority).toEqual([...DEFAULT_CONFIG.providerPriority]);
      const persisted = await store.load();
      expect(persisted.provider).toBe(DEFAULT_CONFIG.provider);
      expect(persisted.providerPriority).toEqual([...DEFAULT_CONFIG.providerPriority]);
      expect(persisted.providerDefaultsRevision).toBe(DEFAULT_CONFIG.providerDefaultsRevision);
    });

    test("migrates every pair shape videasy-era defaults shipped", async () => {
      for (const priority of [undefined, ["rivestream", "vidlink"]]) {
        const store = new MemoryConfigStore({
          provider: "videasy",
          ...(priority && { providerPriority: priority }),
        });
        const service = await ConfigServiceImpl.load(store);

        expect(service.provider).toBe(DEFAULT_CONFIG.provider);
        expect(service.providerPriority).toEqual([...DEFAULT_CONFIG.providerPriority]);
      }
    });

    test("migrates a vidking-era provider id as an inherited videasy default", async () => {
      const store = new MemoryConfigStore({
        provider: "vidking",
        providerPriority: ["rivestream", "vidlink"],
      });
      const service = await ConfigServiceImpl.load(store);

      expect(service.provider).toBe(DEFAULT_CONFIG.provider);
      expect(service.providerPriority).toEqual([...DEFAULT_CONFIG.providerPriority]);
    });

    test("leaves a deliberate series provider pick alone but stamps the revision", async () => {
      const store = new MemoryConfigStore({
        provider: "rivestream",
        providerPriority: ["vidlink", "videasy"],
      });
      const service = await ConfigServiceImpl.load(store);

      expect(service.provider).toBe("rivestream");
      expect(service.providerPriority).toEqual(["vidlink"]);
      expect(service.getRaw().providerDefaultsRevision).toBe(
        DEFAULT_CONFIG.providerDefaultsRevision,
      );
    });

    test("strips videasy from a reordered series list it headed", async () => {
      const store = new MemoryConfigStore({
        provider: "videasy",
        providerPriority: ["vidlink", "rivestream"],
      });
      const service = await ConfigServiceImpl.load(store);

      expect(service.provider).toBe(DEFAULT_CONFIG.provider);
      expect(service.providerPriority).toEqual(["vidlink", "rivestream"]);
    });

    test("retires videasy even when a stamped config re-picked it", async () => {
      const store = new MemoryConfigStore({
        provider: "videasy",
        providerPriority: ["rivestream", "vidlink"],
        providerDefaultsRevision: DEFAULT_CONFIG.providerDefaultsRevision,
      });
      await ConfigServiceImpl.load(store);

      const persisted = await store.load();
      expect(persisted.provider).toBe(DEFAULT_CONFIG.provider);
      expect(persisted.providerPriority).toEqual(["rivestream", "vidlink"]);
    });

    test("the lanes migrate independently — one deliberate pick does not shield the other lane", async () => {
      const store = new MemoryConfigStore({
        // Inherited series pair + a deliberate anime pick: only series moves.
        provider: "videasy",
        providerPriority: ["rivestream", "vidlink"],
        animeProvider: "allanime",
        animeProviderPriority: ["allanime", "miruro"],
      });
      const service = await ConfigServiceImpl.load(store);

      expect(service.provider).toBe(DEFAULT_CONFIG.provider);
      expect(service.animeProvider).toBe("allanime");

      const second = new MemoryConfigStore({
        // Deliberate series pick + inherited anime pair: only anime moves.
        provider: "rivestream",
        providerPriority: ["rivestream", "vidlink"],
        animeProvider: "anidb",
        animeProviderPriority: ["anidb"],
      });
      const secondService = await ConfigServiceImpl.load(second);

      expect(secondService.provider).toBe("rivestream");
      expect(secondService.animeProvider).toBe(DEFAULT_CONFIG.animeProvider);
    });

    test("moves a revision-3 VidLink series pair to the current defaults", async () => {
      // Revision 3 shipped VidLink at the lead with Movy unlisted, so it
      // floated behind a dead Videasy. The exact shipped pair is the honest
      // "never touched the lane" signal — a custom list stays put.
      const store = new MemoryConfigStore({
        provider: "vidlink",
        providerPriority: ["rivestream", "vidrock", "videasy"],
        providerDefaultsRevision: 3,
      });
      const service = await ConfigServiceImpl.load(store);

      expect(service.provider).toBe(DEFAULT_CONFIG.provider);
      expect(service.providerPriority).toEqual([...DEFAULT_CONFIG.providerPriority]);
      const persisted = await store.load();
      expect(persisted.providerDefaultsRevision).toBe(DEFAULT_CONFIG.providerDefaultsRevision);
    });

    test("leaves a revision-3 series list the user reordered alone", async () => {
      const store = new MemoryConfigStore({
        provider: "vidlink",
        providerPriority: ["vidrock", "rivestream", "videasy"],
        providerDefaultsRevision: 3,
      });
      const service = await ConfigServiceImpl.load(store);

      expect(service.provider).toBe("vidlink");
      expect(service.providerPriority).toEqual(["vidrock", "rivestream"]);
    });

    test("moves a revision-3 HiAnime anime pair to the current defaults", async () => {
      // Revision 3's tail put a dead anidb.app ahead of AllAnime; revision 4
      // swaps the tail. The shipped pair migrates; anything else stays put.
      const store = new MemoryConfigStore({
        animeProvider: "hianime",
        animeProviderPriority: ["miruro", "kickassanime", "animegg", "anidb", "allanime"],
        providerDefaultsRevision: 3,
      });
      const service = await ConfigServiceImpl.load(store);

      expect(service.animeProvider).toBe(DEFAULT_CONFIG.animeProvider);
      expect(service.animeProviderPriority).toEqual([...DEFAULT_CONFIG.animeProviderPriority]);
    });

    test("moves a revision-4 HiAnime anime pair to the current defaults", async () => {
      // Revision 4 led the rest with Miruro; revision 5 demotes the dead pair
      // (Miruro's pipe removed, AniDB repurposed) behind AllAnime.
      const store = new MemoryConfigStore({
        animeProvider: "hianime",
        animeProviderPriority: ["miruro", "kickassanime", "animegg", "allanime", "anidb"],
        providerDefaultsRevision: 4,
      });
      const service = await ConfigServiceImpl.load(store);

      expect(service.animeProvider).toBe(DEFAULT_CONFIG.animeProvider);
      expect(service.animeProviderPriority).toEqual([...DEFAULT_CONFIG.animeProviderPriority]);
    });
  });
});

describe("youtubeMetadata normalization", () => {
  // The normalizer rebuilds this object from an allow-list, so a key it does not
  // name is not merely ignored — load() drops it and the next save() writes the
  // stripped object back over config.json, destroying what the user typed.
  test("keeps every credential field across a load/save round trip", async () => {
    const store = new MemoryConfigStore({
      // SAFETY: deliberately partial test stub — the test only exercises the members it defines.
      youtubeMetadata: {
        instanceUrl: "https://inv.example",
        cookiesFromBrowser: "firefox",
        extractorArgs: "youtube:player_client=visionos",
        poToken: "visionos.gvs+SECRET",
        sponsorblockRemove: "sponsor",
      },
    });

    const service = await ConfigServiceImpl.load(store);
    expect(service.youtubeMetadata.poToken).toBe("visionos.gvs+SECRET");

    await service.save();
    expect((await store.load()).youtubeMetadata?.poToken).toBe("visionos.gvs+SECRET");
  });

  test("a non-string persisted value is dropped instead of throwing during load", async () => {
    // The schema validates providerRelay only and preserves everything else, so a
    // hand-edited config.json can put a number where a string belongs. `.trim()` on
    // that used to throw inside load(), taking down startup.
    const store = new MemoryConfigStore({
      // SAFETY: deliberately partial test stub — the test only exercises the members it defines.
      youtubeMetadata: { poToken: 42, extractorArgs: { nested: true } } as never,
    });
    const service = await ConfigServiceImpl.load(store);
    expect(service.youtubeMetadata.poToken).toBeUndefined();
    expect(service.youtubeMetadata.extractorArgs).toBeUndefined();
  });

  test("drops a blank PO token rather than persisting an empty string", async () => {
    const store = new MemoryConfigStore({ youtubeMetadata: { poToken: "   " } });
    const service = await ConfigServiceImpl.load(store);
    expect(service.youtubeMetadata.poToken).toBeUndefined();
  });
});

describe("session overrides", () => {
  test("a session override never reaches the persisted config file", async () => {
    const store = new MemoryConfigStore();
    const service = await ConfigServiceImpl.load(store);
    expect(service.zenMode).toBe(false);

    // What `--zen` does at startup (main.ts).
    service.applySessionOverrides({ zenMode: true, minimalMode: true });

    // The session sees it...
    expect(service.zenMode).toBe(true);
    expect(service.minimalMode).toBe(true);
    expect(service.getRaw().zenMode).toBe(true);

    // ...but any save during the session must not bake it in. UpdateService and
    // UsageAnalyticsService both call save() unconditionally on startup, so this is
    // the routine path, not an edge case.
    await service.save();

    const persisted = await store.load();
    expect(persisted.zenMode).toBeFalsy();
    expect(persisted.minimalMode).toBeFalsy();
  });

  test("every session-overridable getter reflects its launch flag", async () => {
    // main.ts applies --offline, --hdr and --quality/--audio/--sub through
    // applySessionOverrides. Each typed getter must read the override, or the flag
    // is parsed and silently dropped by every reader that uses the getter.
    const store = new MemoryConfigStore();
    const service = await ConfigServiceImpl.load(store);
    const overrides = resolveSessionConfigOverrides(
      {
        zen: false,
        minimal: false,
        offline: true,
        hdr: "sdr-only",
        quality: "720p",
        audio: "en",
        subtitle: "none",
      },
      service,
    );
    service.applySessionOverrides(overrides);

    expect(service.offlineMode).toBe(true);
    expect(service.hdrMode).toBe("sdr-only");
    for (const profile of [
      service.animeLanguageProfile,
      service.seriesLanguageProfile,
      service.movieLanguageProfile,
      service.youtubeLanguageProfile,
    ]) {
      expect(profile.quality).toBe("720p");
      expect(profile.audio).toBe("en");
      expect(profile.subtitle).toBe("none");
    }

    await service.save();
    const persisted = await store.load();
    expect(persisted.offlineMode).toBeFalsy();
    expect(persisted.hdrMode ?? "auto").toBe("auto");
  });

  test("editing one language field in Settings never saves the launch flag's other fields", async () => {
    for (const lane of ["anime", "series", "movie", "youtube"] as const) {
      const profileKey = `${lane}LanguageProfile` as const;
      const saved = { audio: "original", subtitle: "en", quality: "720p" };
      const store = new MemoryConfigStore({ [profileKey]: saved });
      const service = await ConfigServiceImpl.load(store);

      // `--audio ja --quality 1080p` for this session.
      service.applySessionOverrides(
        resolveSessionConfigOverrides(
          { zen: false, minimal: false, audio: "ja", quality: "1080p" },
          service,
        ),
      );

      // Settings seeds its draft from the effective config, then the user
      // changes only the subtitle row.
      const draft = service.getRaw();
      const row = languageSettingsRows({} as never).find((r) => r.id === `${lane}Subtitle`);
      if (!row || row.kind !== "enum") throw new Error(`missing ${lane}Subtitle row`);
      const next = row.write(draft, "none");
      await service.update(settingsDraftPatch(next, draft));
      await service.save();

      const persisted = (await store.load())[profileKey];
      expect(persisted).toEqual({ audio: "original", subtitle: "none", quality: "720p" });
      // The launch flag still holds for the rest of the session.
      expect(service[profileKey]).toEqual({ audio: "ja", subtitle: "none", quality: "1080p" });
    }
  });

  test("changing the flagged field itself in Settings persists it and ends that override", async () => {
    const store = new MemoryConfigStore({
      seriesLanguageProfile: { audio: "original", subtitle: "en", quality: "720p" },
    });
    const service = await ConfigServiceImpl.load(store);
    service.applySessionOverrides(
      resolveSessionConfigOverrides(
        { zen: false, minimal: false, audio: "ja", quality: "1080p" },
        service,
      ),
    );
    await service.update({
      seriesLanguageProfile: { ...service.seriesLanguageProfile, audio: "en" },
    });
    await service.save();
    expect((await store.load()).seriesLanguageProfile).toEqual({
      audio: "en",
      subtitle: "en",
      quality: "720p",
    });
    expect(service.seriesLanguageProfile).toEqual({
      audio: "en",
      subtitle: "en",
      quality: "1080p",
    });
  });

  test("an explicit user change during the session wins over the flag", async () => {
    const store = new MemoryConfigStore();
    const service = await ConfigServiceImpl.load(store);

    service.applySessionOverrides({ zenMode: true });
    expect(service.zenMode).toBe(true);

    // Turning it off in /settings must actually turn it off, not be masked by
    // the launch flag, and must persist.
    await service.update({ zenMode: false });
    await service.save();

    expect(service.zenMode).toBe(false);
    expect((await store.load()).zenMode).toBe(false);
  });
});

describe("ConfigServiceImpl untrusted-shape hardening", () => {
  test("wrong-typed provider and priority fields degrade to defaults, not a crash", async () => {
    // config.json is user-editable — a number where a provider id belongs must
    // not crash startup on .trim().
    const service = await ConfigServiceImpl.load(
      // SAFETY: every field is deliberately wrong-typed — the test proves load()
      // degrades each to defaults instead of throwing on poisoned config.json.
      new MemoryConfigStore({
        provider: 42,
        animeProvider: { id: "allanime" },
        youtubeProvider: ["youtube"],
        providerPriority: "vidking,vidlink",
        animeProviderPriority: [42, " allanime ", null],
      } as never),
    );

    expect(service.getRaw().provider).toBe(DEFAULT_CONFIG.provider);
    expect(service.getRaw().animeProvider).toBe(DEFAULT_CONFIG.animeProvider);
    expect(service.getRaw().youtubeProvider).toBe(DEFAULT_CONFIG.youtubeProvider);
    expect(service.getRaw().animeProviderPriority).toEqual(["allanime"]);
  });

  test("wrong-typed language profiles and lists fall back without throwing", async () => {
    const service = await ConfigServiceImpl.load(
      // SAFETY: same wrong-typed fixture pattern as the test above.
      new MemoryConfigStore({
        animeLanguageProfile: "sub",
        seriesLanguageProfile: [1, 2],
        protectedDownloadJobIds: { a: true },
        favoriteSources: "vidlink",
        sync: null,
        titleProviderPreferences: [["tmdb:1", "vidking"]],
      } as never),
    );

    expect(service.getRaw().animeLanguageProfile).toEqual({
      audio: "original",
      subtitle: "none",
      quality: "best",
    });
    expect(service.getRaw().protectedDownloadJobIds).toEqual([]);
    expect(service.getRaw().favoriteSources).toEqual([]);
    expect(service.getRaw().sync).toEqual(DEFAULT_CONFIG.sync);
    expect(service.getRaw().titleProviderPreferences).toEqual({});
  });

  test("an unreadable series priority cannot pin the dead videasy default", async () => {
    // `provider: "videasy"` + a malformed priority used to shield the dead
    // provider pick from migration — the user stayed on an upstream-dead
    // provider forever.
    const service = await ConfigServiceImpl.load(
      new MemoryConfigStore({
        provider: "videasy",
        // SAFETY: a string where an array belongs — proves the unreadable
        // priority cannot shield the dead videasy default from migration.
        providerPriority: "vidlink" as never,
      }),
    );

    expect(service.getRaw().provider).toBe(DEFAULT_CONFIG.provider);
  });

  describe("retired production provider: anidb", () => {
    test("maps an explicit anime selection and strips the id from custom priority", async () => {
      const store = new MemoryConfigStore({
        animeProvider: "anidb",
        animeProviderPriority: ["kickassanime", "anidb", "miruro"],
        providerDefaultsRevision: DEFAULT_CONFIG.providerDefaultsRevision,
      });
      const service = await ConfigServiceImpl.load(store);

      expect(service.animeProvider).toBe(DEFAULT_CONFIG.animeProvider);
      expect(service.animeProviderPriority).toEqual(["kickassanime", "miruro"]);
    });

    test("removes a retired disable entry without disabling hianime", async () => {
      const store = new MemoryConfigStore({
        disabledProviders: ["anidb"],
      });
      const service = await ConfigServiceImpl.load(store);

      expect(service.disabledProviders).toEqual([]);
      expect(service.animeProvider).toBe(DEFAULT_CONFIG.animeProvider);
    });

    test("drops title pins that still point at anidb", async () => {
      const store = new MemoryConfigStore({
        titleProviderPreferences: { "anilist:21": "anidb", "anilist:5114": "allanime" },
      });
      const service = await ConfigServiceImpl.load(store);

      expect(service.titleProviderPreferences).toEqual({ "anilist:5114": "allanime" });
    });

    test("migrates a revision-5 inherited default that still listed anidb at the tail", async () => {
      const store = new MemoryConfigStore({
        animeProvider: "hianime",
        animeProviderPriority: ["kickassanime", "animegg", "allanime", "miruro", "anidb"],
        providerDefaultsRevision: 5,
      });
      const service = await ConfigServiceImpl.load(store);

      expect(service.animeProviderPriority).toEqual(DEFAULT_CONFIG.animeProviderPriority);
      expect((await store.load()).providerDefaultsRevision).toBe(
        DEFAULT_CONFIG.providerDefaultsRevision,
      );
    });

    test("normalizes anidb away on update as well as load", async () => {
      const service = await ConfigServiceImpl.load(new MemoryConfigStore({}));
      await service.update({
        animeProvider: "anidb",
        animeProviderPriority: ["anidb", "allanime"],
      });

      expect(service.animeProvider).toBe(DEFAULT_CONFIG.animeProvider);
      expect(service.animeProviderPriority).toEqual(["allanime"]);
    });
  });
});
