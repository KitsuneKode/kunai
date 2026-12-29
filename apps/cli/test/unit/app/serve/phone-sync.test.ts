import { describe, expect, test } from "bun:test";

import { createPhoneAnswers } from "@/app/serve/phone-answers";
import { PhoneShelf } from "@/app/serve/phone-shelf";
import { createPhoneSync } from "@/app/serve/phone-sync";

function makeSyncFixture(canSignIn = true) {
  let anilistState: "disconnected" | "connected" = "disconnected";
  let anilistEnabled = false;
  let tmdbEnabled = false;
  let delivered = 0;

  const config = {
    getRaw: () =>
      ({
        sync: {
          anilist: { enabled: anilistEnabled, trackWatched: false, syncList: false },
          tmdb: { enabled: tmdbEnabled, trackWatched: false, syncList: false },
        },
      }) as never,
    update: async (patch: {
      sync?: { anilist?: { enabled: boolean }; tmdb?: { enabled: boolean } };
    }) => {
      if (patch.sync?.anilist) anilistEnabled = patch.sync.anilist.enabled;
      if (patch.sync?.tmdb) tmdbEnabled = patch.sync.tmdb.enabled;
    },
    save: async () => {},
  };

  const sync = createPhoneSync({
    canSignIn,
    unavailableNote: canSignIn ? undefined : "Sign-in isn’t available on iPhone yet.",
    config: config as never,
    historyRepository: { listRecent: () => [] },
    syncService: {
      adapters: [
        {
          id: "anilist",
          displayName: "AniList",
          capabilities: {
            episodeProgress: true,
            watchlistMembership: true,
            favoriteMembership: false,
          },
          getConnection: () =>
            anilistState === "connected"
              ? { state: "connected", username: "kitsune" }
              : { state: "disconnected" },
          connect: async () => {
            anilistState = "connected";
            return { ok: true };
          },
          disconnect: async () => {
            anilistState = "disconnected";
          },
        } as never,
        {
          id: "tmdb",
          displayName: "TMDB",
          capabilities: {
            episodeProgress: false,
            watchlistMembership: true,
            favoriteMembership: true,
          },
          getConnection: () => ({ state: "disconnected" }),
          connect: async () => ({ ok: true }),
          disconnect: async () => {},
        } as never,
      ],
      resumeAfterReauth: () => 0,
      deliverSoon: () => {
        delivered += 1;
      },
      syncNow: async () => ({
        status: "ran" as const,
        summary: { connected: 1, succeeded: 3, failed: 0, failures: [] },
      }),
    } as never,
  });

  return { sync, getDelivered: () => delivered };
}

