import { describe, expect, test } from "bun:test";

import { createPhoneAnswers } from "@/app/serve/phone-answers";
import { createPhoneGate } from "@/app/serve/phone-gate";
import { createPhoneHandler } from "@/app/serve/phone-server";
import { PhoneShelf } from "@/app/serve/phone-shelf";
import { createPhoneSync, REMOTE_ACCOUNTS_NOTE, type PhoneSyncDeps } from "@/app/serve/phone-sync";
import { DEFAULT_CONFIG } from "@/services/persistence/ConfigStore";
import { TmdbAdapter } from "@/services/sync/TmdbAdapter";

import {
  createStubPhoneAnswersDeps,
  createStubPhoneLibrary,
  createStubPhonePlayback,
  createStubPhoneShelf,
  readJsonObject,
  TEST_PHONE_SETTINGS,
} from "./phone-test-fixtures";

type RawConfig = ReturnType<PhoneSyncDeps["config"]["getRaw"]>;

function makeSyncFixture(canSignIn = true, pending = 0) {
  let anilistState: "disconnected" | "connected" = "disconnected";
  let raw: RawConfig = {
    ...structuredClone(DEFAULT_CONFIG),
    sync: {
      ...structuredClone(DEFAULT_CONFIG.sync),
      anilist: { enabled: false, trackWatched: false, syncList: false },
      tmdb: { enabled: false, trackWatched: false, syncList: false },
    },
  };
  let delivered = 0;

  const config: PhoneSyncDeps["config"] = {
    getRaw: () => raw,
    update: async (patch) => {
      raw = { ...raw, ...patch };
    },
    save: async () => {},
  };

  const sync = createPhoneSync({
    canSignIn,
    unavailableNote: canSignIn ? undefined : "Sign-in isn’t available on iPhone yet.",
    config,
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
            pullLists: false,
            rating: false,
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
        },
        {
          id: "tmdb",
          displayName: "TMDB",
          capabilities: {
            episodeProgress: false,
            watchlistMembership: true,
            favoriteMembership: true,
            pullLists: false,
            rating: false,
          },
          getConnection: () => ({ state: "disconnected" }),
          connect: async () => ({ ok: true }),
          disconnect: async () => {},
        },
      ],
      resumeAfterReauth: () => 0,
      getStatus: () => ({
        connected: anilistState === "connected" ? 1 : 0,
        pending,
        needsReauth: 0,
        deadLettered: 0,
        health: "ok",
      }),
      deliverSoon: () => {
        delivered += 1;
      },
      syncNow: async () => ({
        status: "completed" as const,
        enqueued: 0,
        summary: {
          connected: 1,
          claimed: 3,
          succeeded: 3,
          skipped: 0,
          failed: 0,
          retrying: 0,
          needsReauth: 0,
          deadLettered: 0,
          released: 0,
          superseded: 0,
          deferred: 0,
          pending: 0,
          failures: [],
        },
      }),
    },
  });

  return { sync, getDelivered: () => delivered };
}

