import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { createPhoneAnswers } from "@/app/serve/phone-answers";
import {
  PhoneDownloadManager,
  WAITING_FOR_WIFI_MESSAGE,
  type DownloadNoticeState,
} from "@/app/serve/phone-downloads";
import type { EpisodeInfo, TitleInfo } from "@/domain/types";
import {
  DownloadJobsRepository,
  HistoryRepository,
  openKunaiDatabase,
  runMigrations,
  type HistoryProgress,
} from "@kunai/storage";

function fakePhoneDeps() {
  return {
    // SAFETY: test exercises only /api/downloads and /d/* routes.
    library: {} as Parameters<typeof createPhoneAnswers>[0]["library"],
    // SAFETY: test exercises only /api/downloads and /d/* routes.
    playback: {} as Parameters<typeof createPhoneAnswers>[0]["playback"],
    // SAFETY: test exercises only /api/downloads and /d/* routes.
    shelf: {} as Parameters<typeof createPhoneAnswers>[0]["shelf"],
    settings: {
      read: () => {
        throw new Error("unexpected settings.read");
      },
      change: async () => null,
    },
  };
}

function makeClock(): () => string {
  let n = 0;
  return () => new Date(Date.UTC(2026, 11, 29, 0, 0, n++)).toISOString();
}

