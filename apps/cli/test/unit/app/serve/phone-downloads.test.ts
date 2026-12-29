import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { createPhoneAnswers } from "@/app/serve/phone-answers";
import {
  headersForStreamUrl,
  isSafeSegmentName,
  readNetworkMeteredFile,
  serveDownloadedFile,
} from "@/app/serve/phone-download-files";
import {
  buildLocalMasterPlaylist,
  parseHlsPlaylist,
  selectHlsAudioTrack,
  selectHlsVariant,
  UNSAVABLE_STREAM_ERROR,
} from "@/app/serve/phone-download-hls";
import { PhoneDownloadManager, WAITING_FOR_WIFI_MESSAGE } from "@/app/serve/phone-downloads";
import type { DownloadJobsRepository, DownloadJobRecord, HistoryProgress } from "@kunai/storage";

const tempDirs: string[] = [];
const makeTemp = () => {
  const dir = mkdtempSync(join(tmpdir(), "kunai-dl-test-"));
  tempDirs.push(dir);
  return dir;
};

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

type EnqueueInput = Parameters<DownloadJobsRepository["enqueue"]>[0];
type UpdateStreamInput = Parameters<DownloadJobsRepository["updateResolvedStream"]>[1];

function makeFakeRepos() {
  const jobs = new Map<string, DownloadJobRecord>();
  const history = new Map<string, HistoryProgress>();
  const downloadJobs = {
    enqueue: (input: EnqueueInput): DownloadJobRecord => {
      const record: DownloadJobRecord = {
        id: input.id,
        titleId: input.titleId,
        externalIds: input.externalIds,
        titleName: input.titleName,
        mediaKind: input.mediaKind,
        contentType: input.contentType,
        season: input.season,
        episode: input.episode,
        providerId: input.providerId,
        mode: input.mode,
        streamUrl: input.streamUrl,
        streamProviderId: input.streamProviderId,
        headers: input.headers,
        outputPath: input.outputPath,
        tempPath: input.tempPath,
        posterUrl: input.posterUrl,
        status: "queued",
        progressPercent: 0,
        retryCount: 0,
        attempt: 0,
        maxAttempts: 3,
        artifactStatus: "pending",
        claimGeneration: 0,
        publicationPending: false,
        createdAt: input.createdAt,
        updatedAt: input.updatedAt,
      };
      jobs.set(record.id, record);
      return record;
    },
    get: (id: string) => jobs.get(id),
    findBlockingEpisodeIntent: (input: { titleId: string; season?: number; episode?: number }) =>
      [...jobs.values()].find(
        (j) =>
          j.titleId === input.titleId &&
          j.season === input.season &&
          j.episode === input.episode &&
          j.status !== "failed" &&
          j.status !== "aborted",
      ),
    listQueued: () =>
      [...jobs.values()]
        .filter((j) => j.status === "queued")
        .sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id)),
    listRunning: () => [...jobs.values()].filter((j) => j.status === "running"),
    listPaused: () =>
      [...jobs.values()].filter((j) => j.status === "queued" && j.failureKind === "interrupted"),
    listCompleted: () => [...jobs.values()].filter((j) => j.status === "completed"),
    listFailed: () =>
      [...jobs.values()].filter((j) => j.status === "failed" || j.status === "aborted"),
    listActive: () =>
      [...jobs.values()].filter((j) => j.status === "queued" || j.status === "running"),
    markRunning: (id: string) => {
      const j = jobs.get(id);
      if (!j || j.status !== "queued") return undefined;
      const generation = (j.claimGeneration ?? 0) + 1;
      const ownerToken = `owner-${generation}`;
      jobs.set(id, { ...j, status: "running", claimGeneration: generation, ownerToken });
      return {
        jobId: id,
        generation,
        ownerToken,
        stagingDir: `${j.tempPath}.claim-${generation}`,
      };
    },
    updateProgress: (id: string, pct: number) => {
      const j = jobs.get(id);
      if (j) jobs.set(id, { ...j, progressPercent: pct });
      return true;
    },
    updateFileSize: (id: string, size: number) => {
      const j = jobs.get(id);
      if (j) jobs.set(id, { ...j, fileSize: size });
      return true;
    },
    updateResolvedStream: (id: string, input: UpdateStreamInput) => {
      const j = jobs.get(id);
      if (!j) return false;
      jobs.set(id, {
        ...j,
        streamUrl: input.streamUrl,
        headers: input.headers,
        streamProviderId: input.providerId,
        lastResolvedProviderId: input.providerId,
      });
      return true;
    },
    complete: (id: string) => {
      const j = jobs.get(id);
      if (j) jobs.set(id, { ...j, status: "completed", progressPercent: 100 });
      return true;
    },
    fail: (id: string, msg: string) => {
      const j = jobs.get(id);
      if (j && j.status !== "completed" && j.status !== "aborted") {
        jobs.set(id, { ...j, status: "failed", errorMessage: msg });
      }
      return true;
    },
    pause: (id: string, msg: string) => {
      const j = jobs.get(id);
      if (j && (j.status === "running" || j.status === "queued")) {
        jobs.set(id, { ...j, status: "queued", failureKind: "interrupted", errorMessage: msg });
      }
      return true;
    },
    abort: (id: string) => {
      const j = jobs.get(id);
      if (j && j.status !== "completed") {
        jobs.set(id, { ...j, status: "aborted", failureKind: "aborted", errorMessage: undefined });
      }
      return true;
    },
    requeue: (id: string) => {
      const j = jobs.get(id);
      if (j && j.status !== "running") {
        jobs.set(id, { ...j, status: "queued", failureKind: undefined, errorMessage: undefined });
      }
      return true;
    },
    delete: (id: string) => {
      jobs.delete(id);
    },
  };
  const historyRepository = {
    getProgress: (title: { id: string; kind: string }) => history.get(`${title.kind}:${title.id}`),
    getProgressForTitleIdentity: (title: { id: string; kind: string }) =>
      history.get(`${title.kind}:${title.id}`),
    upsertProgress: (input: {
      title: { id: string; kind: string; title: string };
      positionSeconds: number;
      durationSeconds?: number;
      completed?: boolean;
      createdAt?: string;
      updatedAt?: string;
    }) => {
      const mediaKind: HistoryProgress["mediaKind"] =
        input.title.kind === "anime" ? "anime" : input.title.kind === "movie" ? "movie" : "series";
      history.set(`${input.title.kind}:${input.title.id}`, {
        key: `${input.title.kind}:${input.title.id}`,
        titleId: input.title.id,
        mediaKind,
        title: input.title.title,
        positionSeconds: input.positionSeconds,
        durationSeconds: input.durationSeconds,
        completed: Boolean(input.completed),
        createdAt: input.createdAt ?? "2026-12-29T00:00:00Z",
        updatedAt: input.updatedAt ?? "2026-12-29T00:00:00Z",
      });
    },
  };
  return { jobs, history, downloadJobs, historyRepository };
}

