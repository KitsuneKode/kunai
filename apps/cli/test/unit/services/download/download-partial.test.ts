import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { matchPartial, openAttemptFolder, partialKey } from "@/services/download/download-partial";
import { DownloadService } from "@/services/download/DownloadService";
import type { ConfigService } from "@/services/persistence/ConfigService";
import { DownloadJobsRepository, openKunaiDatabase, runMigrations } from "@kunai/storage";

/** Above every pid limit, so the system always answers "no such process". */
const GONE_PID = 2 ** 30;

let tempDir: string;

beforeEach(() => {
  tempDir = mkdtempSync(join(tmpdir(), "kunai-partial-"));
});

afterEach(() => {
  rmSync(tempDir, { recursive: true, force: true });
});

const source = { providerId: "vidlink", streamUrl: "https://cdn.test/a/index.m3u8?id=7&token=one" };

describe("partial key", () => {
  test("ignores a new token but not a different file, source or quality", () => {
    const key = partialKey(source);
    expect(
      partialKey({ ...source, streamUrl: "https://cdn.test/a/index.m3u8?token=two&id=7" }),
    ).toBe(key);
    for (const other of [
      { ...source, streamUrl: "https://cdn.test/a/index.m3u8?id=8&token=one" },
      { ...source, streamUrl: "https://cdn.test/b/index.m3u8?id=7" },
      { ...source, streamUrl: "https://other.test/a/index.m3u8?id=7" },
      { ...source, providerId: "vidrock" },
      { ...source, quality: "720p" },
    ]) {
      expect(partialKey(other)).not.toBe(key);
    }
  });
});

describe("attempt folder", () => {
  function leftOver(writer: number): string {
    const folder = join(tempDir, "job.claim-1");
    mkdirSync(folder);
    writeFileSync(join(folder, "media.mp4.part"), "half a film");
    writeFileSync(join(folder, "media.mp4.ytdl"), "{}");
    writeFileSync(join(folder, "media.temp.mp4"), "broken merge");
    writeFileSync(join(folder, "subtitle.srt"), "old");
    writeFileSync(
      join(folder, "partial.json"),
      JSON.stringify({ key: partialKey(source), writer }),
    );
    return folder;
  }

  test("takes over the partial files of an attempt whose process is gone", async () => {
    const previous = leftOver(GONE_PID);
    const next = join(tempDir, "job.claim-2");
    await openAttemptFolder(next, previous);
    expect(existsSync(previous)).toBe(false);
    expect(readdirSync(next).toSorted()).toEqual([
      "media.mp4.part",
      "media.mp4.ytdl",
      "partial.json",
    ]);
    expect(await matchPartial(next, source)).toBe(true);
    expect(readFileSync(join(next, "media.mp4.part"), "utf8")).toBe("half a film");
  });

  test("starts over while the old process may still be writing", async () => {
    const next = join(tempDir, "job.claim-2");
    await openAttemptFolder(next, leftOver(process.pid));
    expect(readdirSync(next)).toEqual([]);
  });

  test("starts over when the source now offers a different file", async () => {
    const next = join(tempDir, "job.claim-2");
    await openAttemptFolder(next, leftOver(GONE_PID));
    expect(await matchPartial(next, { ...source, providerId: "vidrock" })).toBe(false);
    expect(readdirSync(next)).toEqual([]);
  });

  test("never moves or removes a folder it did not name", async () => {
    const mine = join(tempDir, "Films");
    mkdirSync(mine);
    writeFileSync(join(mine, "keep.mkv"), "keep");
    await openAttemptFolder(join(tempDir, "job.claim-2"), mine);
    expect(readdirSync(mine)).toEqual(["keep.mkv"]);
  });
});

describe("a download that stops", () => {
  let db: ReturnType<typeof openKunaiDatabase>;
  let repo: DownloadJobsRepository;
  let spawnSpy: ReturnType<typeof spyOn>;
  /** What each yt-dlp run found in its folder when it started. */
  let found: string[][];

  beforeEach(() => {
    db = openKunaiDatabase(join(tempDir, "data.sqlite"));
    runMigrations(db, "data");
    repo = new DownloadJobsRepository(db);
    found = [];
    spawnSpy = spyOn(Bun, "spawn");
  });

  afterEach(() => {
    spawnSpy.mockRestore();
    db.close();
  });

  function buildService(stderr: string, isMachineOffline = false): DownloadService {
    spawnSpy.mockImplementation((command: string[]) => {
      const output = command[command.indexOf("-o") + 1] ?? "";
      found.push(readdirSync(join(output, "..")).toSorted());
      writeFileSync(`${output}.part`, "half a film");
      return {
        pid: GONE_PID,
        stdout: new Response("").body,
        stderr: new Response(stderr).body,
        exited: Promise.resolve(1),
        kill() {},
      };
    });
    return new DownloadService({
      repo,
      titleAliases: { upsertAliases() {} },
      // SAFETY: test stub, only the settings a download reads.
      config: {
        downloadsEnabled: true,
        downloadPath: join(tempDir, "downloads"),
        offlineArtworkCacheEnabled: false,
        offlineFreeSpaceReserveBytes: 0,
        offlineUnknownEpisodeEstimateBytes: 1,
      } as ConfigService,
      ytDlpAvailable: true,
      ffprobeAvailable: false,
      isMachineOffline: async () => isMachineOffline,
      resolveDownloadStream: async () => ({
        providerId: "vidlink",
        stream: { url: source.streamUrl, headers: {}, timestamp: 1 },
      }),
      logger: {
        debug() {},
        info() {},
        warn() {},
        error() {},
        fatal() {},
        child() {
          return this;
        },
      },
    });
  }

  const film = {
    title: { id: "tmdb:1", type: "movie", name: "Sintel" },
    providerId: "vidlink",
  } as const;

  test("continues on the next attempt from the bytes it already has", async () => {
    const service = buildService("ERROR: Connection reset by peer");
    const job = await service.enqueue(film);
    await service.processNextQueued();
    expect(repo.get(job.id)?.retryCount).toBe(1);

    db.run("UPDATE download_jobs SET next_retry_at = NULL");
    await service.processNextQueued();
    expect(found).toEqual([[], ["media.mp4.part", "partial.json"]]);
  });

  test("waits without spending an attempt while the computer is offline", async () => {
    const service = buildService("ERROR: Temporary failure in name resolution", true);
    const job = await service.enqueue(film);
    await service.processNextQueued();
    const waiting = repo.get(job.id);
    expect(waiting?.status).toBe("queued");
    expect(waiting?.retryCount).toBe(0);
    expect(waiting?.errorMessage).toContain("Waiting for your connection");
    expect(existsSync(join(waiting?.stagingDir ?? "", "media.mp4.part"))).toBe(true);
  });

  test.each(["abort", "delete"] as const)("%s removes the bytes it kept", async (action) => {
    const service = buildService("ERROR: Connection reset by peer");
    const job = await service.enqueue(film);
    await service.processNextQueued();
    const folder = repo.get(job.id)?.stagingDir ?? "";
    expect(existsSync(folder)).toBe(true);
    if (action === "abort") await service.abort(job.id);
    else await service.deleteJob(job.id);
    expect(existsSync(folder)).toBe(false);
  });

  test("a failure that will not get better leaves nothing behind", async () => {
    const service = buildService("ERROR: Unsupported URL");
    const job = await service.enqueue(film);
    await service.processNextQueued();
    expect(repo.get(job.id)?.status).toBe("failed");
    expect(existsSync(repo.get(job.id)?.stagingDir ?? "")).toBe(false);
  });
});
