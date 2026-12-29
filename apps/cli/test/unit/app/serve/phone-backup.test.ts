import { describe, expect, test } from "bun:test";

import { createPhoneBackup } from "@/app/serve/phone-backup";
import { createPhoneHandler } from "@/app/serve/phone-server";
import type { PhoneSettings } from "@/app/serve/phone-types";
import type { SavedFilter } from "@/domain/search/categories";
import type { HistoryProgress, ListItem, QueueEntry } from "@kunai/storage";

const DEFAULT_SETTINGS: PhoneSettings = {
  movieSubtitles: "en",
  seriesSubtitles: "en",
  animeSubtitles: "en",
  movieAudio: "original",
  seriesAudio: "original",
  animeAudio: "original",
  movieQuality: "best",
  seriesQuality: "best",
  animeQuality: "best",
  animeTitlePreference: "english",
  autoNext: true,
  skipIntro: true,
  skipRecap: false,
  skipCredits: false,
  skipFillerEpisodes: false,
  skipRecapEpisodes: false,
};

function makeFakeStore() {
  const watchlist: ListItem[] = [];
  const favorites: ListItem[] = [];
  const history = new Map<string, HistoryProgress>();
  const queue: QueueEntry[] = [];
  const filters: SavedFilter[] = [];
  let settings: PhoneSettings = { ...DEFAULT_SETTINGS };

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
        watchlist.push({
          ...item,
          list: "watchlist",
          createdAt: "2026-12-29T12:00:00Z",
          updatedAt: "2026-12-29T12:00:00Z",
        } as unknown as ListItem);
      },
      addToFavorites: (item) => {
        favorites.push({
          ...item,
          list: "favorites",
          createdAt: "2026-12-29T12:00:00Z",
          updatedAt: "2026-12-29T12:00:00Z",
        } as unknown as ListItem);
      },
    },
    historyRepository: {
      listAllProgress: () => [...history.values()],
      getProgress: (title, ep) => history.get(historyKey(title.id, title.kind, ep)),
      upsertProgress: (input) => {
        const key = historyKey(input.title.id, input.title.kind, input.episode);
        const existing = history.get(key);
        history.set(key, {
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
          ...(input.completedAt ? { completedAt: input.completedAt } : {}),
          ...(input.lastWatchedAt ? { lastWatchedAt: input.lastWatchedAt } : {}),
          createdAt: existing?.createdAt ?? "2026-12-29T12:00:00Z",
          updatedAt: input.updatedAt ?? "2026-12-29T12:00:00Z",
          externalIds: input.title.externalIds,
          posterUrl: input.posterUrl,
        });
      },
    },
    queueService: {
      getUnplayed: () => queue,
      enqueueMediaItem: (item: Record<string, unknown>) => {
        queue.push({
          id: `q-${queue.length + 1}`,
          titleId: item.titleId,
          mediaKind: item.mediaKind,
          contentType: item.contentType,
          title: item.title,
          season: item.season,
          episode: item.episode,
          externalIds: item.externalIds,
        } as unknown as QueueEntry);
        return queue[queue.length - 1]!;
      },
    } as never,
    savedFilters: {
      list: () => filters,
      add: (entry: {
        id?: string;
        name: string;
        query: string;
        lane: "screen" | "anime";
        createdAt?: string;
      }) => {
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
    } as never,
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
    a.watchlist.push({
      titleId: "100",
      mediaKind: "movie",
      title: "Dune",
    } as ListItem);
    const exported = a.backup.exportLibrary();
    const json = JSON.stringify(exported);
    expect(json).not.toContain("installId");
    expect(json).not.toContain("ApiKey");
    expect(json).not.toContain("token");
    expect(json).not.toContain("analytics");
    expect(exported.version).toBe(1);
    expect(exported.watchlist).toHaveLength(1);
  });

  test("preview counts additions without mutating, import merges, keeps later resume, and ignores secrets/analytics", async () => {
    const target = makeFakeStore();
    // Existing item that must never be deleted
    target.watchlist.push({ titleId: "keep", mediaKind: "movie", title: "Keep Me" } as ListItem);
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
    expect("analyticsEnabled" in (target.getSettings() as Record<string, unknown>)).toBe(false);
    expect("tmdbApiKey" in (target.getSettings() as Record<string, unknown>)).toBe(false);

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
      library: {} as never,
      playback: { media: async () => new Response("no", { status: 404 }) } as never,
      shelf: {} as never,
      backup: store.backup,
      settings: { read: () => DEFAULT_SETTINGS, change: async () => null },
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
    const json = (await res.json()) as { watchlist: number };
    expect(json.watchlist).toBe(200);
  });
});