function makeDeps(root: string, repos: ReturnType<typeof makeFakeRepos>) {
  return {
    supported: true,
    downloadJobs: repos.downloadJobs,
    historyRepository: repos.historyRepository,
    downloadsDir: join(root, "downloads"),
    prefsFile: join(root, "prefs.json"),
    reserveBytes: 1024,
    resolvesLocally: () => false,
  };
}

function fakePhoneDeps() {
  return {
    // SAFETY: test exercises only /api/downloads routes, which do not invoke library, playback, or shelf.
    library: {} as Parameters<typeof createPhoneAnswers>[0]["library"],
    // SAFETY: test exercises only /api/downloads routes, which do not invoke playback.
    playback: {} as Parameters<typeof createPhoneAnswers>[0]["playback"],
    // SAFETY: test exercises only /api/downloads routes, which do not invoke shelf.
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

describe("phone-download-hls", () => {
  test("parses separate audio groups, selects preferred/default track, and writes local master", () => {
    const master = `#EXTM3U
#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="aud",NAME="Japanese",LANGUAGE="ja",DEFAULT=YES,AUTOSELECT=YES,URI="audio-ja.m3u8"
#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="aud",NAME="English",LANGUAGE="en",DEFAULT=NO,AUTOSELECT=YES,URI="audio-en.m3u8"
#EXT-X-STREAM-INF:BANDWIDTH=2000000,RESOLUTION=1920x1080,AUDIO="aud"
1080p/index.m3u8
#EXT-X-STREAM-INF:BANDWIDTH=800000,RESOLUTION=1280x720,AUDIO="aud"
720p/index.m3u8
`;
    const parsed = parseHlsPlaylist(master, "https://cdn.example.com/live/master.m3u8");
    expect(parsed.kind).toBe("master");
    if (parsed.kind !== "master") return;
    const chosen = selectHlsVariant(parsed.variants, 720);
    expect(chosen?.uri).toBe("https://cdn.example.com/live/720p/index.m3u8");
    if (!chosen) return;

    const eng = selectHlsAudioTrack(chosen, parsed.audioTracks, "en");
    expect(eng.kind).toBe("separate");
    if (eng.kind === "separate") {
      expect(eng.track.uri).toBe("https://cdn.example.com/live/audio-en.m3u8");
    }
    const def = selectHlsAudioTrack(chosen, parsed.audioTracks);
    expect(def.kind).toBe("separate");
    if (def.kind === "separate") expect(def.track.language).toBe("ja");

    const localMaster = buildLocalMasterPlaylist({
      videoFile: "video.m3u8",
      audioFile: "audio.m3u8",
      audioName: "English",
      audioLanguage: "en",
      bandwidth: 800000,
    });
    expect(localMaster).toContain(
      '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="audio",NAME="English",LANGUAGE="en"',
    );
    expect(localMaster).toContain('AUDIO="audio"');
    expect(localMaster).toContain("video.m3u8");
  });

  test("resolves #EXT-X-MAP and #EXT-X-BYTERANGE with implied offsets", () => {
    const media = `#EXTM3U
#EXT-X-TARGETDURATION:4
#EXT-X-MAP:URI="video.mp4",BYTERANGE="100@0"
#EXTINF:4.0,
#EXT-X-BYTERANGE:50@100
video.mp4
#EXTINF:4.0,
#EXT-X-BYTERANGE:60
video.mp4
#EXT-X-ENDLIST
`;
    const parsed = parseHlsPlaylist(media, "https://cdn.example.com/m.m3u8");
    expect(parsed.kind).toBe("media");
    if (parsed.kind !== "media") return;
    expect(parsed.initByteRange).toEqual({ start: 0, end: 99 });
    expect(parsed.segments[0]?.byteRange).toEqual({ start: 100, end: 149 });
    expect(parsed.segments[1]?.byteRange).toEqual({ start: 150, end: 209 });
  });
});

describe("phone-downloads", () => {
  test("saves separate audio track alongside video into a local master playlist", async () => {
    const root = makeTemp();
    const repos = makeFakeRepos();
    const downloads = new PhoneDownloadManager({
      ...makeDeps(root, repos),
      now: makeClock(),
      fetchImpl: async (input) => {
        const url = String(input);
        if (url.endsWith("master.m3u8")) {
          return new Response(
            '#EXTM3U\n#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="a",NAME="English",LANGUAGE="en",DEFAULT=YES,URI="aud.m3u8"\n#EXT-X-STREAM-INF:BANDWIDTH=500000,AUDIO="a"\nvid.m3u8\n',
          );
        }
        if (url.endsWith("vid.m3u8")) {
          return new Response(
            "#EXTM3U\n#EXT-X-TARGETDURATION:4\n#EXTINF:4,\nv1.ts\n#EXT-X-ENDLIST\n",
          );
        }
        if (url.endsWith("aud.m3u8")) {
          return new Response(
            "#EXTM3U\n#EXT-X-TARGETDURATION:4\n#EXTINF:4,\na1.aac\n#EXT-X-ENDLIST\n",
          );
        }
        return new Response(new Uint8Array(64).fill(7), { status: 200 });
      },
      resolveStream: async () => ({
        providerId: "test",
        stream: {
          url: "https://cdn.example.com/master.m3u8",
          quality: "720p",
          headers: {},
          timestamp: 1,
        },
      }),
    });
    const known = {
      lane: "screen" as const,
      title: { id: "10", type: "movie" as const, name: "Split Audio" },
    };
    const added = await downloads.enqueue({
      known,
      title: known.title,
      episode: { season: 1, episode: 1 },
      metered: false,
      signal: new AbortController().signal,
    });
    expect(added.ok).toBe(true);
    if (!added.ok) return;
    await downloads.waitForIdle();
    const master = await downloads
      .serveMedia(added.id, "index.m3u8", new Request(`http://127.0.0.1/d/${added.id}/index.m3u8`))
      .text();
    expect(master).toContain("audio.m3u8");
    expect(master).toContain("video.m3u8");
    expect(existsSync(join(root, "downloads", added.id, "aud-00001.aac"))).toBe(true);
    expect(existsSync(join(root, "downloads", added.id, "seg-00001.ts"))).toBe(true);
  });

  test("refuses master playlist whose AUDIO group is missing before creating a folder", async () => {
    const root = makeTemp();
    const repos = makeFakeRepos();
    const downloads = new PhoneDownloadManager({
      ...makeDeps(root, repos),
      fetchImpl: async () =>
        new Response('#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=500000,AUDIO="ghost"\nvid.m3u8\n'),
      resolveStream: async () => ({
        providerId: "test",
        stream: {
          url: "https://cdn.example.com/master.m3u8",
          quality: "720p",
          headers: {},
          timestamp: 1,
        },
      }),
    });
    const known = {
      lane: "screen" as const,
      title: { id: "11", type: "movie" as const, name: "Bad Audio" },
    };
    const result = await downloads.enqueue({
      known,
      title: known.title,
      episode: { season: 1, episode: 1 },
      metered: false,
      signal: new AbortController().signal,
    });
    expect(result).toEqual({ ok: false, error: UNSAVABLE_STREAM_ERROR });
    if (!result.ok) expect(result.error).not.toMatch(/drm/i);
    const dir = join(root, "downloads");
    expect(existsSync(dir) ? readdirSync(dir) : []).toHaveLength(0);
  });

  test("fetches exact HLS byte ranges and rejects HTTP 200 to a range request", async () => {
    const root = makeTemp();
    const repos = makeFakeRepos();
    const seenRanges: string[] = [];
    const blob = new Uint8Array(200).map((_, i) => i);
    let rejectWith200 = false;
    const downloads = new PhoneDownloadManager({
      ...makeDeps(root, repos),
      fetchImpl: async (_input, init) => {
        const range = new Headers(init?.headers).get("range");
        if (!range) {
          return new Response(
            '#EXTM3U\n#EXT-X-TARGETDURATION:4\n#EXT-X-MAP:URI="f.mp4",BYTERANGE="50@0"\n#EXTINF:4,\n#EXT-X-BYTERANGE:50@50\nf.mp4\n#EXTINF:4,\n#EXT-X-BYTERANGE:100\nf.mp4\n#EXT-X-ENDLIST\n',
          );
        }
        seenRanges.push(range);
        if (rejectWith200) return new Response(blob, { status: 200 });
        const m = /^bytes=(\d+)-(\d+)$/.exec(range);
        const start = Number(m?.[1] ?? 0);
        const end = Number(m?.[2] ?? 0);
        return new Response(blob.slice(start, end + 1), {
          status: 206,
          headers: { "content-range": `bytes ${start}-${end}/${blob.byteLength}` },
        });
      },
      resolveStream: async () => ({
        providerId: "test",
        stream: {
          url: "https://cdn.example.com/r.m3u8",
          quality: "720p",
          headers: {},
          timestamp: 1,
        },
      }),
    });
    const known = {
      lane: "screen" as const,
      title: { id: "12", type: "movie" as const, name: "Ranged" },
    };
    const ok = await downloads.enqueue({
      known,
      title: known.title,
      episode: { season: 1, episode: 1 },
      metered: false,
      signal: new AbortController().signal,
    });
    expect(ok.ok).toBe(true);
    await downloads.waitForIdle();
    expect(seenRanges).toEqual(["bytes=0-49", "bytes=50-99", "bytes=100-199"]);
    if (ok.ok) expect((await downloads.list()).items[0]?.state).toBe("completed");

    rejectWith200 = true;
    const bad = await downloads.enqueue({
      known: { lane: "screen", title: { id: "13", type: "movie", name: "Bad 200" } },
      title: { id: "13", type: "movie", name: "Bad 200" },
      episode: { season: 1, episode: 1 },
      metered: false,
      signal: new AbortController().signal,
    });
    expect(bad.ok).toBe(true);
    await downloads.waitForIdle();
    if (bad.ok) {
      const item = (await downloads.list()).items.find((entry) => entry.id === bad.id);
      expect(item?.state).toBe("failed");
      expect(item?.error).toContain("byte range");
    }
  });

  test("pauses active and queued downloads when network turns metered and resumes on Wi-Fi", async () => {
    const root = makeTemp();
    const repos = makeFakeRepos();
    const stateFile = join(root, "network-metered");
    writeFileSync(stateFile, "0");
    expect(readNetworkMeteredFile(stateFile)).toBe(false);
    let metered = false;
    let releaseSeg: (() => void) | undefined;
    const segStarted = new Promise<void>((resolve) => {
      releaseSeg = resolve;
    });
    let allowFinish: (() => void) | undefined;
    const finishGate = new Promise<void>((resolve) => {
      allowFinish = resolve;
    });
    let calls = 0;
    const downloads = new PhoneDownloadManager({
      ...makeDeps(root, repos),
      now: makeClock(),
      isMetered: () => metered,
      fetchImpl: async (input, init) => {
        const url = String(input);
        if (url.endsWith(".m3u8")) {
          return new Response(
            "#EXTM3U\n#EXT-X-TARGETDURATION:4\n#EXTINF:4,\ns1.ts\n#EXTINF:4,\ns2.ts\n#EXT-X-ENDLIST\n",
          );
        }
        calls += 1;
        if (calls === 1) {
          releaseSeg?.();
          await new Promise<void>((resolve, reject) => {
            init?.signal?.addEventListener("abort", () =>
              reject(new DOMException("aborted", "AbortError")),
            );
            void finishGate.then(resolve);
          });
        }
        return new Response(new Uint8Array(64).fill(1), { status: 200 });
      },
      resolveStream: async (_k, title) => ({
        providerId: "test",
        stream: {
          url: `https://cdn.example.com/${title.id}.m3u8`,
          quality: "720p",
          headers: {},
          timestamp: 1,
        },
      }),
    });
    const first = await downloads.enqueue({
      known: { lane: "screen", title: { id: "a", type: "movie", name: "First" } },
      title: { id: "a", type: "movie", name: "First" },
      episode: { season: 1, episode: 1 },
      metered: false,
      signal: new AbortController().signal,
    });
    await downloads.enqueue({
      known: { lane: "screen", title: { id: "b", type: "movie", name: "Second" } },
      title: { id: "b", type: "movie", name: "Second" },
      episode: { season: 1, episode: 1 },
      metered: false,
      signal: new AbortController().signal,
    });
    await segStarted;
    metered = true;
    downloads.checkNetworkPolicy();
    await downloads.waitForIdle();
    const pausedList = await downloads.list();
    expect(
      pausedList.items.every(
        (item) => item.state === "paused" && item.error === WAITING_FOR_WIFI_MESSAGE,
      ),
    ).toBe(true);

    metered = false;
    allowFinish?.();
    downloads.checkNetworkPolicy();
    await downloads.waitForIdle();
    const doneList = await downloads.list();
    expect(doneList.items.every((item) => item.state === "completed")).toBe(true);
    expect(first.ok).toBe(true);
    downloads.close();
  });

  test("runs only one download at a time in FIFO order (also after restart)", async () => {
    const root = makeTemp();
    const repos = makeFakeRepos();
    let inFlight = 0;
    let maxInFlight = 0;
    const order: string[] = [];
    let releaseFirst: (() => void) | undefined;
    const firstGate = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });
    const downloads = new PhoneDownloadManager({
      ...makeDeps(root, repos),
      now: makeClock(),
      fetchImpl: async (input) => {
        const url = String(input);
        if (url.endsWith(".m3u8")) {
          return new Response(
            "#EXTM3U\n#EXT-X-TARGETDURATION:4\n#EXTINF:4,\ns1.ts\n#EXT-X-ENDLIST\n",
          );
        }
        inFlight += 1;
        maxInFlight = Math.max(maxInFlight, inFlight);
        order.push(url);
        if (url.includes("/e1/")) await firstGate;
        inFlight -= 1;
        return new Response(new Uint8Array(64), { status: 200 });
      },
      resolveStream: async (_k, title) => ({
        providerId: "test",
        stream: {
          url: `https://cdn.example.com/${title.id}/p.m3u8`,
          quality: "720p",
          headers: {},
          timestamp: 1,
        },
      }),
    });
    await downloads.enqueue({
      known: { lane: "screen", title: { id: "e1", type: "series", name: "Show" } },
      title: { id: "e1", type: "series", name: "Show" },
      episode: { season: 1, episode: 1 },
      metered: false,
      signal: new AbortController().signal,
    });
    await downloads.enqueue({
      known: { lane: "screen", title: { id: "e2", type: "series", name: "Show" } },
      title: { id: "e2", type: "series", name: "Show" },
      episode: { season: 1, episode: 2 },
      metered: false,
      signal: new AbortController().signal,
    });
    releaseFirst?.();
    await downloads.waitForIdle();
    expect(maxInFlight).toBe(1);
    expect(order[0]).toContain("/e1/");
    expect(order[1]).toContain("/e2/");
    downloads.close();
  });

  test("refreshes an expired 403 link once and keeps finished HLS segments when shape matches", async () => {
    const root = makeTemp();
    const repos = makeFakeRepos();
    let resolveCount = 0;
    let s1Fetches = 0;
    const downloads = new PhoneDownloadManager({
      ...makeDeps(root, repos),
      now: makeClock(),
      fetchImpl: async (input) => {
        const url = String(input);
        if (url.includes("old.m3u8")) {
          return new Response(
            "#EXTM3U\n#EXT-X-TARGETDURATION:4\n#EXTINF:4,\nhttps://cdn.example.com/old/s1.ts\n#EXTINF:4,\nhttps://cdn.example.com/old/s2.ts\n#EXT-X-ENDLIST\n",
          );
        }
        if (url.includes("new.m3u8")) {
          return new Response(
            "#EXTM3U\n#EXT-X-TARGETDURATION:4\n#EXTINF:4,\nhttps://cdn.example.com/new/s1.ts\n#EXTINF:4,\nhttps://cdn.example.com/new/s2.ts\n#EXT-X-ENDLIST\n",
          );
        }
        if (url.endsWith("/old/s1.ts")) {
          s1Fetches += 1;
          return new Response(new Uint8Array(64).fill(9), { status: 200 });
        }
        if (url.endsWith("/old/s2.ts")) return new Response("expired", { status: 403 });
        if (url.endsWith("/new/s1.ts")) s1Fetches += 1;
        return new Response(new Uint8Array(64).fill(9), { status: 200 });
      },
      resolveStream: async () => {
        resolveCount += 1;
        const ver = resolveCount === 1 ? "old" : "new";
        return {
          providerId: "test",
          stream: {
            url: `https://cdn.example.com/${ver}.m3u8`,
            quality: "720p",
            headers: {},
            timestamp: resolveCount,
          },
        };
      },
    });
    const added = await downloads.enqueue({
      known: { lane: "screen", title: { id: "exp", type: "movie", name: "Expired" } },
      title: { id: "exp", type: "movie", name: "Expired" },
      episode: { season: 1, episode: 1 },
      metered: false,
      signal: new AbortController().signal,
    });
    expect(added.ok).toBe(true);
    await downloads.waitForIdle();
    expect(resolveCount).toBe(2);
    expect(s1Fetches).toBe(1);
    expect((await downloads.list()).items[0]?.state).toBe("completed");
    downloads.close();
  });

  test("delete waits for the active download to stop so no files appear afterwards", async () => {
    const root = makeTemp();
    const repos = makeFakeRepos();
    let entered = false;
    let markEntered: (() => void) | undefined;
    const waitEntered = new Promise<void>((resolve) => {
      markEntered = resolve;
    });
    const downloads = new PhoneDownloadManager({
      ...makeDeps(root, repos),
      fetchImpl: async (input, init) => {
        const url = String(input);
        if (url.endsWith(".m3u8")) {
          return new Response(
            "#EXTM3U\n#EXT-X-TARGETDURATION:4\n#EXTINF:4,\ns1.ts\n#EXT-X-ENDLIST\n",
          );
        }
        if (!entered) {
          entered = true;
          markEntered?.();
        }
        await new Promise<void>((resolve) => {
          init?.signal?.addEventListener("abort", () => queueMicrotask(resolve));
        });
        return new Response(new Uint8Array(64), { status: 200 });
      },
      resolveStream: async () => ({
        providerId: "test",
        stream: {
          url: "https://cdn.example.com/del.m3u8",
          quality: "720p",
          headers: {},
          timestamp: 1,
        },
      }),
    });
    const added = await downloads.enqueue({
      known: { lane: "screen", title: { id: "del", type: "movie", name: "Delete Me" } },
      title: { id: "del", type: "movie", name: "Delete Me" },
      episode: { season: 1, episode: 1 },
      metered: false,
      signal: new AbortController().signal,
    });
    expect(added.ok).toBe(true);
    if (!added.ok) return;
    await waitEntered;
    expect(await downloads.remove(added.id)).toBe(true);
    expect(existsSync(join(root, "downloads", added.id))).toBe(false);
    expect((await downloads.list()).items).toHaveLength(0);
    downloads.close();
  });

  test("strips non-transport headers on cross-origin requests and preserves real subtitle language/label", async () => {
    const same = headersForStreamUrl("https://a.example/m.m3u8", "https://a.example/s.ts", {
      authorization: "Bearer secret",
      referer: "https://a.example/",
    });
    expect(same.get("authorization")).toBe("Bearer secret");
    const cross = headersForStreamUrl("https://a.example/m.m3u8", "https://b.example/s.ts", {
      authorization: "Bearer secret",
      cookie: "sid=1",
      referer: "https://a.example/",
    });
    expect(cross.get("authorization")).toBeNull();
    expect(cross.get("cookie")).toBeNull();
    expect(cross.get("referer")).toBe("https://a.example/");

    const root = makeTemp();
    const repos = makeFakeRepos();
    const downloads = new PhoneDownloadManager({
      ...makeDeps(root, repos),
      fetchImpl: async (input) => {
        const url = String(input);
        if (url.endsWith("sub.vtt")) {
          return new Response("WEBVTT\n\n00:00:00.000 --> 00:00:01.000\nHola\n", { status: 200 });
        }
        return new Response(new Uint8Array(64), {
          status: 200,
          headers: { "content-type": "video/mp4", "content-length": "64" },
        });
      },
      resolveStream: async () => ({
        providerId: "test",
        stream: {
          url: "https://cdn.example.com/movie.mp4",
          subtitle: "https://cdn.example.com/sub.vtt",
          subtitleList: [
            { url: "https://cdn.example.com/sub.vtt", language: "es", display: "Spanish" },
          ],
          quality: "720p",
          headers: {},
          timestamp: 1,
        },
      }),
    });
    const added = await downloads.enqueue({
      known: { lane: "screen", title: { id: "sub", type: "movie", name: "Subbed" } },
      title: { id: "sub", type: "movie", name: "Subbed" },
      episode: { season: 1, episode: 1 },
      metered: false,
      signal: new AbortController().signal,
    });
    expect(added.ok).toBe(true);
    if (!added.ok) return;
    await downloads.waitForIdle();
    const play = downloads.play(added.id);
    expect(play?.subtitles[0]?.language).toBe("es");
    expect(play?.subtitles[0]?.label).toBe("Spanish");
    downloads.close();
  });

  test("rejects dot segments in serveDownloadedFile and refuses encrypted streams without DRM wording", async () => {
    expect(isSafeSegmentName(".")).toBe(false);
    expect(isSafeSegmentName("..")).toBe(false);
    expect(isSafeSegmentName(".env")).toBe(false);
    expect(isSafeSegmentName("seg-00001.ts")).toBe(true);
    const id = "11111111-1111-4111-8111-111111111111";
    expect(
      serveDownloadedFile("/tmp", id, "..", new Request(`http://127.0.0.1/d/${id}/..`)).status,
    ).toBe(404);
    expect(
      serveDownloadedFile("/tmp", id, ".", new Request(`http://127.0.0.1/d/${id}/.`)).status,
    ).toBe(404);

    const root = makeTemp();
    const repos = makeFakeRepos();
    const downloads = new PhoneDownloadManager({
      ...makeDeps(root, repos),
      fetchImpl: async () =>
        new Response(
          '#EXTM3U\n#EXT-X-KEY:METHOD=AES-128,URI="https://cdn.example.com/k"\n#EXTINF:4,\na.ts\n',
        ),
      resolveStream: async () => ({
        providerId: "test",
        stream: {
          url: "https://cdn.example.com/enc.m3u8",
          quality: "720p",
          headers: {},
          timestamp: 1,
        },
      }),
    });
    const res = await downloads.enqueue({
      known: { lane: "screen", title: { id: "enc", type: "movie", name: "Enc" } },
      title: { id: "enc", type: "movie", name: "Enc" },
      episode: { season: 1, episode: 1 },
      metered: false,
      signal: new AbortController().signal,
    });
    expect(res).toEqual({ ok: false, error: UNSAVABLE_STREAM_ERROR });
    if (!res.ok) expect(res.error).not.toMatch(/drm/i);
    expect(
      existsSync(join(root, "downloads")) ? readdirSync(join(root, "downloads")) : [],
    ).toHaveLength(0);
  });

  test("reports supported:false and refuses add when downloads are unavailable", async () => {
    const answers = createPhoneAnswers(fakePhoneDeps());
    const listRes = await answers(
      new Request("http://127.0.0.1:8486/api/downloads"),
      {},
      "dev",
      new AbortController().signal,
    );
    expect(await listRes.json()).toMatchObject({ supported: false });

    const addRes = await answers(
      new Request("http://127.0.0.1:8486/api/downloads/add", { method: "POST" }),
      { key: "screen:movie:1" },
      "dev",
      new AbortController().signal,
    );
    expect(addRes.status).toBe(400);
  });
});
