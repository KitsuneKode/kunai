import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { createPhoneAnswers } from "@/app/serve/phone-answers";
import {
  buildLocalHlsPlaylist,
  parseHlsPlaylist,
  selectHlsVariant,
} from "@/app/serve/phone-download-hls";
import { PhoneDownloadManager } from "@/app/serve/phone-downloads";
import type { DownloadJobRecord, HistoryProgress } from "@kunai/storage";

const tempDirs: string[] = [];
const makeTemp = () => {
  const dir = mkdtempSync(join(tmpdir(), "kunai-dl-test-"));
  tempDirs.push(dir);
  return dir;
};

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

function makeFakeRepos() {
  const jobs = new Map<string, DownloadJobRecord>();
  const history = new Map<string, HistoryProgress>();
  const downloadJobs = {
    enqueue: (input: Record<string, unknown>) => {
      const record = {
        ...input,
        status: "queued",
        progressPercent: 0,
        retryCount: 0,
        attempt: 0,
        maxAttempts: 3,
      } as unknown as DownloadJobRecord;
      jobs.set(record.id, record);
    },
    get: (id: string) => jobs.get(id),
    listQueued: () => [...jobs.values()].filter((j) => j.status === "queued"),
    listRunning: () => [...jobs.values()].filter((j) => j.status === "running"),
    listPaused: () => [...jobs.values()].filter((j) => j.status === "aborted"),
    listCompleted: () => [...jobs.values()].filter((j) => j.status === "completed"),
    listFailed: () => [...jobs.values()].filter((j) => j.status === "failed"),
    listActive: () =>
      [...jobs.values()].filter((j) => j.status === "queued" || j.status === "running"),
    markRunning: (id: string) => {
      const j = jobs.get(id);
      if (j) jobs.set(id, { ...j, status: "running" });
      return undefined;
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
    complete: (id: string) => {
      const j = jobs.get(id);
      if (j) jobs.set(id, { ...j, status: "completed", progressPercent: 100 });
      return true;
    },
    fail: (id: string, msg: string) => {
      const j = jobs.get(id);
      if (j) jobs.set(id, { ...j, status: "failed", errorMessage: msg });
      return true;
    },
    pause: (id: string, msg?: string) => {
      const j = jobs.get(id);
      if (j)
        jobs.set(id, { ...j, status: "queued", failureKind: "interrupted", errorMessage: msg });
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
    upsertProgress: (input: {
      title: { id: string; kind: string; title: string };
      positionSeconds: number;
      durationSeconds?: number;
      completed?: boolean;
      createdAt?: string;
      updatedAt?: string;
    }) => {
      history.set(`${input.title.kind}:${input.title.id}`, {
        key: `${input.title.kind}:${input.title.id}`,
        titleId: input.title.id,
        mediaKind: input.title.kind as HistoryProgress["mediaKind"],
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

describe("phone-download-hls", () => {
  test("parses master playlist, selects fitting variant, rejects encrypted playlists, and writes local VOD", () => {
    const master = `#EXTM3U
#EXT-X-STREAM-INF:BANDWIDTH=2000000,RESOLUTION=1920x1080
1080p/index.m3u8
#EXT-X-STREAM-INF:BANDWIDTH=800000,RESOLUTION=1280x720
720p/index.m3u8
`;
    const parsedMaster = parseHlsPlaylist(master, "https://cdn.example.com/live/master.m3u8");
    expect(parsedMaster.kind).toBe("master");
    if (parsedMaster.kind !== "master") return;
    const chosen = selectHlsVariant(parsedMaster.variants, 720);
    expect(chosen?.uri).toBe("https://cdn.example.com/live/720p/index.m3u8");

    const encrypted = `#EXTM3U
#EXT-X-KEY:METHOD=AES-128,URI="https://cdn.example.com/key"
#EXTINF:4.0,
seg1.ts
`;
    expect(parseHlsPlaylist(encrypted, "https://cdn.example.com/m.m3u8")).toEqual({
      kind: "encrypted",
      method: "AES-128",
    });

    const local = buildLocalHlsPlaylist({
      targetDuration: 4,
      segments: [
        { file: "seg-00001.ts", duration: 4 },
        { file: "seg-00002.ts", duration: 3.5 },
      ],
    });
    expect(local).toContain("seg-00001.ts");
    expect(local).toContain("#EXT-X-ENDLIST");
  });
});

describe("phone-downloads", () => {
  test("blocks metered downloads when Wi-Fi only is enabled (default), allows when disabled, saves MP4 with Range & progress, and deletes cleanly", async () => {
    const root = makeTemp();
    const { downloadJobs, historyRepository, history } = makeFakeRepos();
    const mp4Bytes = new Uint8Array(1024).fill(42);
    const downloads = new PhoneDownloadManager({
      supported: true,
      downloadJobs,
      historyRepository,
      downloadsDir: join(root, "downloads"),
      prefsFile: join(root, "prefs.json"),
      reserveBytes: 1024,
      resolvesLocally: () => false,
      fetchImpl: async () =>
        new Response(mp4Bytes, {
          status: 200,
          headers: { "content-type": "video/mp4", "content-length": String(mp4Bytes.byteLength) },
        }),
      resolveStream: async () => ({
        providerId: "test",
        stream: {
          headers: {},
          timestamp: Date.now(),
          url: "https://cdn.example.com/movie.mp4",
          quality: "720p",
          isM3u8: false,
        },
      }),
    });

    const known = {
      lane: "screen" as const,
      title: { id: "1", type: "movie" as const, name: "Public Film" },
    };
    const blocked = await downloads.enqueue({
      known,
      title: known.title,
      episode: { season: 1, episode: 1 },
      metered: true,
      signal: new AbortController().signal,
    });
    expect(blocked.ok).toBe(false);
    if (!blocked.ok) expect(blocked.error).toContain("Wi-Fi");

    await downloads.setWifiOnly(false);
    const added = await downloads.enqueue({
      known,
      title: known.title,
      episode: { season: 1, episode: 1 },
      metered: true,
      signal: new AbortController().signal,
    });
    expect(added.ok).toBe(true);
    if (!added.ok) return;

    // Pause transitions to paused (aborted) and Resume requeues cleanly
    expect(downloads.pause(added.id)).toBe(true);
    expect((await downloads.list()).items[0]?.state).toBe("paused");
    expect(downloads.resume(added.id, false).ok).toBe(true);

    // Wait deterministically for the in-memory transfer task to finish.
    await downloads.waitForIdle();
    const list = await downloads.list();
    expect(list.items[0]?.state).toBe("completed");
    expect(list.usedBytes).toBeGreaterThanOrEqual(1024);

    // Offline Range request returns 206 Partial Content
    const ranged = downloads.serveMedia(
      added.id,
      "video.mp4",
      new Request(`http://127.0.0.1/d/${added.id}/video.mp4`, {
        headers: { range: "bytes=0-99" },
      }),
    );
    expect(ranged.status).toBe(206);
    expect((await ranged.arrayBuffer()).byteLength).toBe(100);

    // Offline playback info & progress updates history
    const playInfo = downloads.play(added.id);
    expect(playInfo?.media).toBe(`/d/${added.id}/video.mp4`);
    expect(
      downloads.recordProgress(added.id, { position: 95, duration: 100, state: "playing" }),
    ).toBe(true);
    expect(history.get("movie:1")?.completed).toBe(true);

    // Delete removes DB record and folder
    expect(await downloads.remove(added.id)).toBe(true);
    expect((await downloads.list()).items).toHaveLength(0);
  });

  test("saves plain unencrypted HLS segments locally without ffmpeg and retries transient segment errors", async () => {
    const root = makeTemp();
    const { downloadJobs, historyRepository } = makeFakeRepos();
    const segData = new Uint8Array(188).fill(0x47);
    let seg2Tries = 0;
    const downloads = new PhoneDownloadManager({
      supported: true,
      downloadJobs,
      historyRepository,
      downloadsDir: join(root, "downloads"),
      prefsFile: join(root, "prefs.json"),
      reserveBytes: 1024,
      resolvesLocally: () => false,
      fetchImpl: async (input) => {
        const url = String(input);
        if (url.endsWith("playlist.m3u8")) {
          return new Response(
            "#EXTM3U\n#EXT-X-TARGETDURATION:4\n#EXTINF:4.0,\nseg1.ts\n#EXTINF:4.0,\nseg2.ts\n#EXT-X-ENDLIST\n",
            { status: 200 },
          );
        }
        if (url.endsWith("seg2.ts") && seg2Tries++ === 0) {
          return new Response("boom", { status: 503 });
        }
        if (url.endsWith("subs.vtt")) {
          return new Response("WEBVTT\n\n00:00:00.000 --> 00:00:02.000\nHello\n", {
            status: 200,
            headers: { "content-type": "text/vtt" },
          });
        }
        return new Response(segData, { status: 200, headers: { "content-type": "video/mp2t" } });
      },
      resolveStream: async () => ({
        providerId: "test",
        stream: {
          url: "https://cdn.example.com/playlist.m3u8",
          subtitle: "https://cdn.example.com/subs.vtt",
          quality: "720p",
          isM3u8: true,
          headers: {},
          timestamp: Date.now(),
        },
      }),
    });

    const known = {
      lane: "anime" as const,
      title: { id: "3", type: "series" as const, name: "Plain HLS" },
    };
    const reqController = new AbortController();
    const added = await downloads.enqueue({
      known,
      title: known.title,
      episode: { season: 1, episode: 2 },
      metered: false,
      signal: reqController.signal,
    });
    expect(added.ok).toBe(true);
    if (!added.ok) return;
    // Simulate HTTP request completion aborting the enqueue signal before background transfer ends.
    reqController.abort();
    await downloads.waitForIdle();
    const playInfo = downloads.play(added.id);
    expect(playInfo?.kind).toBe("hls");
    expect(playInfo?.media).toBe(`/d/${added.id}/index.m3u8`);
    expect(playInfo?.subtitles).toHaveLength(1);
    expect(playInfo?.subtitles?.[0]?.src).toBe(`/d/${added.id}/sub-0.vtt`);
    const localPlaylist = await downloads
      .serveMedia(added.id, "index.m3u8", new Request(`http://127.0.0.1/d/${added.id}/index.m3u8`))
      .text();
    expect(localPlaylist).toContain("seg-00001.ts");
    expect(localPlaylist).toContain("seg-00002.ts");
    expect(localPlaylist).toContain("#EXT-X-ENDLIST");
  });

  test("sniffs extensionless HLS playlists instead of saving them as video.mp4", async () => {
    const root = makeTemp();
    const { downloadJobs, historyRepository } = makeFakeRepos();
    const segData = new Uint8Array(188).fill(0x47);
    const downloads = new PhoneDownloadManager({
      supported: true,
      downloadJobs,
      historyRepository,
      downloadsDir: join(root, "downloads"),
      prefsFile: join(root, "prefs.json"),
      reserveBytes: 1024,
      resolvesLocally: () => false,
      fetchImpl: async (input) => {
        const url = String(input);
        if (url.includes("/proxy?")) {
          return new Response(
            "#EXTM3U\n#EXT-X-TARGETDURATION:4\n#EXTINF:4.0,\nhttps://cdn.example.com/seg1.ts\n#EXT-X-ENDLIST\n",
            { status: 200, headers: { "content-type": "application/octet-stream" } },
          );
        }
        return new Response(segData, { status: 200, headers: { "content-type": "video/mp2t" } });
      },
      resolveStream: async () => ({
        providerId: "test",
        stream: {
          url: "https://cdn.example.com/proxy?id=775",
          quality: "720p",
          isM3u8: false,
          headers: {},
          timestamp: Date.now(),
        },
      }),
    });
    const known = {
      lane: "screen" as const,
      title: { id: "775", type: "movie" as const, name: "Extensionless HLS" },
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
    const playInfo = downloads.play(added.id);
    expect(playInfo?.kind).toBe("hls");
    expect(playInfo?.media).toBe(`/d/${added.id}/index.m3u8`);
  });

  test("refuses encrypted HLS streams honestly", async () => {
    const root = makeTemp();
    const { downloadJobs, historyRepository } = makeFakeRepos();
    const downloads = new PhoneDownloadManager({
      supported: true,
      downloadJobs,
      historyRepository,
      downloadsDir: join(root, "downloads"),
      prefsFile: join(root, "prefs.json"),
      reserveBytes: 1024,
      resolvesLocally: () => false,
      fetchImpl: async () =>
        new Response(
          '#EXTM3U\n#EXT-X-KEY:METHOD=AES-128,URI="https://cdn.example.com/k"\n#EXTINF:4,\na.ts\n',
          { status: 200 },
        ),
      resolveStream: async () => ({
        providerId: "test",
        stream: {
          url: "https://cdn.example.com/video.m3u8",
          quality: "720p",
          isM3u8: true,
          headers: {},
          timestamp: Date.now(),
        },
      }),
    });
    const known = {
      lane: "screen" as const,
      title: { id: "2", type: "movie" as const, name: "DRM Film" },
    };
    const result = await downloads.enqueue({
      known,
      title: known.title,
      episode: { season: 1, episode: 1 },
      metered: false,
      signal: new AbortController().signal,
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toContain("encrypted");
  });

  test("reports supported:false and refuses add when downloads are unavailable (browser / iPhone)", async () => {
    const answers = createPhoneAnswers({
      library: {} as never,
      playback: {} as never,
      shelf: {} as never,
      settings: { read: () => ({}) as never, change: async () => null },
    });
    const listRes = await answers(
      new Request("http://127.0.0.1:8486/api/downloads"),
      {},
      "dev",
      new AbortController().signal,
    );
    expect((await listRes.json()) as { supported: boolean }).toMatchObject({ supported: false });

    const addRes = await answers(
      new Request("http://127.0.0.1:8486/api/downloads/add", { method: "POST" }),
      { key: "screen:movie:1" },
      "dev",
      new AbortController().signal,
    );
    expect(addRes.status).toBe(400);
  });
});