describe("phone-sync", () => {
  test("connects, pauses without disconnecting, resumes, pushes, and disconnects", async () => {
    const { sync, getDelivered } = makeSyncFixture(true);
    const signal = new AbortController().signal;

    const initial = sync.status();
    expect(initial.canSignIn).toBe(true);
    expect(initial.pending).toBe(0);
    expect(initial.trackers.find((t) => t.id === "anilist")?.state).toBe("disconnected");

    const waiting = makeSyncFixture(true, 3).sync.status();
    expect(waiting.pending).toBe(3);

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
          addToWatchlist: () => {
            throw new Error("unused");
          },
          removeFromWatchlist: () => false,
          getFavorites: () => [],
          addToFavorites: () => {
            throw new Error("unused");
          },
          removeFromFavorites: () => false,
        },
        historyRepository: {
          listByTitleIdentity: () => [],
          markWatched: () => {},
          markUnwatched: () => {},
          deleteTitle: () => 0,
          clear: () => {},
          getProgress: (title) => ({
            key: `movie:${title.id}`,
            titleId: title.id,
            mediaKind: "movie",
            title: title.title,
            positionSeconds: 0,
            completed: true,
            createdAt: "2026-12-29T12:00:00Z",
            updatedAt: "2026-12-29T12:00:00Z",
          }),
        },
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
    const answers = createPhoneAnswers(createStubPhoneAnswersDeps({ sync }));
    const res = await answers(
      new Request("http://127.0.0.1:8486/api/sync"),
      {},
      "dev",
      new AbortController().signal,
    );
    expect(res.status).toBe(200);
    const body = await readJsonObject(res);
    expect(Array.isArray(body.trackers) ? body.trackers : []).toHaveLength(2);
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

  test("real TmdbAdapter exposes its https authUrl through createPhoneSync during connect", async () => {
    let resolveSessionPoll!: () => void;
    let sessionPollStarted!: () => void;
    const pollStarted = new Promise<void>((resolve) => {
      sessionPollStarted = resolve;
    });
    const tmdb = new TmdbAdapter(
      {
        load: async () => ({}),
        patchTmdb: async () => {},
      },
      "test-api-key",
      async (input) => {
        const url = String(input);
        if (url.includes("/authentication/token/new")) {
          return Response.json({ success: true, request_token: "req-token-42" });
        }
        if (url.includes("/authentication/session/new")) {
          sessionPollStarted();
          await new Promise<void>((resolve) => {
            resolveSessionPoll = resolve;
          });
          return Response.json({ success: true, session_id: "sess-42" });
        }
        if (url.includes("/account")) {
          return Response.json({ id: 99, username: "alice" });
        }
        return new Response("not found", { status: 404 });
      },
    );
    let raw: RawConfig = structuredClone(DEFAULT_CONFIG);
    const sync = createPhoneSync({
      canSignIn: true,
      config: {
        getRaw: () => raw,
        update: async (patch) => {
          raw = { ...raw, ...patch };
        },
        save: async () => {},
      },
      historyRepository: { listRecent: () => [] },
      syncService: {
        adapters: [tmdb],
        resumeAfterReauth: () => 0,
        deliverSoon: () => {},
        syncNow: async () => ({
          status: "completed" as const,
          enqueued: 0,
          summary: {
            connected: 0,
            claimed: 0,
            succeeded: 0,
            skipped: 0,
            failed: 0,
            retrying: 0,
            needsReauth: 0,
            deadLettered: 0,
            released: 0,
            superseded: 0,
            deferred: 0,
            pending: 0,
            failures: [],
          },
        }),
      },
    });

    const controller = new AbortController();
    const connecting = sync.connect("tmdb", controller.signal);
    await pollStarted;
    expect(sync.status().authUrl).toBe("https://www.themoviedb.org/authenticate/req-token-42");
    // A remote Wi-Fi status read must not receive the host's pending authUrl.
    expect(sync.status(undefined, { local: false }).authUrl).toBeUndefined();
    resolveSessionPoll();
    const result = await connecting;
    expect("error" in result).toBe(false);
    expect(sync.status().authUrl).toBeUndefined();
  });

  test("refuses account connect and disconnect for paired Wi-Fi peers while allowing loopback", async () => {
    const HOST = "192.168.1.20:8486";
    const gate = createPhoneGate({ port: () => 8486 });
    let anilistConnected = true;
    let connectCalls = 0;
    let disconnectCalls = 0;
    let raw: RawConfig = {
      ...structuredClone(DEFAULT_CONFIG),
      sync: {
        ...structuredClone(DEFAULT_CONFIG.sync),
        anilist: { enabled: true, trackWatched: true, syncList: true },
        tmdb: { enabled: false, trackWatched: false, syncList: false },
      },
    };
    const sync = createPhoneSync({
      canSignIn: true,
      config: {
        getRaw: () => raw,
        update: async (patch) => {
          raw = { ...raw, ...patch };
        },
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
              favoriteMembership: true,
              pullLists: false,
              rating: false,
            },
            getConnection: () =>
              anilistConnected
                ? { state: "connected", username: "hostuser" }
                : { state: "disconnected" },
            connect: async () => {
              connectCalls += 1;
              anilistConnected = true;
              return { ok: true };
            },
            disconnect: async () => {
              disconnectCalls += 1;
              anilistConnected = false;
            },
          },
        ],
        resumeAfterReauth: () => 0,
        deliverSoon: () => {},
        syncNow: async () => ({
          status: "completed" as const,
          enqueued: 0,
          summary: {
            connected: 1,
            claimed: 0,
            succeeded: 0,
            skipped: 0,
            failed: 0,
            retrying: 0,
            needsReauth: 0,
            deadLettered: 0,
            released: 0,
            superseded: 0,
            deferred: 0,
            pending: 0,
            failures: [],
          },
        }),
      },
    });
    const handle = createPhoneHandler({
      gate,
      hosts: new Set([HOST, "127.0.0.1:8486"]),
      closing: new AbortController().signal,
      library: createStubPhoneLibrary(),
      playback: createStubPhonePlayback(),
      shelf: createStubPhoneShelf(),
      settings: { read: () => TEST_PHONE_SETTINGS, change: async () => TEST_PHONE_SETTINGS },
      sync,
    });

    const send = async (
      peer: string,
      host: string,
      path: string,
      cookie: string,
      body?: Record<string, string | boolean>,
    ) =>
      handle(
        new Request(`http://${host}${path}`, {
          method: body ? "POST" : "GET",
          headers: { host, origin: `http://${host}`, cookie },
          body: body ? JSON.stringify(body) : undefined,
        }),
        peer,
      );

    const wifiPair = await send("192.168.1.31", HOST, "/api/pair", "", { secret: gate.secret });
    const wifiCookie = wifiPair.headers.get("set-cookie")?.split(";")[0] ?? "";

    const wifiStatus = await readJsonObject(
      await send("192.168.1.31", HOST, "/api/sync", wifiCookie),
    );
    expect(wifiStatus.canSignIn).toBe(false);
    expect(wifiStatus.canDisconnect).toBe(false);
    expect(wifiStatus.note).toBe(REMOTE_ACCOUNTS_NOTE);

    const wifiConnect = await send("192.168.1.31", HOST, "/api/sync/connect", wifiCookie, {
      id: "anilist",
    });
    expect(wifiConnect.status).toBe(403);
    expect(await readJsonObject(wifiConnect)).toEqual({ error: REMOTE_ACCOUNTS_NOTE });

    const wifiDisconnect = await send("192.168.1.31", HOST, "/api/sync/disconnect", wifiCookie, {
      id: "anilist",
      confirm: true,
    });
    expect(wifiDisconnect.status).toBe(403);
    expect(await readJsonObject(wifiDisconnect)).toEqual({ error: REMOTE_ACCOUNTS_NOTE });
    expect(connectCalls).toBe(0);
    expect(disconnectCalls).toBe(0);
    expect(anilistConnected).toBe(true);

    // Pausing from Wi-Fi keeps the remote restriction note on the returned state.
    const wifiPause = await readJsonObject(
      await send("192.168.1.31", HOST, "/api/sync/pause", wifiCookie, {
        id: "anilist",
        paused: true,
      }),
    );
    expect(wifiPause.canSignIn).toBe(false);
    expect(wifiPause.canDisconnect).toBe(false);
    expect(wifiPause.note).toBe(REMOTE_ACCOUNTS_NOTE);

    // On the computer itself / Android app (loopback), connect and disconnect remain allowed.
    const localPair = await send("127.0.0.1", "127.0.0.1:8486", "/api/pair", "", {
      secret: gate.secret,
    });
    const localCookie = localPair.headers.get("set-cookie")?.split(";")[0] ?? "";

    const localStatus = await readJsonObject(
      await send("127.0.0.1", "127.0.0.1:8486", "/api/sync", localCookie),
    );
    expect(localStatus.canSignIn).toBe(true);
    expect(localStatus.canDisconnect).toBe(true);
    expect(localStatus.note).toBeUndefined();

    const localDisconnect = await send(
      "127.0.0.1",
      "127.0.0.1:8486",
      "/api/sync/disconnect",
      localCookie,
      { id: "anilist", confirm: true },
    );
    expect(localDisconnect.status).toBe(200);
    expect(disconnectCalls).toBe(1);
    expect(anilistConnected).toBe(false);

    const localConnect = await send("::1", "127.0.0.1:8486", "/api/sync/connect", localCookie, {
      id: "anilist",
    });
    expect(localConnect.status).toBe(200);
    expect(connectCalls).toBe(1);
    expect(anilistConnected).toBe(true);
  });
});
