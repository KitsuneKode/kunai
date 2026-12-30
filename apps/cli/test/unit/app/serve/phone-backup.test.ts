import { describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { createPhoneBackup } from "@/app/serve/phone-backup";
import { createPhoneHandler } from "@/app/serve/phone-server";
import { changeSettings, readSettings } from "@/app/serve/phone-settings";
import type { PhoneSettings } from "@/app/serve/phone-types";
import { ListService } from "@/domain/lists/ListService";
import { QueueService } from "@/domain/queue/QueueService";
import type { SavedFilter } from "@/domain/search/categories";
import { DEFAULT_CONFIG } from "@/services/persistence/ConfigStore";
import { createSavedFiltersStore } from "@/services/persistence/saved-filters";
import {
  HistoryRepository,
  ListRepository,
  openKunaiDatabase,
  QueueRepository,
  runMigrations,
  type HistoryProgress,
  type ListItem,
  type QueueEntry,
} from "@kunai/storage";

import {
  createStubPhoneLibrary,
  createStubPhonePlayback,
  createStubPhoneShelf,
  makeTestListItem,
  makeTestQueueEntry,
  readJsonObject,
  TEST_PHONE_SETTINGS,
} from "./phone-test-fixtures";

type HistoryProgressDraft = { -readonly [K in keyof HistoryProgress]: HistoryProgress[K] };

function makeFakeStore() {
  const watchlist: ListItem[] = [];
  const favorites: ListItem[] = [];
  const history = new Map<string, HistoryProgress>();
  const queue: QueueEntry[] = [];
  const filters: SavedFilter[] = [];
  let settings: PhoneSettings = { ...TEST_PHONE_SETTINGS };

  const historyKey = (
    titleId: string,
    kind: string,
    ep?: { season?: number; episode?: number; absoluteEpisode?: number },
  ) =>
    kind === "movie"
      ? `${kind}:${titleId}`
      : `${kind}:${titleId}:s${ep?.season ?? 1}:e${ep?.episode ?? ep?.absoluteEpisode ?? 1}`;

  const backup = createPhoneBackup({
    now: () => "2026-12-29T12:00:00Z",
    listService: {
      getWatchlist: () => watchlist,
      getFavorites: () => favorites,
      addToWatchlist: (item) => {
        watchlist.push(makeTestListItem({ ...item, listId: "watchlist" }));
      },
      addToFavorites: (item) => {
        favorites.push(makeTestListItem({ ...item, listId: "favorites" }));
      },
    },
    historyRepository: {
      listAllProgress: () => [...history.values()],
      getProgress: (title, ep) => history.get(historyKey(title.id, title.kind, ep)),
      upsertProgress: (input) => {
        const key = historyKey(input.title.id, input.title.kind, input.episode);
        const existing = history.get(key);
        const row: HistoryProgressDraft = {
          key,
          titleId: input.title.id,
          mediaKind: input.title.kind,
          title: input.title.title,
          season: input.episode?.season,
          episode: input.episode?.episode,
          absoluteEpisode: input.episode?.absoluteEpisode,
          positionSeconds: input.positionSeconds,
          durationSeconds: input.durationSeconds,
          watchedSeconds: input.watchedSeconds ?? existing?.watchedSeconds ?? 0,
          completed: input.completed ?? false,
          createdAt: existing?.createdAt ?? "2026-12-29T12:00:00Z",
          updatedAt: input.updatedAt ?? "2026-12-29T12:00:00Z",
          externalIds: input.title.externalIds,
          posterUrl: input.posterUrl,
        };
        if (input.completedAt) row.completedAt = input.completedAt;
        if (input.lastWatchedAt) row.lastWatchedAt = input.lastWatchedAt;
        history.set(key, row);
      },
    },
    queueService: {
      getUnplayed: () => queue,
      enqueueMediaItem: (item) => {
        const entry = makeTestQueueEntry({
          id: `q-${queue.length + 1}`,
          titleId: item.titleId,
          mediaKind: item.mediaKind,
          contentType: item.contentType,
          title: item.title,
          season: item.season,
          episode: item.episode,
          externalIds: item.externalIds,
        });
        queue.push(entry);
        return entry;
      },
    },
    savedFilters: {
      list: () => filters,
      add: (entry) => {
        const item: SavedFilter = {
          id: entry.id ?? `f-${filters.length + 1}`,
          name: entry.name,
          query: entry.query,
          lane: entry.lane,
          createdAt: entry.createdAt ?? "2026-12-29T12:00:00Z",
        };
        filters.push(item);
        return item;
      },
      flush: async () => {},
    },
    settings: {
      read: () => settings,
      change: async (patch) => {
        settings = { ...settings, ...patch };
        return settings;
      },
    },
  });

  return { backup, watchlist, favorites, history, queue, filters, getSettings: () => settings };
}

describe("phone-backup", () => {
  test("exports without keys, tokens, installId, or analytics", () => {
    const a = makeFakeStore();
    a.watchlist.push(makeTestListItem({ titleId: "100", mediaKind: "movie", title: "Dune" }));
    const exported = a.backup.exportLibrary();
    const json = JSON.stringify(exported);
    expect(json).not.toContain("installId");
    expect(json).not.toContain("ApiKey");
    expect(json).not.toContain("token");
    expect(json).not.toContain("analytics");
    expect(json).not.toContain("stremioAddons");
    expect(exported.version).toBe(1);
    expect(exported.watchlist).toHaveLength(1);
  });

  test("preview counts additions without mutating, import merges, keeps later resume, and ignores secrets/analytics", async () => {
    const target = makeFakeStore();
    // Existing item that must never be deleted
    target.watchlist.push(
      makeTestListItem({ titleId: "keep", mediaKind: "movie", title: "Keep Me" }),
    );
    // Existing history row at 120s
    target.history.set("movie:500", {
      key: "movie:500",
      titleId: "500",
      mediaKind: "movie",
      title: "Arrival",
      positionSeconds: 120,
      durationSeconds: 6000,
      watchedSeconds: 120,
      completed: false,
      lastWatchedAt: "2026-12-28T10:00:00Z",
      createdAt: "2026-12-28T10:00:00Z",
      updatedAt: "2026-12-28T10:00:00Z",
    });

    const incoming = {
      version: 1,
      installId: "should-be-ignored",
      analytics: true,
      watchlist: [{ titleId: "999", mediaKind: "movie", title: "New Film" }],
      favorites: [{ titleId: "999", mediaKind: "movie", title: "New Film" }],
      history: [
        {
          titleId: "500",
          mediaKind: "movie",
          title: "Arrival",
          positionSeconds: 950,
          durationSeconds: 6000,
          watchedSeconds: 950,
          completed: false,
          createdAt: "2026-12-29T01:00:00Z",
          updatedAt: "2026-12-29T01:00:00Z",
        },
      ],
      upNext: [
        { titleId: "777", mediaKind: "series", title: "Queued Show", season: 1, episode: 2 },
      ],
      savedFilters: [{ id: "sf1", name: "Sci-Fi", query: "genre:sci-fi", lane: "screen" }],
      settings: {
        movieQuality: "1080p",
        analyticsEnabled: true,
        tmdbApiKey: "secret-key",
        relayToken: "secret-token",
        stremioAddons: [{ url: "https://addon.example/SECRET/manifest.json" }],
      },
    };

    const preview = target.backup.preview(incoming);
    expect("error" in preview).toBe(false);
    if ("error" in preview) return;
    expect(preview.watchlist).toBe(1);
    expect(preview.favorites).toBe(1);
    expect(preview.history).toBe(1);
    expect(preview.upNext).toBe(1);
    expect(preview.savedFilters).toBe(1);
    expect(preview.settings).toBe(1);
    expect(preview.ignoredFields).toEqual(
      expect.arrayContaining([
        "installId",
        "analytics",
        "analyticsEnabled",
        "tmdbApiKey",
        "relayToken",
        "stremioAddons",
      ]),
    );
    // Preview must not mutate!
    expect(target.watchlist).toHaveLength(1);
    expect(target.history.get("movie:500")?.positionSeconds).toBe(120);

    const imported = await target.backup.importLibrary(incoming);
    expect("error" in imported).toBe(false);
    // Existing item preserved
    expect(target.watchlist.some((item) => item.titleId === "keep")).toBe(true);
    expect(target.watchlist.some((item) => item.titleId === "999")).toBe(true);
    // Later resume point kept
    expect(target.history.get("movie:500")?.positionSeconds).toBe(950);
    // Safe setting applied, forbidden settings never stored
    expect(target.getSettings().movieQuality).toBe("1080p");
    expect(Object.keys(target.getSettings())).not.toContain("analyticsEnabled");
    expect(Object.keys(target.getSettings())).not.toContain("tmdbApiKey");

    // Older resume point must NOT move progress backwards
    const regressed = await target.backup.importLibrary({
      version: 1,
      history: [
        {
          titleId: "500",
          mediaKind: "movie",
          title: "Arrival",
          positionSeconds: 30,
          durationSeconds: 6000,
          watchedSeconds: 30,
          completed: false,
        },
      ],
    });
    expect("error" in regressed).toBe(false);
    expect(target.history.get("movie:500")?.positionSeconds).toBe(950);
  });

  test("preview and import skip YouTube items and report skippedYoutube instead of coercing to series", async () => {
    const target = makeFakeStore();
    const incoming = {
      version: 1,
      watchlist: [{ titleId: "yt1", mediaKind: "video", title: "Clip" }],
      history: [
        {
          titleId: "youtube:abc",
          mediaKind: "video",
          title: "Video",
          positionSeconds: 45,
          completed: false,
          externalIds: { youtubeId: "abc" },
        },
        {
          titleId: "438631",
          mediaKind: "movie",
          title: "Dune",
          positionSeconds: 120,
          completed: false,
        },
      ],
    };
    const preview = target.backup.preview(incoming);
    expect("error" in preview).toBe(false);
    if ("error" in preview) return;
    expect(preview.watchlist).toBe(0);
    expect(preview.history).toBe(1);
    expect(preview.skippedYoutube).toBe(2);

    const imported = await target.backup.importLibrary(incoming);
    expect("error" in imported).toBe(false);
    if ("error" in imported) return;
    expect(imported.added.history).toBe(1);
    expect(imported.added.skippedYoutube).toBe(2);
    expect(target.history.has("series:youtube:abc")).toBe(false);
  });

  test("server keeps 8KB limit on ordinary POSTs but allows larger backup imports", async () => {
    const store = makeFakeStore();
    const handler = createPhoneHandler({
      gate: {
        deviceOf: () => "dev",
        pair: () => ({ ok: false, reason: "wrong", triesLeft: 4 }),
        cookie: () => "",
        secret: "s",
        code: "123456",
        pairedCount: () => 0,
      },
      hosts: new Set(["127.0.0.1:8486"]),
      library: createStubPhoneLibrary(),
      playback: createStubPhonePlayback(),
      shelf: createStubPhoneShelf(),
      backup: store.backup,
      settings: { read: () => TEST_PHONE_SETTINGS, change: async () => null },
      closing: new AbortController().signal,
    });

    const bigOther = new Request("http://127.0.0.1:8486/api/settings", {
      method: "POST",
      headers: {
        host: "127.0.0.1:8486",
        origin: "http://127.0.0.1:8486",
        "content-length": "10000",
      },
      body: JSON.stringify({ pad: "x".repeat(10_000) }),
    });
    expect((await handler(bigOther, "127.0.0.1")).status).toBe(413);

    const bigImportBody = JSON.stringify({
      version: 1,
      watchlist: Array.from({ length: 200 }, (_, i) => ({
        titleId: String(i),
        mediaKind: "movie",
        title: `Movie ${i}`,
      })),
    });
    expect(bigImportBody.length).toBeGreaterThan(8_192);
    const bigImport = new Request("http://127.0.0.1:8486/api/library/import/preview", {
      method: "POST",
      headers: {
        host: "127.0.0.1:8486",
        origin: "http://127.0.0.1:8486",
        "content-type": "application/json",
        "content-length": String(bigImportBody.length),
      },
      body: bigImportBody,
    });
    const res = await handler(bigImport, "127.0.0.1");
    expect(res.status).toBe(200);
    const json = await readJsonObject(res);
    expect(json.watchlist).toBe(200);
  });

  test("refuses unrelated or unversioned files plainly and skips invalid savedFilters", async () => {
    const tempDir = mkdtempSync(join(tmpdir(), "kunai-backup-real-"));
    const db = openKunaiDatabase(":memory:");
    try {
      runMigrations(db, "data");
      const listService = new ListService(new ListRepository(db));
      const historyRepository = new HistoryRepository(db);
      const queueService = new QueueService(new QueueRepository(db), "s-real");
      const savedFilters = createSavedFiltersStore(() => join(tempDir, "saved-filters.json"));
      let raw = structuredClone(DEFAULT_CONFIG);
      const config = {
        getRaw: () => raw,
        update: async (partial: Partial<typeof raw>) => {
          raw = { ...raw, ...partial };
        },
        save: async () => {},
      };
      const backup = createPhoneBackup({
        now: () => "2026-12-29T12:00:00Z",
        listService,
        historyRepository,
        queueService,
        savedFilters,
        settings: {
          read: () => readSettings(config),
          change: (body) => changeSettings(config, body),
        },
        runTransaction: (work) => db.transaction(work)(),
      });

      // Unversioned package.json / unrelated objects are refused.
      expect(backup.preview({ name: "my-package" })).toEqual({
        error: "That file is not a Kunai library backup.",
      });
      expect(await backup.importLibrary({ name: "my-package", version: "1.0.0" })).toEqual({
        error: "That file is not a Kunai library backup.",
      });
      expect(backup.preview({ version: 1, name: "not-a-backup" })).toEqual({
        error: "That file is not a Kunai library backup.",
      });
      expect(backup.preview({ version: 99, watchlist: [] })).toEqual({
        error: "This backup format version is not supported.",
      });

      // Invalid savedFilters are rejected before persisting while valid ones succeed.
      const mixedFilters = {
        version: 1,
        savedFilters: [
          { id: "bad-sf", name: "   ", query: "not a valid filter!!!", lane: "screen" },
          { id: "bad-query", name: "Okay Name", query: "not a valid filter!!!", lane: "screen" },
          { id: "good-sf", name: "Sci-Fi", query: "genre:sci-fi", lane: "screen" },
        ],
      };
      const preview = backup.preview(mixedFilters);
      expect("error" in preview).toBe(false);
      if ("error" in preview) return;
      expect(preview.savedFilters).toBe(1);
      expect(preview.skippedFilters).toBe(2);

      const imported = await backup.importLibrary(mixedFilters);
      expect("error" in imported).toBe(false);
      if ("error" in imported) return;
      expect(imported.added.savedFilters).toBe(1);
      expect(imported.added.skippedFilters).toBe(2);
      expect(savedFilters.list().map((entry) => entry.id)).toEqual(["good-sf"]);
    } finally {
      db.close();
      rmSync(tempDir, { recursive: true, force: true });
    }
  });

  test("one invalid setting does not drop valid settings and reports skippedSettings with real changeSettings", async () => {
    const tempDir = mkdtempSync(join(tmpdir(), "kunai-backup-settings-"));
    const db = openKunaiDatabase(":memory:");
    try {
      runMigrations(db, "data");
      const listService = new ListService(new ListRepository(db));
      const historyRepository = new HistoryRepository(db);
      const queueService = new QueueService(new QueueRepository(db), "s-settings");
      const savedFilters = createSavedFiltersStore(() => join(tempDir, "saved-filters.json"));
      let raw = structuredClone(DEFAULT_CONFIG);
      const config = {
        getRaw: () => raw,
        update: async (partial: Partial<typeof raw>) => {
          raw = { ...raw, ...partial };
        },
        save: async () => {},
      };
      const backup = createPhoneBackup({
        now: () => "2026-12-29T12:00:00Z",
        listService,
        historyRepository,
        queueService,
        savedFilters,
        settings: {
          read: () => readSettings(config),
          change: (body) => changeSettings(config, body),
        },
        runTransaction: (work) => db.transaction(work)(),
      });

      const payload = {
        version: 1,
        watchlist: [{ titleId: "101", mediaKind: "movie", title: "Dune" }],
        settings: { movieQuality: "1080p", movieSubtitles: "english" },
      };
      const preview = backup.preview(payload);
      expect("error" in preview).toBe(false);
      if ("error" in preview) return;
      expect(preview.settings).toBe(1);
      expect(preview.skippedSettings).toEqual(["movieSubtitles"]);

      const imported = await backup.importLibrary(payload);
      expect("error" in imported).toBe(false);
      if ("error" in imported) return;
      expect(imported.added.settings).toBe(1);
      expect(imported.added.skippedSettings).toEqual(["movieSubtitles"]);
      expect(readSettings(config).movieQuality).toBe("1080p");
      expect(readSettings(config).movieSubtitles).toBe(
        DEFAULT_CONFIG.movieLanguageProfile.subtitle,
      );
    } finally {
      db.close();
      rmSync(tempDir, { recursive: true, force: true });
    }
  });

  test("undoes SQLite and savedFilters writes when flush or settings write fails on real SQLite", async () => {
    const tempDir = mkdtempSync(join(tmpdir(), "kunai-backup-atomic-"));
    const db = openKunaiDatabase(":memory:");
    try {
      runMigrations(db, "data");
      const listService = new ListService(new ListRepository(db));
      const historyRepository = new HistoryRepository(db);
      const queueService = new QueueService(new QueueRepository(db), "s-atomic");
      listService.addToWatchlist({ titleId: "existing", mediaKind: "movie", title: "Existing" });
      historyRepository.upsertProgress({
        title: { id: "500", kind: "movie", title: "Arrival" },
        positionSeconds: 120,
        durationSeconds: 6000,
        watchedSeconds: 120,
        completed: false,
      });

      const realFilters = createSavedFiltersStore(() => join(tempDir, "saved-filters.json"));
      let failFlush = true;
      let failSettings = false;
      let raw = structuredClone(DEFAULT_CONFIG);
      const config = {
        getRaw: () => raw,
        update: async (partial: Partial<typeof raw>) => {
          raw = { ...raw, ...partial };
        },
        save: async () => {
          if (failSettings) throw new Error("ENOSPC: config save failed");
        },
      };

      const backup = createPhoneBackup({
        now: () => "2026-12-29T12:00:00Z",
        listService,
        historyRepository,
        queueService,
        savedFilters: {
          list: () => realFilters.list(),
          add: (entry) => realFilters.add(entry),
          remove: (id) => realFilters.remove(id),
          restore: (entry, index) => realFilters.restore(entry, index),
          flush: async () => {
            if (failFlush) throw new Error("ENOSPC: no space left");
            await realFilters.flush();
          },
        },
        settings: {
          read: () => readSettings(config),
          change: (body) => changeSettings(config, body),
        },
        runTransaction: (work) => db.transaction(work)(),
      });

      const payload = {
        version: 1,
        watchlist: [{ titleId: "new-1", mediaKind: "movie", title: "New Film" }],
        favorites: [{ titleId: "new-1", mediaKind: "movie", title: "New Film" }],
        history: [
          {
            titleId: "500",
            mediaKind: "movie",
            title: "Arrival",
            positionSeconds: 900,
            durationSeconds: 6000,
            watchedSeconds: 900,
            completed: false,
          },
          {
            titleId: "600",
            mediaKind: "movie",
            title: "Brand New",
            positionSeconds: 200,
            durationSeconds: 5000,
            watchedSeconds: 200,
            completed: false,
          },
        ],
        upNext: [{ titleId: "700", mediaKind: "series", title: "Queued", season: 1, episode: 1 }],
        savedFilters: [{ id: "sf-atomic", name: "Sci-Fi", query: "genre:sci-fi", lane: "screen" }],
        settings: { movieQuality: "1080p" },
      };

      // Case 1: savedFilters.flush() throws -> SQLite and savedFilters are rolled back.
      await expect(backup.importLibrary(payload)).rejects.toThrow("ENOSPC");
      expect(listService.getWatchlist().map((item) => item.titleId)).toEqual(["existing"]);
      expect(listService.getFavorites()).toHaveLength(0);
      expect(
        historyRepository.getProgress({ id: "500", kind: "movie", title: "Arrival" })
          ?.positionSeconds,
      ).toBe(120);
      expect(
        historyRepository.getProgress({ id: "600", kind: "movie", title: "Brand New" }),
      ).toBeUndefined();
      expect(queueService.getUnplayed()).toHaveLength(0);
      expect(realFilters.list()).toHaveLength(0);
      expect(readSettings(config).movieQuality).toBe("best");

      // Case 2: savedFilters succeeds, then settings.save() throws -> both savedFilters and SQLite roll back.
      failFlush = false;
      failSettings = true;
      await expect(backup.importLibrary(payload)).rejects.toThrow("ENOSPC");
      expect(listService.getWatchlist().map((item) => item.titleId)).toEqual(["existing"]);
      expect(listService.getFavorites()).toHaveLength(0);
      expect(
        historyRepository.getProgress({ id: "500", kind: "movie", title: "Arrival" })
          ?.positionSeconds,
      ).toBe(120);
      expect(
        historyRepository.getProgress({ id: "600", kind: "movie", title: "Brand New" }),
      ).toBeUndefined();
      expect(queueService.getUnplayed()).toHaveLength(0);
      expect(realFilters.list()).toHaveLength(0);
      expect(readSettings(config).movieQuality).toBe("best");
    } finally {
      db.close();
      rmSync(tempDir, { recursive: true, force: true });
    }
  });
});