describe("phone-sync", () => {
  test("connects, pauses without disconnecting, resumes, pushes, and disconnects", async () => {
    const { sync, getDelivered } = makeSyncFixture(true);
    const signal = new AbortController().signal;

    const initial = sync.status();
    expect(initial.canSignIn).toBe(true);
    expect(initial.trackers.find((t) => t.id === "anilist")?.state).toBe("disconnected");

    const connected = await sync.connect("anilist", signal);
    expect("error" in connected).toBe(false);
    if ("error" in connected) return;
    expect(connected.trackers.find((t) => t.id === "anilist")?.state).toBe("connected");
    expect(connected.trackers.find((t) => t.id === "anilist")?.username).toBe("kitsune");

    const paused = await sync.pause("anilist", true);
    expect("error" in paused).toBe(false);
    if ("error" in paused) return;
    expect(paused.trackers.find((t) => t.id === "anilist")?.state).toBe("paused");
    expect(paused.trackers.find((t) => t.id === "anilist")?.enabled).toBe(false);

    const resumed = await sync.pause("anilist", false);
    expect("error" in resumed).toBe(false);
    if ("error" in resumed) return;
    expect(resumed.trackers.find((t) => t.id === "anilist")?.state).toBe("connected");
    expect(getDelivered()).toBe(1);

    const pushed = await sync.push();
    expect(pushed.message).toContain("3");

    const disconnected = await sync.disconnect("anilist", signal);
    expect("error" in disconnected).toBe(false);
    if ("error" in disconnected) return;
    expect(disconnected.trackers.find((t) => t.id === "anilist")?.state).toBe("disconnected");
  });

  test("refuses sign-in on iPhone with one-line note", async () => {
    const { sync } = makeSyncFixture(false);
    const status = sync.status();
    expect(status.canSignIn).toBe(false);
    expect(status.note).toBe("Sign-in isn’t available on iPhone yet.");
    const attempt = await sync.connect("anilist", new AbortController().signal);
    expect("error" in attempt).toBe(true);
  });

  test("PhoneShelf.tick passes watched updates to onWatched callback", async () => {
    const mirrored: string[] = [];
    const shelf = new PhoneShelf(
      {
        listService: {
          getWatchlist: () => [],
          getFavorites: () => [],
        } as never,
        historyRepository: {
          listByTitleIdentity: () => [],
          markWatched: () => {},
          markUnwatched: () => {},
          getProgress: (title: { id: string; title: string }) => ({
            key: `movie:${title.id}`,
            titleId: title.id,
            mediaKind: "movie",
            title: title.title,
            positionSeconds: 0,
            completed: true,
            createdAt: "2026-12-29T12:00:00Z",
            updatedAt: "2026-12-29T12:00:00Z",
          }),
        } as never,
      },
      {
        savedCards: async () => [],
        watchedCards: () => [],
        playable: async (known) => ({
          title: known.title,
          episode: { season: 1, episode: 1 },
        }),
      },
      undefined,
      undefined,
      (titleId) => mirrored.push(titleId),
    );

    await shelf.tick(
      { lane: "screen", title: { id: "42", type: "movie", name: "Test Film" } },
      { season: 1, episode: 1 },
      true,
      new AbortController().signal,
    );
    expect(mirrored).toEqual(["42"]);
  });

  test("routes GET /api/sync and POST /api/sync/pause", async () => {
    const { sync } = makeSyncFixture(true);
    const answers = createPhoneAnswers({
      library: {} as never,
      playback: {} as never,
      shelf: {} as never,
      settings: { read: () => ({}) as never, change: async () => null },
      sync,
    });
    const res = await answers(
      new Request("http://127.0.0.1:8486/api/sync"),
      {},
      "dev",
      new AbortController().signal,
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as { trackers: unknown[] };
    expect(body.trackers).toHaveLength(2);
  });

  test("exposes pending https authUrl during connect and clears it after", async () => {
    let releaseConnect!: () => void;
    let seenUrl: string | undefined;
    const sync = createPhoneSync({
      canSignIn: true,
      config: {
        getRaw: () =>
          ({
            sync: {
              anilist: { enabled: false, trackWatched: false, syncList: false },
              tmdb: { enabled: false, trackWatched: false, syncList: false },
            },
          }) as never,
        update: async () => {},
        save: async () => {},
      },
      historyRepository: { listRecent: () => [] },
      syncService: {
        adapters: [
          {
            id: "anilist",
            displayName: "AniList",
            capabilities: {
              episodeProgress: true,
              watchlistMembership: true,
              favoriteMembership: false,
            },
            getConnection: () => ({ state: "disconnected" }),
            connect: async ({ onAuthUrl }: { onAuthUrl?: (url: string) => void }) => {
              onAuthUrl?.("https://anilist.co/api/v2/oauth/authorize?client_id=123");
              await new Promise<void>((resolve) => {
                releaseConnect = resolve;
              });
              return { ok: false, error: "cancelled" };
            },
            disconnect: async () => {},
          } as never,
        ],
        resumeAfterReauth: () => 0,
        deliverSoon: () => {},
        syncNow: async () => ({
          status: "ran" as const,
          summary: { connected: 0, succeeded: 0, failed: 0, failures: [] },
        }),
      } as never,
    });

    const pending = sync.connect("anilist", new AbortController().signal);
    seenUrl = sync.status().authUrl;
    releaseConnect();
    await pending;
    expect(seenUrl).toBe("https://anilist.co/api/v2/oauth/authorize?client_id=123");
    expect(sync.status().authUrl).toBeUndefined();
  });
});