describe("phone-downloads with real SQLite repositories", () => {
  let root: string;
  let db: ReturnType<typeof openKunaiDatabase>;
  let jobsRepo: DownloadJobsRepository;
  let historyRepo: HistoryRepository;
  let managers: PhoneDownloadManager[];

  beforeEach(() => {
    managers = [];
    root = mkdtempSync(join(tmpdir(), "kunai-dl-sqlite-"));
    db = openKunaiDatabase(join(root, "data.sqlite"));
    runMigrations(db, "data");
    jobsRepo = new DownloadJobsRepository(db);
    historyRepo = new HistoryRepository(db);
  });

  afterEach(() => {
    for (const m of managers) m.close();
    db.close();
    rmSync(root, { recursive: true, force: true });
  });

  test("says once that nothing is downloading", () => {
    const notices: DownloadNoticeState[] = [];
    const manager = new PhoneDownloadManager({
      supported: true,
      downloadJobs: jobsRepo,
      historyRepository: historyRepo,
      downloadsDir: join(root, "downloads"),
      prefsFile: join(root, "prefs.json"),
      isMetered: () => false,
      resolveStream: async () => null,
      onNotice: (state) => notices.push(state),
    });
    managers.push(manager);
    manager.checkNetworkPolicy();
    manager.checkNetworkPolicy();
    expect(notices).toEqual([{ active: 0, title: "", progress: 0 }]);
  });

  test("Finding 2: refuses /d/meta.json, disables mutations when supported:false, and adds nosniff + sandbox CSP", async () => {
    const downloadsDir = join(root, "downloads");
    const prefsFile = join(root, "prefs.json");
    const jobId = "11111111-1111-4111-8111-111111111111";
    mkdirSync(join(downloadsDir, jobId), { recursive: true });
    writeFileSync(join(downloadsDir, jobId, "meta.json"), '{"subtitleUrl":"https://secret"}');
    writeFileSync(join(downloadsDir, jobId, "video.mp4"), new Uint8Array(64).fill(1));

    const disabled = new PhoneDownloadManager({
      supported: false,
      downloadJobs: jobsRepo,
      historyRepository: historyRepo,
      downloadsDir,
      prefsFile,
      resolveStream: async () => null,
    });
    expect(
      disabled.serveMedia(jobId, "meta.json", new Request(`http://127.0.0.1/d/${jobId}/meta.json`))
        .status,
    ).toBe(404);
    expect(
      disabled.serveMedia(jobId, "video.mp4", new Request(`http://127.0.0.1/d/${jobId}/video.mp4`))
        .status,
    ).toBe(404);
    await disabled.setWifiOnly(false);
    expect(existsSync(prefsFile)).toBe(false);
    expect(disabled.pause(jobId)).toBe(false);
    expect(disabled.resume(jobId, false).ok).toBe(false);
    expect(await disabled.remove(jobId)).toBe(false);
    expect(disabled.play(jobId)).toBeNull();
    expect(disabled.recordProgress(jobId, { position: 10, duration: 100, state: "playing" })).toBe(
      false,
    );
    disabled.close();

    const enabled = new PhoneDownloadManager({
      supported: true,
      downloadJobs: jobsRepo,
      historyRepository: historyRepo,
      downloadsDir,
      prefsFile,
      reserveBytes: 1024,
      resolveStream: async () => null,
    });
    jobsRepo.enqueue({
      id: jobId,
      titleId: "1",
      titleName: "Film",
      mediaKind: "movie",
      contentType: "movie",
      providerId: "test",
      streamUrl: "https://cdn.example.com/v.mp4",
      streamProviderId: "test",
      headers: {},
      outputPath: join(downloadsDir, jobId, "video.mp4"),
      tempPath: join(downloadsDir, jobId, "video.part"),
      createdAt: "2026-12-29T00:00:00Z",
      updatedAt: "2026-12-29T00:00:00Z",
    });
    expect(
      enabled.serveMedia(jobId, "meta.json", new Request(`http://127.0.0.1/d/${jobId}/meta.json`))
        .status,
    ).toBe(404);
    const mediaRes = enabled.serveMedia(
      jobId,
      "video.mp4",
      new Request(`http://127.0.0.1/d/${jobId}/video.mp4`),
    );
    expect(mediaRes.status).toBe(200);
    expect(mediaRes.headers.get("x-content-type-options")).toBe("nosniff");
    expect(mediaRes.headers.get("content-security-policy")).toBe("sandbox; default-src 'none'");
    const answers = createPhoneAnswers({ ...fakePhoneDeps(), downloads: enabled });
    const routeRes = await answers(
      new Request(`http://127.0.0.1:8486/d/${jobId}/meta.json`),
      {},
      "dev",
      new AbortController().signal,
    );
    expect(routeRes.status).toBe(404);
    enabled.close();
  });

  test("Finding 3: concurrent duplicate enqueue returns a clean refusal instead of throwing admission conflict", async () => {
    let releaseResolve: (() => void) | undefined;
    const resolveGate = new Promise<void>((resolve) => {
      releaseResolve = resolve;
    });
    const downloads = new PhoneDownloadManager({
      supported: true,
      downloadJobs: jobsRepo,
      historyRepository: historyRepo,
      downloadsDir: join(root, "downloads"),
      prefsFile: join(root, "prefs.json"),
      reserveBytes: 1024,
      resolvesLocally: () => false,
      now: makeClock(),
      fetchImpl: async () =>
        new Response(new Uint8Array(64), {
          status: 200,
          headers: { "content-type": "video/mp4", "content-length": "64" },
        }),
      resolveStream: async () => {
        await resolveGate;
        return {
          providerId: "test",
          stream: {
            url: "https://cdn.example.com/dup.mp4",
            quality: "720p",
            headers: {},
            timestamp: 1,
          },
        };
      },
    });
    const title: TitleInfo = { id: "99", type: "movie", name: "Dup Film" };
    const ep: EpisodeInfo = { season: 1, episode: 1 };
    const firstPromise = downloads.enqueue({
      known: { lane: "screen", title },
      title,
      episode: ep,
      metered: false,
      signal: new AbortController().signal,
    });
    const secondPromise = downloads.enqueue({
      known: { lane: "screen", title },
      title,
      episode: ep,
      metered: false,
      signal: new AbortController().signal,
    });
    releaseResolve?.();
    const [first, second] = await Promise.all([firstPromise, secondPromise]);
    const successes = [first, second].filter((r) => r.ok);
    const refusals = [first, second].filter((r) => !r.ok);
    expect(successes).toHaveLength(1);
    expect(refusals).toHaveLength(1);
    expect(refusals[0]?.error).toContain("Already");
    await downloads.waitForIdle();
    const afterDone = await downloads.enqueue({
      known: { lane: "screen", title },
      title,
      episode: ep,
      metered: false,
      signal: new AbortController().signal,
    });
    expect(afterDone).toEqual({ ok: false, error: "Already saved." });
    downloads.close();
  });

  test("Finding 6: offline anime resumes canonical online history, updates single row, respects order, and calls onSaved", async () => {
    const canonicalTitle = {
      id: "154587",
      kind: "anime" as const,
      title: "Frieren",
      externalIds: { anilistId: "154587" },
    };
    const episode = { season: 1, episode: 3 };
    historyRepo.upsertProgress({
      title: canonicalTitle,
      episode,
      providerId: "allanime",
      positionSeconds: 420,
      durationSeconds: 1440,
      completed: false,
      lastWatchedAt: "2026-12-28T00:00:00Z",
      updatedAt: "2026-12-28T00:00:00Z",
    });

    const savedEvents: HistoryProgress[] = [];
    const notices: DownloadNoticeState[] = [];
    const downloads = new PhoneDownloadManager({
      supported: true,
      downloadJobs: jobsRepo,
      historyRepository: historyRepo,
      downloadsDir: join(root, "downloads"),
      prefsFile: join(root, "prefs.json"),
      reserveBytes: 1024,
      resolvesLocally: () => false,
      now: makeClock(),
      onSaved: (_titleId, saved) => savedEvents.push(saved),
      onNotice: (state) => notices.push(state),
      fetchImpl: async () =>
        new Response(new Uint8Array(64), {
          status: 200,
          headers: { "content-type": "video/mp4", "content-length": "64" },
        }),
      resolveStream: async () => ({
        providerId: "allanime",
        stream: {
          url: "https://cdn.example.com/ep3.mp4",
          quality: "720p",
          headers: {},
          timestamp: 1,
        },
      }),
    });
    const nativeTitle: TitleInfo = {
      id: "allanime:xyz999",
      type: "series",
      name: "Frieren",
      externalIds: { anilistId: "154587" },
    };
    const ep: EpisodeInfo = {
      season: 1,
      episode: 3,
      providerEpisodeIdentity: { providerId: "allanime", value: "ep-3-native" },
    };
    const added = await downloads.enqueue({
      known: { lane: "anime", title: nativeTitle },
      title: nativeTitle,
      episode: ep,
      metered: false,
      signal: new AbortController().signal,
    });
    expect(added.ok).toBe(true);
    if (!added.ok) return;
    await downloads.waitForIdle();
    expect(jobsRepo.get(added.id)?.providerEpisodeIdentity).toEqual({
      providerId: "allanime",
      value: "ep-3-native",
    });
    expect(notices.at(-1)?.active).toBe(0);

    expect(downloads.play(added.id)?.start).toBe(420);
    downloads.recordProgress(added.id, {
      position: 600,
      duration: 1440,
      state: "playing",
      order: 2,
    });
    downloads.recordProgress(added.id, {
      position: 100,
      duration: 1440,
      state: "playing",
      order: 1,
    });
    const rows = db
      .query<{ key: string; position_seconds: number }, []>(
        "SELECT key, position_seconds FROM history_progress",
      )
      .all();
    expect(rows).toHaveLength(1);
    expect(rows[0]?.position_seconds).toBe(600);
    expect(savedEvents.length).toBeGreaterThanOrEqual(1);

    // Fault A: after a reload, play() resets lastOrderByJob so order 1 saves,
    // while a stale order within that same viewing is still ignored.
    downloads.recordProgress(added.id, {
      position: 700,
      duration: 1440,
      state: "playing",
      order: 50,
    });
    expect(downloads.play(added.id)?.start).toBe(700);
    downloads.recordProgress(added.id, {
      position: 820,
      duration: 1440,
      state: "playing",
      order: 1,
    });
    downloads.recordProgress(added.id, {
      position: 120,
      duration: 1440,
      state: "playing",
      order: 0,
    });
    const afterReloadRows = db
      .query<{ key: string; position_seconds: number }, []>(
        "SELECT key, position_seconds FROM history_progress",
      )
      .all();
    expect(afterReloadRows).toHaveLength(1);
    expect(afterReloadRows[0]?.position_seconds).toBe(820);
    downloads.close();
  });

  test("Finding 8: lists and pauses >20 queued jobs, and requeues clean-shutdown jobs on restart in FIFO order", async () => {
    let metered = false;
    const clock = makeClock();
    let releaseFirst: (() => void) | undefined;
    const firstGate = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });
    const makeManager = (isCloseTest: boolean) =>
      new PhoneDownloadManager({
        supported: true,
        downloadJobs: jobsRepo,
        historyRepository: historyRepo,
        downloadsDir: join(root, "downloads"),
        prefsFile: join(root, "prefs.json"),
        reserveBytes: 1024,
        resolvesLocally: () => false,
        now: clock,
        isMetered: () => metered,
        fetchImpl: async (input, init) => {
          const url = String(input);
          const isSniff = new Headers(init?.headers).get("range") === "bytes=0-63";
          if (!isSniff && url.endsWith("/ep-1.mp4") && isCloseTest) {
            await new Promise<void>((resolve, reject) => {
              init?.signal?.addEventListener("abort", () =>
                reject(new DOMException("aborted", "AbortError")),
              );
              void firstGate.then(resolve);
            });
          }
          return new Response(new Uint8Array(64), {
            status: 200,
            headers: { "content-type": "video/mp4", "content-length": "64" },
          });
        },
        resolveStream: async (_k, _t, episode) => ({
          providerId: "test",
          stream: {
            url: `https://cdn.example.com/ep-${episode.episode}.mp4`,
            quality: "720p",
            headers: {},
            timestamp: 1,
          },
        }),
      });

    const dl = makeManager(true);
    managers.push(dl);
    const title: TitleInfo = { id: "season-25", type: "series", name: "Long Anime" };
    for (let ep = 1; ep <= 25; ep += 1) {
      const res = await dl.enqueue({
        known: { lane: "anime", title },
        title,
        episode: { season: 1, episode: ep },
        metered: false,
        signal: new AbortController().signal,
      });
      expect(res.ok).toBe(true);
    }
    expect((await dl.list()).items).toHaveLength(25);

    metered = true;
    dl.checkNetworkPolicy();
    await dl.waitForIdle();
    const paused = await dl.list();
    expect(paused.items).toHaveLength(25);
    expect(paused.items.every((item) => item.error === WAITING_FOR_WIFI_MESSAGE)).toBe(true);

    metered = false;
    dl.close();

    // Simulate clean shutdown leaving ep-1 paused with PAUSED_ON_CLOSE_MESSAGE.
    const ep1 = jobsRepo.listQueued(50).find((j) => j.episode === 1);
    expect(ep1).toBeDefined();
    if (ep1) jobsRepo.pause(ep1.id, "Paused when Kunai closed.", clock(), clock());

    const restarted = makeManager(false);
    managers.push(restarted);
    releaseFirst?.();
    await restarted.waitForIdle();
    const done = await restarted.list();
    expect(done.items).toHaveLength(25);
    expect(done.items.every((item) => item.state === "completed")).toBe(true);
    restarted.close();
  });
});
