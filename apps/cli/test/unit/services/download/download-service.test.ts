import { afterEach, beforeEach, describe, expect, mock, spyOn, test } from "bun:test";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import * as nativeFs from "node:fs";
import * as fsPromises from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import * as reservedCopy from "@/infra/fs/reserved-file-copy";
import type { DiagnosticEventInput } from "@/services/diagnostics/diagnostic-event";
import {
  ADDON_DOWNLOAD_REFUSAL,
  DownloadEnqueueRejectedError,
  DownloadService,
  type DownloadResolveResult,
} from "@/services/download/DownloadService";
import * as artworkCache from "@/services/offline/offline-artwork-cache";
import type { ConfigService } from "@/services/persistence/ConfigService";
import {
  DownloadJobsRepository,
  OfflineAssetsRepository,
  openKunaiDatabase,
  runMigrations,
} from "@kunai/storage";

import { downloadStream } from "../../../support/download-stream";
import { waitUntil as sharedWaitUntil } from "../../../support/wait-until";

const encoder = new TextEncoder();
const originalFetch = globalThis.fetch;

describe("DownloadService", () => {
  let tempDir: string;
  let db: ReturnType<typeof openKunaiDatabase>;
  let repo: DownloadJobsRepository;
  let spawnSpy: ReturnType<typeof spyOn>;
  let whichSpy: ReturnType<typeof spyOn>;

  beforeEach(() => {
    tempDir = mkdtempSync(join(tmpdir(), "kunai-download-service-"));
    db = openKunaiDatabase(join(tempDir, "data.sqlite"));
    runMigrations(db, "data");
    repo = new DownloadJobsRepository(db);
    spawnSpy = spyOn(Bun, "spawn");
    // Default: never call through to a real binary. Unit tests that exercise
    // the download worker stub spawn themselves; a missing stub used to
    // spawn host yt-dlp (ENOENT on a fresh machine, a real download in CI).
    spawnSpy.mockImplementation((command: string[]) => {
      throw new Error(
        `DownloadService unit tests must stub Bun.spawn; refusing ${String(command[0] ?? "unknown")}`,
      );
    });
    whichSpy = spyOn(Bun, "which");
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    spawnSpy.mockRestore();
    whichSpy.mockRestore();
    // Close before removing: Windows refuses to delete a file that still has an
    // open handle, and SQLite in WAL mode keeps `-shm` mapped until close().
    db.close();
    rmSync(tempDir, { recursive: true, force: true });
    mock.restore();
  });

  async function completedRemovalFixture() {
    const service = buildService({
      repo,
      downloadsEnabled: true,
      ytDlpAvailable: true,
      downloadPath: tempDir,
    });
    const job = await service.enqueue({
      title: { id: "tmdb:cleanup", type: "movie", name: "Cleanup fixture" },
      providerId: "vidking",
    });
    const at = new Date().toISOString();
    const claim = repo.markRunning(job.id, at)!;
    writeFileSync(job.outputPath, "owned download bytes");
    repo.complete(job.id, at, claim);
    const assets = new OfflineAssetsRepository(db);
    assets.upsertPlayable({
      titleId: job.titleId,
      titleName: job.titleName,
      mediaKind: "movie",
      profileKey: "test",
      originJobId: job.id,
      filePath: job.outputPath,
      state: "ready",
      updatedAt: at,
    });
    return { service, job, assets };
  }

  test("failed artifact removal retains the job and asset without a deleted event", async () => {
    const { service, job, assets } = await completedRemovalFixture();
    const events: string[] = [];
    service.onEvent((event) => events.push(event.type));
    const denied = Object.assign(new Error("permission denied"), { code: "EACCES" });
    const asyncRemove = fsPromises.rm;
    const syncRemove = nativeFs.rmSync;
    const a = spyOn(fsPromises, "rm").mockImplementation((path, options) =>
      path === job.outputPath ? Promise.reject(denied) : asyncRemove(path, options),
    );
    const b = spyOn(nativeFs, "rmSync").mockImplementation((path, options) => {
      if (path === job.outputPath) throw denied;
      syncRemove(path, options);
    });
    try {
      const result = await service.deleteJob(job.id, { deleteArtifact: true });
      expect(repo.get(job.id)?.status).toBe("completed");
      expect(assets.listTitleAssets(job.titleId)).toHaveLength(1);
      expect(nativeFs.readFileSync(job.outputPath, "utf8")).toBe("owned download bytes");
      expect(events).not.toContain("deleted");
      expect(result).toMatchObject({ status: "retained", jobId: job.id });
    } finally {
      a.mockRestore();
      b.mockRestore();
    }
  });

  test("deleted is emitted only after the job and asset deletion commits", async () => {
    const { service, job, assets } = await completedRemovalFixture();
    const observed: Array<{ jobExists: boolean; assetCount: number }> = [];
    service.onEvent((event) => {
      if (event.type === "deleted")
        observed.push({
          jobExists: Boolean(repo.get(job.id)),
          assetCount: assets.listTitleAssets(job.titleId).length,
        });
    });
    const result = await service.deleteJob(job.id, { deleteArtifact: true });
    expect(observed).toEqual([{ jobExists: false, assetCount: 0 }]);
    expect(existsSync(job.outputPath)).toBe(false);
    expect(result).toEqual({ status: "deleted", jobId: job.id });
  });

  test("a failed job deletion rolls asset removal back and emits no deleted event", async () => {
    const { service, job, assets } = await completedRemovalFixture();
    db.exec(
      "CREATE TRIGGER refuse_job_removal BEFORE DELETE ON download_jobs BEGIN SELECT RAISE(ABORT, 'fixture storage failure'); END",
    );
    const events: string[] = [];
    service.onEvent((event) => events.push(event.type));
    await expect(service.deleteJob(job.id)).rejects.toThrow("fixture storage failure");
    expect(repo.get(job.id)).toBeDefined();
    expect(assets.listTitleAssets(job.titleId)).toHaveLength(1);
    expect(events).not.toContain("deleted");
    expect(existsSync(job.outputPath)).toBe(true);
  });

  test("a same-timestamp retry invalidates a completed delete snapshot", async () => {
    const { service, job } = await completedRemovalFixture();
    const get = repo.get.bind(repo);
    const read = spyOn(repo, "get").mockImplementationOnce((id) => {
      const snapshot = get(id)!;
      repo.requeue(id, snapshot.updatedAt);
      return snapshot;
    });
    try {
      const result = await service.deleteJob(job.id, { deleteArtifact: true });
      expect(get(job.id)?.status).toBe("queued");
      expect(nativeFs.readFileSync(job.outputPath, "utf8")).toBe("owned download bytes");
      expect(result).toMatchObject({ status: "retained", jobId: job.id });
    } finally {
      read.mockRestore();
    }
  });

  test("a stale delete snapshot cannot remove a newly claimed job or its files", async () => {
    const { service, job } = await completedRemovalFixture();
    const get = repo.get.bind(repo);
    const read = spyOn(repo, "get").mockImplementationOnce((id) => {
      const snapshot = get(id);
      const at = new Date().toISOString();
      repo.requeue(id, at);
      repo.markRunning(id, at);
      return snapshot;
    });
    try {
      const result = await service.deleteJob(job.id, { deleteArtifact: true });
      expect(get(job.id)?.status).toBe("running");
      expect(nativeFs.readFileSync(job.outputPath, "utf8")).toBe("owned download bytes");
      expect(result).toMatchObject({ status: "retained", jobId: job.id });
    } finally {
      read.mockRestore();
    }
  });

  test("a recovered worker cannot launch or publish into its successor's attempt", async () => {
    const resolving = Promise.withResolvers<void>();
    const retiredResolve = Promise.withResolvers<DownloadResolveResult>();
    const childStarted = Promise.withResolvers<void>();
    const childExit = Promise.withResolvers<number>();
    const secondDb = openKunaiDatabase(join(tempDir, "data.sqlite"));
    const secondRepo = new DownloadJobsRepository(secondDb);
    const events: string[] = [];
    const retired = buildService({
      repo,
      downloadsEnabled: true,
      ytDlpAvailable: true,
      downloadPath: tempDir,
      resolveDownloadStream: async () => {
        resolving.resolve();
        return retiredResolve.promise;
      },
    });
    retired.onEvent((event) => events.push(event.type));
    const successor = buildService({
      repo: secondRepo,
      downloadsEnabled: true,
      ytDlpAvailable: true,
      downloadPath: tempDir,
      resolveDownloadStream: async () => ({
        stream: { url: "https://example.com/successor.mp4", headers: {}, timestamp: 0 },
        providerId: "vidking",
        selectionChanged: false,
      }),
    });
    spawnSpy.mockImplementation((command: string[]) => {
      const current = command.at(-1)!.includes("successor");
      writeFileSync(
        command[command.indexOf("-o") + 1]!,
        current ? "successor bytes" : "retired bytes",
      );
      if (current) childStarted.resolve();
      // SAFETY: controlled child exposes exactly the subprocess surface consumed here.
      return {
        stdout: streamOf(""),
        stderr: streamOf(""),
        exited: current ? childExit.promise : Promise.resolve(0),
        kill() {},
      } as never;
    });
    const job = await retired.enqueue({
      title: { id: "tmdb:777", type: "movie", name: "Lease replacement" },
      providerId: "vidking",
    });
    const oldWork = retired.processNextQueued();
    await resolving.promise;
    const observed = secondRepo.get(job.id)!;
    const recovered = secondRepo.claimRunningForRecovery(
      job.id,
      observed.lastHeartbeatAt,
      new Date().toISOString(),
      observed.claimGeneration ?? 0,
    );
    expect(recovered).toBeTruthy();
    secondRepo.scheduleRetry(
      job.id,
      "interrupted",
      new Date().toISOString(),
      new Date().toISOString(),
      recovered!,
    );
    const newWork = successor.processNextQueued();
    let launchCount = 0;
    let status: string | undefined;
    let published = false;
    try {
      await childStarted.promise;
      retiredResolve.resolve({
        stream: { url: "https://example.com/retired.mp4", headers: {}, timestamp: 0 },
        providerId: "vidking",
        selectionChanged: false,
      });
      await oldWork;
      launchCount = spawnSpy.mock.calls.length;
      status = secondRepo.get(job.id)?.status;
      published = existsSync(job.outputPath);
    } finally {
      childExit.resolve(0);
      await Promise.allSettled([oldWork, newWork]);
      secondDb.close();
    }
    expect(launchCount).toBe(1);
    expect(status).toBe("running");
    expect(published).toBe(false);
    expect(events).not.toContain("complete");
    expect(repo.get(job.id)?.status).toBe("completed");
    expect(await Bun.file(job.outputPath).text()).toBe("successor bytes");
  });

  test("a replacement immediately after hard-link publication is never adopted", async () => {
    const originalLink = nativeFs.linkSync;
    const link = spyOn(nativeFs, "linkSync").mockImplementation((source, destination) => {
      originalLink(source, destination);
      nativeFs.renameSync(destination, join(tempDir, "original-hard-link"));
      writeFileSync(destination, "user-owned replacement");
    });
    spawnSpy.mockImplementation((command: string[]) => {
      writeFileSync(command[command.indexOf("-o") + 1]!, "download bytes");
      // SAFETY: controlled child supplies the consumed subprocess surface.
      return {
        stdout: streamOf(""),
        stderr: streamOf(""),
        exited: Promise.resolve(0),
        kill() {},
      } as never;
    });
    const service = buildService({
      repo,
      downloadsEnabled: true,
      ytDlpAvailable: true,
      downloadPath: tempDir,
    });
    const job = await service.enqueue({
      title: { id: "tmdb:783", type: "movie", name: "Replaced hard link" },
      providerId: "vidking",
      stream: downloadStream("vidking", {
        url: "https://example.com/video.mp4",
        headers: {},
        timestamp: 0,
      }),
    });
    const events: string[] = [];
    service.onEvent((event) => events.push(event.type));
    try {
      await expect(service.processQueue()).rejects.toThrow("destination changed");
      expect(repo.get(job.id)?.status).toBe("running");
      expect(events).not.toContain("complete");
      expect(await Bun.file(job.outputPath).text()).toBe("user-owned replacement");
    } finally {
      link.mockRestore();
    }
  });

  test("publishes through a reserved descriptor when hard links are unavailable", async () => {
    const link = spyOn(nativeFs, "linkSync").mockImplementation(() => {
      throw Object.assign(new Error("links unavailable"), { code: "EXDEV" });
    });
    const copy = spyOn(reservedCopy, "copyToReservedFile");
    const service = buildService({
      repo,
      downloadsEnabled: true,
      ytDlpAvailable: true,
      downloadPath: tempDir,
    });
    spawnSpy.mockImplementation((command: string[]) => {
      writeFileSync(command[command.indexOf("-o") + 1]!, "copied media bytes");
      // SAFETY: controlled child supplies the consumed subprocess surface.
      return {
        stdout: streamOf(""),
        stderr: streamOf(""),
        exited: Promise.resolve(0),
        kill() {},
      } as never;
    });
    try {
      const job = await service.enqueue({
        title: { id: "tmdb:778", type: "movie", name: "Copy fallback" },
        providerId: "vidking",
        stream: downloadStream("vidking", {
          url: "https://example.com/copy.mp4",
          headers: {},
          timestamp: 0,
        }),
      });
      await service.processQueue();
      expect(copy).toHaveBeenCalledTimes(1);
      expect(repo.get(job.id)?.status).toBe("completed");
      expect(repo.get(job.id)?.publicationPending).toBe(false);
      expect(await Bun.file(job.outputPath).text()).toBe("copied media bytes");
    } finally {
      copy.mockRestore();
      link.mockRestore();
    }
  });

  test("a displaced copy cannot overwrite or delete its successor's published file", async () => {
    const entered = Promise.withResolvers<void>();
    const resume = Promise.withResolvers<void>();
    const originalCopy = reservedCopy.copyToReservedFile;
    let copyCount = 0;
    const link = spyOn(nativeFs, "linkSync").mockImplementation(() => {
      throw Object.assign(new Error("links unavailable"), { code: "EXDEV" });
    });
    const copy = spyOn(reservedCopy, "copyToReservedFile").mockImplementation(async (...args) => {
      copyCount += 1;
      if (copyCount === 1) {
        entered.resolve();
        await resume.promise;
      }
      return originalCopy(...args);
    });
    let spawns = 0;
    spawnSpy.mockImplementation((command: string[]) => {
      writeFileSync(
        command[command.indexOf("-o") + 1]!,
        ++spawns === 1 ? "retired copy" : "successor copy",
      );
      // SAFETY: controlled child supplies the consumed subprocess surface.
      return {
        stdout: streamOf(""),
        stderr: streamOf(""),
        exited: Promise.resolve(0),
        kill() {},
      } as never;
    });
    const old = buildService({
      repo,
      downloadsEnabled: true,
      ytDlpAvailable: true,
      downloadPath: tempDir,
    });
    const completed: string[] = [];
    old.onEvent((event) => {
      if (event.type === "complete") completed.push(event.jobId);
    });
    const job = await old.enqueue({
      title: { id: "tmdb:779", type: "movie", name: "Copy takeover" },
      providerId: "vidking",
      stream: downloadStream("vidking", {
        url: "https://example.com/copy.mp4",
        headers: {},
        timestamp: 0,
      }),
    });
    const work = old.processNextQueued();
    const secondDb = openKunaiDatabase(join(tempDir, "data.sqlite"));
    const secondRepo = new DownloadJobsRepository(secondDb);
    try {
      await entered.promise;
      expect(secondRepo.get(job.id)?.publicationPending).toBe(true);
      secondDb
        .query("UPDATE download_jobs SET last_heartbeat_at = ? WHERE id = ?")
        .run(new Date(Date.now() - 120_000).toISOString(), job.id);
      const recovery = buildService({
        repo: secondRepo,
        downloadsEnabled: false,
        ytDlpAvailable: false,
        downloadPath: tempDir,
      });
      await recovery.processQueue();
      expect(secondRepo.get(job.id)?.status).toBe("queued");
      expect(secondRepo.get(job.id)?.publicationPending).toBe(false);
      const next = buildService({
        repo: secondRepo,
        downloadsEnabled: true,
        ytDlpAvailable: true,
        downloadPath: tempDir,
      });
      await next.processNextQueued();
      expect(secondRepo.get(job.id)?.status).toBe("completed");
      resume.resolve();
      await work;
      expect(await Bun.file(job.outputPath).text()).toBe("successor copy");
      expect(completed).toHaveLength(0);
    } finally {
      resume.resolve();
      await Promise.allSettled([work]);
      secondDb.close();
      copy.mockRestore();
      link.mockRestore();
    }
  });

  test("a user replacement during copy is preserved and never advertised as completed", async () => {
    const entered = Promise.withResolvers<void>();
    const resume = Promise.withResolvers<void>();
    const originalCopy = reservedCopy.copyToReservedFile;
    const link = spyOn(nativeFs, "linkSync").mockImplementation(() => {
      throw Object.assign(new Error("links unavailable"), { code: "EXDEV" });
    });
    const copy = spyOn(reservedCopy, "copyToReservedFile").mockImplementation(async (...args) => {
      entered.resolve();
      await resume.promise;
      return originalCopy(...args);
    });
    spawnSpy.mockImplementation((command: string[]) => {
      writeFileSync(command[command.indexOf("-o") + 1]!, "download bytes");
      // SAFETY: controlled child supplies the consumed subprocess surface.
      return {
        stdout: streamOf(""),
        stderr: streamOf(""),
        exited: Promise.resolve(0),
        kill() {},
      } as never;
    });
    const service = buildService({
      repo,
      downloadsEnabled: true,
      ytDlpAvailable: true,
      downloadPath: tempDir,
    });
    const events: string[] = [];
    service.onEvent((event) => events.push(event.type));
    const job = await service.enqueue({
      title: { id: "tmdb:780", type: "movie", name: "User replacement" },
      providerId: "vidking",
      stream: downloadStream("vidking", {
        url: "https://example.com/copy.mp4",
        headers: {},
        timestamp: 0,
      }),
    });
    const work = service.processNextQueued();
    try {
      await entered.promise;
      nativeFs.renameSync(job.outputPath, join(tempDir, "old-reservation"));
      writeFileSync(job.outputPath, "user-owned replacement");
      resume.resolve();
      await expect(work).rejects.toThrow("destination changed");
      expect(await Bun.file(job.outputPath).text()).toBe("user-owned replacement");
      expect(repo.get(job.id)?.status).toBe("running");
      expect(repo.get(job.id)?.publicationPending).toBe(true);
      expect(events).not.toContain("complete");
      const following = await service.enqueue({
        title: { id: "tmdb:785", type: "movie", name: "Following recovery" },
        providerId: "vidking",
        stream: downloadStream("vidking", {
          url: "https://example.com/next.mp4",
          headers: {},
          timestamp: 0,
        }),
      });
      db.query("UPDATE download_jobs SET last_heartbeat_at = ? WHERE id = ?").run(
        new Date(Date.now() - 120_000).toISOString(),
        job.id,
      );
      await service.processQueue();
      expect(repo.get(job.id)?.status).toBe("failed");
      expect(repo.get(job.id)?.publicationPending).toBe(false);
      expect(repo.get(following.id)?.status).toBe("completed");
      expect(await Bun.file(job.outputPath).text()).toBe("user-owned replacement");
    } finally {
      resume.resolve();
      await Promise.allSettled([work]);
      copy.mockRestore();
      link.mockRestore();
    }
  });

  test("abort lets the copying worker clear publication before releasing its claim", async () => {
    const entered = Promise.withResolvers<void>();
    const resume = Promise.withResolvers<void>();
    const originalCopy = reservedCopy.copyToReservedFile;
    const link = spyOn(nativeFs, "linkSync").mockImplementation(() => {
      throw Object.assign(new Error("links unavailable"), { code: "EXDEV" });
    });
    const copy = spyOn(reservedCopy, "copyToReservedFile").mockImplementation(async (...args) => {
      entered.resolve();
      await resume.promise;
      return originalCopy(...args);
    });
    whichSpy.mockImplementation((name: string) => (name === "ffprobe" ? "/stub/ffprobe" : null));
    spawnSpy.mockImplementation((command: string[]) => {
      if (command[0] !== "ffprobe")
        writeFileSync(command[command.indexOf("-o") + 1]!, "download bytes");
      // SAFETY: controlled children supply the consumed subprocess surface.
      return {
        stdout: streamOf(command[0] === "ffprobe" ? "60" : ""),
        stderr: streamOf(""),
        exited: Promise.resolve(0),
        kill() {},
      } as never;
    });
    const service = buildService({
      repo,
      downloadsEnabled: true,
      ytDlpAvailable: true,
      downloadPath: tempDir,
      ffprobeAvailable: true,
    });
    const job = await service.enqueue({
      title: { id: "tmdb:786", type: "movie", name: "Cancel copy" },
      providerId: "vidking",
      stream: downloadStream("vidking", {
        url: "https://example.com/copy.mp4",
        headers: {},
        timestamp: 0,
      }),
    });
    const work = service.processNextQueued();
    const settled = Promise.allSettled([work]);
    try {
      await entered.promise;
      await service.abort(job.id);
      expect(repo.get(job.id)?.status).toBe("running");
      resume.resolve();
      await work;
      expect(repo.get(job.id)?.status).toBe("aborted");
      expect(repo.get(job.id)?.publicationPending).toBe(false);
      expect(existsSync(job.outputPath)).toBe(false);
      await service.deleteJob(job.id);
      expect(repo.get(job.id)).toBeUndefined();
    } finally {
      resume.resolve();
      await settled;
      copy.mockRestore();
      link.mockRestore();
    }
  });

  test("shutdown preserves an incomplete copy when cleanup is denied", async () => {
    const entered = Promise.withResolvers<void>();
    const interrupted = Promise.withResolvers<void>();
    const link = spyOn(nativeFs, "linkSync").mockImplementation(() => {
      throw Object.assign(new Error("links unavailable"), { code: "EXDEV" });
    });
    const copy = spyOn(reservedCopy, "copyToReservedFile").mockImplementation(
      async (_source, _reservation, signal) => {
        signal?.addEventListener("abort", () => interrupted.resolve(), { once: true });
        entered.resolve();
        await interrupted.promise;
        throw new Error("copy interrupted");
      },
    );
    spawnSpy.mockImplementation((command: string[]) => {
      writeFileSync(command[command.indexOf("-o") + 1]!, "download bytes");
      // SAFETY: controlled child supplies the consumed subprocess surface.
      return {
        stdout: streamOf(""),
        stderr: streamOf(""),
        exited: Promise.resolve(0),
        kill() {},
      } as never;
    });
    const service = buildService({
      repo,
      downloadsEnabled: true,
      ytDlpAvailable: true,
      downloadPath: tempDir,
    });
    const job = await service.enqueue({
      title: { id: "tmdb:782", type: "movie", name: "Interrupted copy" },
      providerId: "vidking",
      stream: downloadStream("vidking", {
        url: "https://example.com/copy.mp4",
        headers: {},
        timestamp: 0,
      }),
    });
    const work = service.processNextQueued();
    const settled = Promise.allSettled([work]);
    const unlink = spyOn(nativeFs, "unlinkSync").mockImplementation(() => {
      throw Object.assign(new Error("cleanup denied"), { code: "EACCES" });
    });
    try {
      await entered.promise;
      await service.pauseActiveJobsForShutdown();
      expect((await settled)[0]?.status).toBe("rejected");
      expect(repo.get(job.id)?.publicationPending).toBe(true);
      expect(repo.get(job.id)?.status).toBe("running");
      expect(existsSync(job.outputPath)).toBe(true);
    } finally {
      interrupted.resolve();
      await settled;
      unlink.mockRestore();
      copy.mockRestore();
      link.mockRestore();
    }
  });

  test("a download pass keeps its worker budget until the next pass", async () => {
    let limit = 5;
    const service = buildService({
      repo,
      downloadsEnabled: true,
      ytDlpAvailable: true,
      downloadPath: tempDir,
      // SAFETY: test stub supplies the paths, admission and live worker setting.
      configService: {
        downloadsEnabled: true,
        downloadPath: tempDir,
        get maxConcurrentDownloads() {
          const previous = limit;
          limit = 1;
          return previous;
        },
      } as ConfigService,
    });
    const fragments: number[] = [];
    spawnSpy.mockImplementation((command: string[]) => {
      fragments.push(Number(command[command.indexOf("--concurrent-fragments") + 1]));
      writeFileSync(command[command.indexOf("-o") + 1]!, "download bytes");
      // SAFETY: controlled child supplies the consumed subprocess surface.
      return {
        stdout: streamOf(""),
        stderr: streamOf(""),
        exited: Promise.resolve(0),
        kill() {},
      } as never;
    });
    for (const id of ["801", "802"]) {
      await service.enqueue({
        title: { id: "tmdb:" + id, type: "movie", name: "Budget " + id },
        providerId: "vidking",
        stream: downloadStream("vidking", {
          url: "https://example.com/" + id + ".m3u8",
          headers: {},
          timestamp: 0,
        }),
      });
      await service.processQueue();
    }
    expect(fragments).toEqual([4, 8]);
  });

  test("deleting a completed job refuses a replaced file and keeps its record", async () => {
    const service = buildService({
      repo,
      downloadsEnabled: true,
      ytDlpAvailable: true,
      downloadPath: tempDir,
    });
    spawnSpy.mockImplementation((command: string[]) => {
      writeFileSync(command[command.indexOf("-o") + 1]!, "download bytes");
      // SAFETY: controlled child supplies the consumed subprocess surface.
      return {
        stdout: streamOf(""),
        stderr: streamOf(""),
        exited: Promise.resolve(0),
        kill() {},
      } as never;
    });
    const job = await service.enqueue({
      title: { id: "tmdb:781", type: "movie", name: "Delete replacement" },
      providerId: "vidking",
      stream: downloadStream("vidking", {
        url: "https://example.com/copy.mp4",
        headers: {},
        timestamp: 0,
      }),
    });
    await service.processQueue();
    nativeFs.renameSync(job.outputPath, join(tempDir, "completed-original"));
    writeFileSync(job.outputPath, "user-owned replacement");
    expect(await service.deleteJob(job.id, { deleteArtifact: true })).toMatchObject({
      status: "retained",
      jobId: job.id,
      reason: expect.stringContaining("destination changed"),
    });
    expect(repo.get(job.id)).toBeDefined();
    expect(await Bun.file(job.outputPath).text()).toBe("user-owned replacement");
    await service.deleteJob(job.id);
    expect(repo.get(job.id)).toBeUndefined();
    expect(await Bun.file(job.outputPath).text()).toBe("user-owned replacement");
  });

  test("recovers a hard link whose publication marker failed to commit", async () => {
    const service = buildService({
      repo,
      downloadsEnabled: true,
      ytDlpAvailable: true,
      downloadPath: tempDir,
    });
    spawnSpy.mockImplementation((command: string[]) => {
      writeFileSync(command[command.indexOf("-o") + 1]!, "linked bytes");
      // SAFETY: controlled child supplies the consumed subprocess surface.
      return {
        stdout: streamOf(""),
        stderr: streamOf(""),
        exited: Promise.resolve(0),
        kill() {},
      } as never;
    });
    const job = await service.enqueue({
      title: { id: "tmdb:782", type: "movie", name: "Marker recovery" },
      providerId: "vidking",
      stream: downloadStream("vidking", {
        url: "https://example.com/video.mp4",
        headers: {},
        timestamp: 0,
      }),
    });
    const marker = spyOn(repo, "setPublication").mockImplementation(() => {
      throw new Error("publication metadata unavailable");
    });
    try {
      await expect(service.processQueue()).rejects.toThrow("publication metadata unavailable");
    } finally {
      marker.mockRestore();
    }
    expect(repo.get(job.id)?.status).toBe("running");
    expect(existsSync(join(repo.get(job.id)!.stagingDir!, "media.mp4"))).toBe(true);
    const expireLease = () =>
      db
        .query("UPDATE download_jobs SET last_heartbeat_at = ? WHERE id = ?")
        .run(new Date(Date.now() - 120_000).toISOString(), job.id);
    expireLease();
    const recoveryMarker = spyOn(repo, "setPublication").mockImplementation(() => {
      throw new Error("recovery metadata unavailable");
    });
    try {
      await expect(service.processQueue()).rejects.toThrow("recovery metadata unavailable");
    } finally {
      recoveryMarker.mockRestore();
    }
    expireLease();
    await service.processQueue();
    expect(repo.get(job.id)?.status).toBe("completed");
    expect(await Bun.file(job.outputPath).text()).toBe("linked bytes");
    expect(spawnSpy).toHaveBeenCalledTimes(1);
  });

  /**
   * The output path is product identity: repair, resume and library scanning
   * all look a download up by the exact path that produced it. It therefore
   * has to come from the same canonical position the UI shows, not from a
   * second guess about what "movie" means.
   */
  describe("output naming derives from canonical media position", () => {
    test.each(["updateFileSize", "complete"] as const)(
      "recovers publication after %s persistence failure without downloading again",
      async (method) => {
        const service = buildService({
          repo,
          downloadsEnabled: true,
          ytDlpAvailable: true,
          downloadPath: tempDir,
        });
        const job = await service.enqueue({
          title: { id: "tmdb:9999", type: "movie", name: "Persistence" },
          providerId: "vidking",
          stream: downloadStream("vidking", {
            url: "https://example.com/fixture.mp4",
            headers: {},
            timestamp: 0,
          }),
        });
        spawnSpy.mockImplementation((command: string[]) => {
          writeFileSync(command[command.indexOf("-o") + 1]!, "published bytes");
          // SAFETY: the download worker consumes only these subprocess streams,
          // exit promise, and kill method; no native process is created here.
          return {
            stdout: streamOf(""),
            stderr: streamOf(""),
            exited: Promise.resolve(0),
            kill() {},
          } as never;
        });
        const failure = spyOn(repo, method).mockImplementation(() => {
          throw new Error("database write unavailable");
        });
        await expect(service.processQueue()).rejects.toThrow("database write unavailable");
        expect(repo.get(job.id)?.status).toBe("running");
        expect(repo.get(job.id)?.retryCount).toBe(0);
        expect(await Bun.file(job.outputPath).text()).toBe("published bytes");
        const expireLease = () =>
          db
            .query("UPDATE download_jobs SET last_heartbeat_at = ? WHERE id = ?")
            .run(new Date(Date.now() - 120_000).toISOString(), job.id);
        expireLease();
        await expect(service.processQueue()).rejects.toThrow("database write unavailable");
        expect(repo.get(job.id)?.status).toBe("running");
        failure.mockRestore();
        expireLease();
        await service.processQueue();
        expect(repo.get(job.id)?.status).toBe("completed");
        expect(await Bun.file(job.outputPath).text()).toBe("published bytes");
        expect(spawnSpy).toHaveBeenCalledTimes(1);
      },
    );
    test("staging cleanup failure does not undo a published download", async () => {
      const service = buildService({
        repo,
        downloadsEnabled: true,
        ytDlpAvailable: true,
        downloadPath: tempDir,
      });
      const job = await service.enqueue({
        title: { id: "tmdb:9999", type: "movie", name: "Cleanup" },
        providerId: "vidking",
        stream: downloadStream("vidking", {
          url: "https://example.com/fixture.mp4",
          headers: {},
          timestamp: 0,
        }),
      });
      spawnSpy.mockImplementation((command: string[]) => {
        writeFileSync(command[command.indexOf("-o") + 1]!, "published bytes");
        // SAFETY: test stub — supplies only the surface this test exercises.
        return {
          stdout: streamOf(""),
          stderr: streamOf(""),
          exited: Promise.resolve(0),
          kill() {},
        } as never;
      });
      const originalRm = fsPromises.rm;
      const remove = spyOn(fsPromises, "rm").mockImplementation(async (path, options) => {
        if (path === job.tempPath && existsSync(job.outputPath))
          throw new Error("staging name locked");
        return originalRm(path, options);
      });
      try {
        await service.processQueue();
        expect(repo.get(job.id)?.status).toBe("completed");
        expect(await Bun.file(job.outputPath).text()).toBe("published bytes");
      } finally {
        remove.mockRestore();
      }
    });

    test.each(["native", "win32-case-variant"] as const)(
      "an offline asset blocks recovery and completed-job deletion (%s)",
      async (pathKind) => {
        if (pathKind === "win32-case-variant") repo = new DownloadJobsRepository(db, "win32");
        const service = buildService({
          repo,
          downloadsEnabled: true,
          ytDlpAvailable: true,
          downloadPath: tempDir,
        });
        const job = await service.enqueue({
          title: { id: "tmdb:1111", type: "movie", name: "Offline owner" },
          providerId: "vidking",
        });
        writeFileSync(job.outputPath, "unowned offline bytes");
        new OfflineAssetsRepository(db).upsertPlayable({
          titleId: "tmdb:2222",
          titleName: "Other",
          mediaKind: "movie",
          profileKey: "default",
          filePath:
            pathKind === "win32-case-variant"
              ? job.outputPath.toUpperCase().replaceAll("/", "\\")
              : job.outputPath,
          state: "ready",
          updatedAt: new Date().toISOString(),
        });
        markLegacyRunning(repo, db, job.id, new Date(Date.now() - 120_000).toISOString());
        await buildService({
          repo,
          downloadsEnabled: false,
          ytDlpAvailable: false,
          downloadPath: tempDir,
        }).processQueue();
        expect(repo.get(job.id)?.status).toBe("failed");
        repo.complete(job.id, new Date().toISOString());
        await service.deleteJob(job.id, { deleteArtifact: true });
        expect(await Bun.file(job.outputPath).text()).toBe("unowned offline bytes");
      },
    );
    test("publishes distinct long-title episodes through real temporary files", async () => {
      const service = buildService({
        repo,
        downloadsEnabled: true,
        ytDlpAvailable: true,
        downloadPath: tempDir,
      });
      spawnSpy.mockImplementation((command: string[]) => {
        const path = command[command.indexOf("-o") + 1]!;
        writeFileSync(path, command.at(-1)!);
        // SAFETY: test stub — supplies only the surface this test exercises.
        return {
          stdout: streamOf(""),
          stderr: streamOf(""),
          exited: Promise.resolve(0),
          kill() {},
        } as never;
      });
      const jobs = [];
      for (const episode of [1, 2])
        jobs.push(
          await service.enqueue({
            title: { id: "tmdb:999", type: "series", name: "A".repeat(300) },
            episode: { season: 1, episode },
            providerId: "vidking",
            stream: downloadStream("vidking", {
              url: `https://example.com/${episode}.mp4`,
              headers: {},
              timestamp: 0,
            }),
          }),
        );
      await service.processQueue();
      for (const [index, job] of jobs.entries()) {
        expect(repo.get(job.id)?.status).toBe("completed");
        expect(await Bun.file(job.outputPath).text()).toBe(`https://example.com/${index + 1}.mp4`);
      }
    });

    test("refuses publication over an unknown existing destination", async () => {
      const service = buildService({
        repo,
        downloadsEnabled: true,
        ytDlpAvailable: true,
        downloadPath: tempDir,
      });
      const job = await service.enqueue({
        title: { id: "tmdb:888", type: "movie", name: "Existing" },
        providerId: "vidking",
        stream: downloadStream("vidking", {
          url: "https://example.com/new.mp4",
          headers: {},
          timestamp: 0,
        }),
      });
      writeFileSync(job.outputPath, "user-owned bytes");
      spawnSpy.mockImplementation((command: string[]) => {
        writeFileSync(command[command.indexOf("-o") + 1]!, "new bytes");
        // SAFETY: test stub — supplies only the surface this test exercises.
        return {
          stdout: streamOf(""),
          stderr: streamOf(""),
          exited: Promise.resolve(0),
          kill() {},
        } as never;
      });
      await service.processQueue();
      expect(await Bun.file(job.outputPath).text()).toBe("user-owned bytes");
      expect(repo.get(job.id)?.status).not.toBe("completed");
      await service.deleteJob(job.id, { deleteArtifact: true });
      expect(await Bun.file(job.outputPath).text()).toBe("user-owned bytes");
    });

    test("legacy conflicting jobs cannot adopt or delete one another's output", async () => {
      const service = buildService({
        repo,
        downloadsEnabled: true,
        ytDlpAvailable: true,
        downloadPath: tempDir,
      });
      const jobs = [];
      for (const id of [111, 222])
        jobs.push(
          await service.enqueue({
            title: { id: `tmdb:${id}`, type: "movie", name: "Collision" },
            providerId: "vidking",
          }),
        );
      const [first, second] = jobs;
      writeFileSync(first!.outputPath, "first owner's bytes");
      // complete() is fenced to claimed work — enqueue alone is 'queued'.
      repo.markRunning(first!.id, new Date().toISOString());
      repo.complete(first!.id, new Date().toISOString());
      markLegacyRunning(repo, db, second!.id, new Date(Date.now() - 120_000).toISOString());
      const recovery = buildService({
        repo,
        downloadsEnabled: false,
        ytDlpAvailable: false,
        downloadPath: tempDir,
      });
      await recovery.processQueue();
      expect(repo.get(second!.id)?.status).toBe("failed");
      await service.deleteJob(second!.id, { deleteArtifact: true });
      expect(await Bun.file(first!.outputPath).text()).toBe("first owner's bytes");
      expect(repo.get(first!.id)?.status).toBe("completed");
    });
    test("an anime job is named episode-only, with no season folder", async () => {
      const service = buildService({
        repo,
        downloadsEnabled: true,
        ytDlpAvailable: true,
        downloadPath: tempDir,
      });

      const job = await service.enqueue({
        title: { id: "tmdb:1", type: "series", name: "Frieren" },
        episode: { season: 1, episode: 3, name: "Episode 3" },
        providerId: "allanime",
        mode: "anime",
      });

      expect(repo.get(job.id)?.mediaKind).toBe("anime");
      expect(repo.get(job.id)?.outputPath).toBe(join(tempDir, "Frieren", "Frieren - E03.mp4"));
    });

    test("a series job keeps the season folder and SxxEyy stem", async () => {
      const service = buildService({
        repo,
        downloadsEnabled: true,
        ytDlpAvailable: true,
        downloadPath: tempDir,
      });

      const job = await service.enqueue({
        title: { id: "tmdb:2", type: "series", name: "Severance" },
        episode: { season: 1, episode: 3, name: "Episode 3" },
        providerId: "vidking",
        mode: "series",
      });

      expect(repo.get(job.id)?.mediaKind).toBe("series");
      expect(repo.get(job.id)?.outputPath).toBe(
        join(tempDir, "Severance", "Season 01", "Severance - S01E03.mp4"),
      );
    });

    test("a new movie job persists no season and no episode", async () => {
      const service = buildService({
        repo,
        downloadsEnabled: true,
        ytDlpAvailable: true,
        downloadPath: tempDir,
      });

      const job = await service.enqueue({
        title: { id: "tmdb:693134", type: "movie", name: "Dune Part Two" },
        providerId: "vidking",
        mode: "series",
      });

      const record = repo.get(job.id);
      expect(record?.mediaKind).toBe("movie");
      expect(record?.season).toBeUndefined();
      expect(record?.episode).toBeUndefined();
    });

    test("an anime film preserves anime identity with movie structure", async () => {
      const service = buildService({
        repo,
        downloadsEnabled: true,
        ytDlpAvailable: true,
        downloadPath: tempDir,
      });

      const job = await service.enqueue({
        title: {
          id: "anilist:181053",
          type: "movie",
          name: "Infinity Castle",
          isAnime: true,
          externalIds: { anilistId: "181053" },
        },
        providerId: "allanime",
        mode: "anime",
      });

      const record = repo.get(job.id);
      expect(record?.mediaKind).toBe("anime");
      expect(record?.contentType).toBe("movie");
      expect(record?.season).toBeUndefined();
      expect(record?.episode).toBeUndefined();
      expect(record?.outputPath).not.toContain("S01E01");
    });

    test("enqueue persists the title's external ids and registers them as aliases", async () => {
      // Both halves of the identity contract. The row keeps the ids so nothing
      // has to guess them back out of the title id later, and the alias index
      // learns the title even though it was never watched online — which is
      // what lets a playback read find these assets under any id form.
      const registered: Array<{
        titleId: string;
        aliases: readonly { ns: string; id: string }[];
      }> = [];
      const service = buildService({
        repo,
        downloadsEnabled: true,
        ytDlpAvailable: true,
        downloadPath: tempDir,
        titleAliases: {
          upsertAliases(titleId, aliases) {
            registered.push({ titleId, aliases });
          },
        },
      });

      const job = await service.enqueue({
        title: {
          id: "1339713",
          type: "movie",
          name: "Obsession",
          externalIds: { tmdbId: "1339713" },
        },
        providerId: "videasy",
        mode: "series",
      });

      expect(repo.get(job.id)?.externalIds).toEqual({ tmdbId: "1339713" });
      expect(registered).toEqual([
        { titleId: "tmdb:1339713", aliases: [{ ns: "tmdb", id: "1339713" }] },
      ]);
    });

    test("a new video job persists no season and no episode", async () => {
      const service = buildService({
        repo,
        downloadsEnabled: true,
        ytDlpAvailable: true,
        downloadPath: tempDir,
      });

      const job = await service.enqueue({
        title: { id: "yt:1", type: "series", name: "Kunai Release Trailer" },
        providerId: "youtube",
        mode: "youtube",
      });

      const record = repo.get(job.id);
      expect(record?.mediaKind).toBe("video");
      expect(record?.season).toBeUndefined();
      expect(record?.episode).toBeUndefined();
    });

    test("a movie job is named title-level", async () => {
      const service = buildService({
        repo,
        downloadsEnabled: true,
        ytDlpAvailable: true,
        downloadPath: tempDir,
      });

      const job = await service.enqueue({
        title: { id: "tmdb:3", type: "movie", name: "Dune Part Two" },
        providerId: "vidking",
        mode: "series",
      });

      const record = repo.get(job.id);
      expect(record?.mediaKind).toBe("movie");
      expect(record?.outputPath).toBe(join(tempDir, "Dune Part Two", "Dune Part Two.mp4"));
      expect(record?.outputPath).not.toContain("S01E01");
    });

    test("a youtube job is named title-level as a video", async () => {
      const service = buildService({
        repo,
        downloadsEnabled: true,
        ytDlpAvailable: true,
        downloadPath: tempDir,
      });

      const job = await service.enqueue({
        title: { id: "yt:1", type: "series", name: "Kunai Release Trailer" },
        providerId: "youtube",
        mode: "youtube",
      });

      const record = repo.get(job.id);
      expect(record?.mediaKind).toBe("video");
      expect(record?.outputPath).toBe(
        join(tempDir, "Kunai Release Trailer", "Kunai Release Trailer.mp4"),
      );
    });
  });

  test("rejects a stream URL that begins with a dash without spawning yt-dlp", async () => {
    const service = buildService({
      repo,
      downloadsEnabled: true,
      ytDlpAvailable: true,
      downloadPath: tempDir,
    });

    const job = await service.enqueue({
      title: { id: "tmdb:1", type: "series", name: "Example" },
      episode: { season: 1, episode: 1, name: "Episode 1" },
      stream: downloadStream("vidking", {
        url: "--exec=touch /tmp/pwned",
        headers: {},
        timestamp: 0,
      }),
      providerId: "vidking",
    });
    await service.processQueue();

    expect(
      spawnSpy.mock.calls.some(
        (call: readonly unknown[]) =>
          // SAFETY: test stub — supplies only the surface this test exercises.
          Array.isArray(call[0]) && (call[0] as readonly string[])[0] === "yt-dlp",
      ),
    ).toBe(false);
    const reloaded = repo.get(job.id);
    expect(reloaded?.status).toBe("failed");
    expect(reloaded?.errorMessage).toContain("Refusing to download unsafe stream URL");
  });

  test("rejects enqueue when downloads are disabled", async () => {
    const service = buildService({
      repo,
      downloadsEnabled: false,
      ytDlpAvailable: true,
      downloadPath: tempDir,
    });

    await expect(
      service.enqueue({
        title: { id: "tmdb:1", type: "series", name: "Example" },
        episode: { season: 1, episode: 1, name: "Episode 1" },
        stream: downloadStream("vidking", {
          url: "https://example.com/master.m3u8",
          headers: {},
          timestamp: 0,
        }),
        providerId: "vidking",
      }),
    ).rejects.toBeInstanceOf(DownloadEnqueueRejectedError);
  });

  test("refuses to queue a download from a Stremio addon", async () => {
    const service = buildService({
      repo,
      downloadsEnabled: true,
      ytDlpAvailable: true,
      downloadPath: tempDir,
    });

    const attempt = service.enqueue({
      title: { id: "tmdb:1", type: "series", name: "Example" },
      episode: { season: 1, episode: 1, name: "Episode 1" },
      stream: downloadStream("stremio-0123456789abcdef", {
        url: "https://cdn.example.com/episode.mp4",
        headers: {},
        timestamp: 0,
      }),
      providerId: "stremio-0123456789abcdef",
    });
    await expect(attempt).rejects.toBeInstanceOf(DownloadEnqueueRejectedError);
    await expect(attempt).rejects.toMatchObject({
      code: "addon-source",
      reason: ADDON_DOWNLOAD_REFUSAL,
    });
    expect(service.listActive().length).toBe(0);
  });

  test("rejects a duplicate episode intent through the indexed admission guard", async () => {
    const service = buildService({
      repo,
      downloadsEnabled: true,
      ytDlpAvailable: true,
      downloadPath: tempDir,
    });
    const input = {
      title: { id: "tmdb:1", type: "series" as const, name: "Example" },
      episode: { season: 1, episode: 1, name: "Episode 1" },
      providerId: "vidking",
    };

    await service.enqueue(input);
    await expect(service.enqueue(input)).rejects.toMatchObject({ code: "duplicate-intent" });
    expect(repo.listQueued(10)).toHaveLength(1);
  });

  test("maps concurrent durable admission conflicts to one duplicate-intent result", async () => {
    const service = buildService({
      repo,
      downloadsEnabled: true,
      ytDlpAvailable: true,
      downloadPath: tempDir,
    });
    const input = {
      title: { id: "tmdb:1", type: "series" as const, name: "Example" },
      episode: { season: 1, episode: 1, name: "Episode 1" },
      providerId: "vidking",
    };

    const results = await Promise.allSettled([service.enqueue(input), service.enqueue(input)]);

    expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
    expect(results.filter((result) => result.status === "rejected")).toHaveLength(1);
    expect(results.find((result) => result.status === "rejected")).toMatchObject({
      reason: { code: "duplicate-intent" },
    });
    expect(repo.listQueued(10)).toHaveLength(1);
  });

  test("maps retry admission conflicts without exposing a SQLite constraint", async () => {
    const service = buildService({
      repo,
      downloadsEnabled: true,
      ytDlpAvailable: true,
      downloadPath: tempDir,
    });
    const input = {
      title: { id: "tmdb:1", type: "series" as const, name: "Example" },
      episode: { season: 1, episode: 1, name: "Episode 1" },
      providerId: "vidking",
    };
    const failed = await service.enqueue(input);
    repo.fail(failed.id, "terminal", false, new Date().toISOString(), "terminal");
    await service.enqueue(input);

    await expect(service.retry(failed.id)).rejects.toMatchObject({ code: "duplicate-intent" });
  });

  test("download admission separates provider-native episodes at the same UI position", async () => {
    const service = buildService({
      repo,
      downloadsEnabled: true,
      ytDlpAvailable: true,
      downloadPath: tempDir,
    });
    const base = {
      title: { id: "anilist:1", type: "series" as const, name: "Native Anime" },
      providerId: "allanime",
      mode: "anime" as const,
    };
    const nativeZero = {
      ...base,
      episode: {
        season: 1,
        episode: 1,
        providerEpisodeIdentity: { providerId: "allanime", value: "0" },
      },
    };
    const nativeOne = {
      ...base,
      episode: {
        season: 1,
        episode: 1,
        providerEpisodeIdentity: { providerId: "allanime", value: "1" },
      },
    };

    await service.enqueue(nativeZero);
    await service.enqueue(nativeOne);
    await expect(service.enqueue(nativeZero)).rejects.toMatchObject({ code: "duplicate-intent" });
    expect(repo.listQueued(10)).toHaveLength(2);
  });

  test("processes successful queue entries", async () => {
    const service = buildService({
      repo,
      downloadsEnabled: true,
      ytDlpAvailable: true,
      downloadPath: tempDir,
    });
    spawnSpy.mockImplementation((command: string[]) => {
      const oIndex = command.indexOf("-o");
      const outputPath = oIndex >= 0 ? command[oIndex + 1] : command[command.length - 1];
      if (String(outputPath) === outputPath) {
        writeFileSync(outputPath, "video-bytes");
      }
      // SAFETY: test stub — supplies only the surface this test exercises.
      return {
        stdout: streamOf("[download]  50.0% of 1.2GiB\n[download] 100% of 1.2GiB\n"),
        stderr: streamOf("Duration: 00:00:10.00\n"),
        exited: Promise.resolve(0),
      } as never;
    });

    const job = await service.enqueue({
      title: { id: "tmdb:1", type: "series", name: "Example" },
      episode: { season: 1, episode: 1, name: "Episode 1" },
      stream: downloadStream("vidking", {
        url: "https://example.com/master.m3u8",
        headers: { Referer: "https://example.com" },
        timestamp: 0,
      }),
      providerId: "vidking",
    });
    await service.processQueue();

    expect(service.listCompleted(10).some((entry) => entry.id === job.id)).toBe(true);
  });

  test("rechecks disk capacity before starting queued work", async () => {
    let reserveBytes = 0;
    const service = buildService({
      repo,
      downloadsEnabled: true,
      ytDlpAvailable: true,
      downloadPath: tempDir,
      // SAFETY: test stub — supplies only the surface this test exercises.
      configService: {
        downloadsEnabled: true,
        downloadPath: tempDir,
        get offlineFreeSpaceReserveBytes() {
          return reserveBytes;
        },
        offlineUnknownEpisodeEstimateBytes: 1,
      } as ConfigService,
    });
    const job = await service.enqueue({
      title: { id: "tmdb:1", type: "series", name: "Example" },
      episode: { season: 1, episode: 1, name: "Episode 1" },
      stream: downloadStream("vidking", {
        url: "https://example.com/master.m3u8",
        headers: {},
        timestamp: 0,
      }),
      providerId: "vidking",
    });
    reserveBytes = Number.MAX_SAFE_INTEGER;

    await service.processQueue();

    expect(spawnSpy).not.toHaveBeenCalled();
    const reloaded = repo.get(job.id);
    expect(reloaded?.status).toBe("queued");
    expect(reloaded?.nextRetryAt).toBeDefined();
    expect(reloaded?.errorMessage).toContain("offline safety reserve");
  });

  test("rejects enqueue when the injected volume reports no free space", async () => {
    const service = buildService({
      repo,
      downloadsEnabled: true,
      ytDlpAvailable: true,
      downloadPath: tempDir,
      statfs: async () => ({ bavail: 0, bsize: 4096 }),
    });

    await expect(
      service.enqueue({
        title: { id: "tmdb:full-disk", type: "movie", name: "Full Disk" },
        stream: downloadStream("vidking", {
          url: "https://example.com/full.m3u8",
          headers: {},
          timestamp: 0,
        }),
        providerId: "vidking",
        mode: "series",
      }),
    ).rejects.toMatchObject({ code: "insufficient-disk" });
  });

  test("persists provider source and stream selection for exact re-resolve", async () => {
    const service = buildService({
      repo,
      downloadsEnabled: true,
      ytDlpAvailable: true,
      downloadPath: tempDir,
    });

    const job = await service.enqueue({
      title: { id: "tmdb:1", type: "series", name: "Example" },
      episode: { season: 1, episode: 1, name: "Episode 1" },
      stream: downloadStream("vidking", {
        url: "https://example.com/master.m3u8",
        headers: { Referer: "https://example.com" },
        timestamp: 0,
      }),
      providerId: "vidking",
      selectedSourceId: "source-b",
      selectedStreamId: "stream-b-1080",
      selectedQualityLabel: "1080p",
    });

    const stored = repo.get(job.id);
    expect(stored?.selectedSourceId).toBe("source-b");
    expect(stored?.selectedStreamId).toBe("stream-b-1080");
    expect(stored?.selectedQualityLabel).toBe("1080p");
  });

  test("surfaces post-completion registration errors without treating its released lease as displacement", async () => {
    const registrationError = new Error("offline asset registration failed");
    let rejectRegistration = true;
    const service = buildService({
      repo,
      downloadsEnabled: true,
      ytDlpAvailable: true,
      downloadPath: tempDir,
      onCompletedArtifact: () => {
        if (rejectRegistration) throw registrationError;
      },
    });
    spawnSpy.mockImplementation((command: string[]) => {
      const outputPath = command[command.indexOf("-o") + 1]!;
      writeFileSync(outputPath, "published video bytes");
      // SAFETY: controlled download child implements every process member read by the service.
      return {
        stdout: streamOf(""),
        stderr: streamOf(""),
        exited: Promise.resolve(0),
        kill() {},
      } as never;
    });
    const job = await service.enqueue({
      title: { id: "tmdb:registration-1", type: "movie", name: "Registration failure" },
      stream: downloadStream("vidking", {
        url: "https://example.com/one.mp4",
        headers: {},
        timestamp: 0,
      }),
      providerId: "vidking",
    });
    const next = await service.enqueue({
      title: { id: "tmdb:registration-2", type: "movie", name: "Following job" },
      stream: downloadStream("vidking", {
        url: "https://example.com/two.mp4",
        headers: {},
        timestamp: 0,
      }),
      providerId: "vidking",
    });
    await expect(service.processQueue()).rejects.toBe(registrationError);
    expect(repo.get(job.id)?.status).toBe("completed");
    expect(repo.get(job.id)?.claimGeneration).toBe(1);
    expect(nativeFs.readFileSync(job.outputPath, "utf8")).toBe("published video bytes");
    expect(repo.get(next.id)?.status).toBe("queued");
    rejectRegistration = false;
    await service.processQueue();
    expect(repo.get(next.id)?.status).toBe("completed");
  });

  test("same-millisecond enqueues keep FIFO order", async () => {
    // Regression: created_at ties fell back to UUID order, which is random
    // per run — a fast double-enqueue picked its winner by luck.
    const service = buildService({
      repo,
      downloadsEnabled: true,
      ytDlpAvailable: true,
      downloadPath: tempDir,
    });
    const first = await service.enqueue({
      title: { id: "tmdb:fifo-1", type: "movie", name: "First" },
      stream: downloadStream("vidking", {
        url: "https://example.com/1.mp4",
        headers: {},
        timestamp: 0,
      }),
      providerId: "vidking",
    });
    const second = await service.enqueue({
      title: { id: "tmdb:fifo-2", type: "movie", name: "Second" },
      stream: downloadStream("vidking", {
        url: "https://example.com/2.mp4",
        headers: {},
        timestamp: 0,
      }),
      providerId: "vidking",
    });
    expect(Date.parse(second.createdAt)).toBeGreaterThan(Date.parse(first.createdAt));
  });

  test("persists artifact duration when ffprobe validation succeeds", async () => {
    const diagnostics: unknown[] = [];
    const service = buildService({
      repo,
      downloadsEnabled: true,
      ytDlpAvailable: true,
      ffprobeAvailable: true,
      downloadPath: tempDir,
      diagnostics: {
        record: <T>(event: T) => diagnostics.push(event),
      },
    });
    whichSpy.mockImplementation((name: string) => (name === "ffprobe" ? "/usr/bin/ffprobe" : null));
    spawnSpy.mockImplementation((command: string[]) => {
      if (command[0] === "ffprobe") {
        // SAFETY: test stub — supplies only the surface this test exercises.
        return {
          stdout: streamOf("1500.25\n"),
          stderr: streamOf(""),
          exited: Promise.resolve(0),
        } as never;
      }
      const oIndex = command.indexOf("-o");
      const outputPath = oIndex >= 0 ? command[oIndex + 1] : command[command.length - 1];
      if (String(outputPath) === outputPath) {
        writeFileSync(outputPath, "video-bytes");
      }
      // SAFETY: test stub — supplies only the surface this test exercises.
      return {
        stdout: streamOf("[download] 100% of 1.2GiB\n"),
        stderr: streamOf(""),
        exited: Promise.resolve(0),
        // SAFETY: Bun.spawn is intercepted; this fixture implements every process member the service reads.
      } as never;
    });

    const job = await service.enqueue({
      title: { id: "tmdb:1", type: "series", name: "Example" },
      episode: { season: 1, episode: 1, name: "Episode 1" },
      stream: downloadStream("vidking", {
        url: "https://example.com/master.m3u8",
        headers: {},
        timestamp: 0,
      }),
      providerId: "vidking",
    });
    await service.processQueue();

    const completed = repo.get(job.id);
    expect(completed?.status).toBe("completed");
    expect(completed?.durationMs).toBe(1_500_250);
    expect(completed?.fileSize).toBeGreaterThan(0);
    expect(diagnostics).toContainEqual(
      expect.objectContaining({
        category: "download",
        operation: "download.artifact.validated",
        message: "Download artifact validated",
        context: expect.objectContaining({
          jobId: job.id,
          durationMs: 1_500_250,
        }),
      }),
    );
  });

  test("bounds ffprobe and releases queue ownership after forced termination", async () => {
    const waits: number[] = [];
    const service = buildService({
      repo,
      downloadsEnabled: true,
      ytDlpAvailable: true,
      ffprobeAvailable: true,
      downloadPath: tempDir,
      ffprobeDeadline: (milliseconds) => {
        waits.push(milliseconds);
        return { expired: Promise.resolve(), cancel() {} };
      },
    });
    whichSpy.mockImplementation((name: string) => (name === "ffprobe" ? "/usr/bin/ffprobe" : null));

    let markProbeStarted!: () => void;
    const probeStarted = new Promise<void>((resolve) => {
      markProbeStarted = resolve;
    });
    const probe = createHangingProbe("SIGKILL");
    spawnSpy.mockImplementation((command: string[]) => {
      if (command[0] === "ffprobe") {
        markProbeStarted();
        return probe.process;
      }
      const outputIndex = command.indexOf("-o");
      const outputPath = outputIndex >= 0 ? command[outputIndex + 1] : undefined;
      if (outputPath) writeFileSync(outputPath, "video-bytes");
      // SAFETY: Bun.spawn is intercepted; this fixture implements every process member the service reads.
      return {
        stdout: streamOf("[download] 100% of 1.2GiB\n"),
        stderr: streamOf(""),
        exited: Promise.resolve(0),
      } as never;
    });

    const job = await service.enqueue({
      title: { id: "tmdb:1", type: "series", name: "Deadline" },
      episode: { season: 1, episode: 1, name: "Episode 1" },
      stream: downloadStream("vidking", {
        url: "https://secret.example/master.m3u8",
        headers: {},
        timestamp: 0,
      }),
      providerId: "vidking",
    });
    const processing = service.processQueue();
    await probeStarted;
    await processing;

    const reloaded = repo.get(job.id);
    expect(waits).toEqual([30_000, 2_500, 2_500, 250]);
    expect(probe.killSignals).toEqual(["SIGTERM", "SIGKILL"]);
    expect(probe.stdoutCancelled).toBe(true);
    expect(repo.listRunning(10)).toEqual([]);
    expect(reloaded?.status).toBe("failed");
    expect(reloaded?.failureKind).toBe("artifact-timeout");
    expect(reloaded?.errorMessage).toBe(
      "artifact-validation-timeout: ffprobe exceeded 30000ms deadline",
    );
    expect(reloaded?.errorMessage).not.toContain(job.tempPath);
    expect(reloaded?.errorMessage).not.toContain("secret.example");
  });

  test("cancels ffprobe stdout so abort can release the running lease", async () => {
    const service = buildService({
      repo,
      downloadsEnabled: true,
      ytDlpAvailable: true,
      ffprobeAvailable: true,
      downloadPath: tempDir,
      ffprobeDeadline: () => ({
        expired: new Promise<never>(() => {}),
        cancel() {},
      }),
    });
    whichSpy.mockImplementation((name: string) => (name === "ffprobe" ? "/usr/bin/ffprobe" : null));

    let markProbeStarted!: () => void;
    const probeStarted = new Promise<void>((resolve) => {
      markProbeStarted = resolve;
    });
    const probe = createHangingProbe("SIGTERM");
    spawnSpy.mockImplementation((command: string[]) => {
      if (command[0] === "ffprobe") {
        markProbeStarted();
        return probe.process;
      }
      const outputIndex = command.indexOf("-o");
      const outputPath = outputIndex >= 0 ? command[outputIndex + 1] : undefined;
      if (outputPath) writeFileSync(outputPath, "video-bytes");
      // SAFETY: Bun.spawn is intercepted; this fixture implements every process member the service reads.
      return {
        stdout: streamOf("[download] 100% of 1.2GiB\n"),
        stderr: streamOf(""),
        exited: Promise.resolve(0),
      } as never;
    });

    const job = await service.enqueue({
      title: { id: "tmdb:2", type: "series", name: "Cancelled Probe" },
      episode: { season: 1, episode: 1, name: "Episode 1" },
      stream: downloadStream("vidking", {
        url: "https://example.com/master.m3u8",
        headers: {},
        timestamp: 0,
      }),
      providerId: "vidking",
    });
    const processing = service.processQueue();
    await probeStarted;

    await service.abort(job.id);
    await processing;

    expect(probe.stdoutCancelled).toBe(true);
    expect(probe.killSignals).toEqual(["SIGTERM"]);
    expect(repo.listRunning(10)).toEqual([]);
    expect(repo.get(job.id)?.status).toBe("aborted");
  });

  test("terminates ffprobe immediately when abort wins before process registration", async () => {
    const waits: number[] = [];
    let service!: DownloadService;
    let aborting: Promise<void> | undefined;
    service = buildService({
      repo,
      downloadsEnabled: true,
      ytDlpAvailable: true,
      ffprobeAvailable: true,
      downloadPath: tempDir,
      ffprobeDeadline: (milliseconds) => {
        waits.push(milliseconds);
        return { expired: Promise.resolve(), cancel() {} };
      },
    });
    whichSpy.mockImplementation((name: string) => (name === "ffprobe" ? "/usr/bin/ffprobe" : null));

    let releaseStdoutCancel!: () => void;
    const stdoutCancel = new Promise<void>((resolve) => {
      releaseStdoutCancel = resolve;
    });
    const probe = createHangingProbe("SIGKILL", { stdoutCancel });
    let jobId = "";
    spawnSpy.mockImplementation((command: string[]) => {
      if (command[0] === "ffprobe") {
        aborting = service.abort(jobId);
        return probe.process;
      }
      const outputIndex = command.indexOf("-o");
      const outputPath = outputIndex >= 0 ? command[outputIndex + 1] : undefined;
      if (outputPath) writeFileSync(outputPath, "video-bytes");
      // SAFETY: Bun.spawn is intercepted; this fixture implements every process member the service reads.
      return {
        stdout: streamOf("[download] 100% of 1.2GiB\n"),
        stderr: streamOf(""),
        exited: Promise.resolve(0),
        kill() {},
      } as never;
    });

    const job = await service.enqueue({
      title: { id: "tmdb:3", type: "series", name: "Pre-registration Abort" },
      episode: { season: 1, episode: 1, name: "Episode 1" },
      stream: downloadStream("vidking", {
        url: "https://example.com/master.m3u8",
        headers: {},
        timestamp: 0,
      }),
      providerId: "vidking",
    });
    jobId = job.id;

    const processing = service.processQueue();
    await probe.stdoutCancelStarted;
    const killedBeforeStdoutSettled = probe.killSignals.length > 0;
    releaseStdoutCancel();
    await processing;
    await aborting;

    expect(killedBeforeStdoutSettled).toBe(true);
    expect(waits).not.toContain(30_000);
    expect(probe.stdoutCancelled).toBe(true);
    expect(probe.killSignals).toEqual(["SIGTERM", "SIGKILL"]);
    expect(repo.get(job.id)?.status).toBe("aborted");
  });

  test("carries poster metadata and caches poster artwork without ffmpeg", async () => {
    const service = buildService({
      repo,
      downloadsEnabled: true,
      ytDlpAvailable: true,
      downloadPath: tempDir,
    });
    spawnSpy.mockImplementation((command: string[]) => {
      const oIndex = command.indexOf("-o");
      const outputPath = oIndex >= 0 ? command[oIndex + 1] : command[command.length - 1];
      if (String(outputPath) === outputPath) {
        writeFileSync(outputPath, "video-bytes");
      }
      // SAFETY: test stub — supplies only the surface this test exercises.
      return {
        stdout: streamOf("[download] 100% of 1.2GiB\n"),
        stderr: streamOf(""),
        exited: Promise.resolve(0),
      } as never;
    });
    // SAFETY: test stub — supplies only the surface this test exercises.
    globalThis.fetch = mock(
      async () =>
        new Response("poster-bytes", {
          headers: { "content-type": "image/jpeg" },
        }),
    ) as never;

    // This service fixture owns its destination and fetch response. Exercise
    // real artwork writes without resolving a synthetic hostname through the
    // host DNS; guarded-fetch behavior has its own artwork-cache coverage.
    const cachePoster = artworkCache.cacheOfflinePosterArtwork;
    spyOn(artworkCache, "cacheOfflinePosterArtwork").mockImplementation((input) =>
      cachePoster({ ...input, fetchImpl: globalThis.fetch }),
    );

    const job = await service.enqueue({
      title: {
        id: "tmdb:1",
        type: "series",
        name: "Example",
        posterUrl: "https://img.example/poster.jpg",
      },
      episode: { season: 1, episode: 1, name: "Episode 1" },
      stream: downloadStream("vidking", {
        url: "https://example.com/master.m3u8",
        headers: {},
        timestamp: 0,
      }),
      providerId: "vidking",
    });
    await service.processQueue();
    await waitUntil(() => repo.get(job.id)?.thumbnailPath !== undefined);

    const completed = repo.get(job.id);
    expect(completed?.posterUrl).toBe("https://img.example/poster.jpg");
    expect(completed?.thumbnailPath).toBeDefined();
    expect(existsSync(completed?.thumbnailPath ?? "")).toBe(true);
    expect(
      spawnSpy.mock.calls.some(
        (call: readonly unknown[]) =>
          // SAFETY: test stub — supplies only the surface this test exercises.
          Array.isArray(call[0]) && (call[0] as readonly string[])[0] === "ffmpeg",
      ),
    ).toBe(false);
  });

  test("stores durable intent and resolves a fresh stream before processing", async () => {
    const resolvedUrls: string[] = [];
    let resolvedTitleExternalIds: unknown;
    const service = buildService({
      repo,
      downloadsEnabled: true,
      ytDlpAvailable: true,
      downloadPath: tempDir,
      resolveDownloadStream: async (intent) => {
        resolvedUrls.push(`${intent.providerId}:${intent.title.id}:${intent.episode?.episode}`);
        resolvedTitleExternalIds = intent.title.externalIds;
        return {
          stream: {
            url: "https://fresh.example/master.m3u8",
            headers: { Referer: "https://fresh.example" },
            timestamp: 0,
          },
          providerId: intent.providerId,
          selectionChanged: false,
        };
      },
    });
    spawnSpy.mockImplementation((command: string[]) => {
      expect(command.join(" ")).toContain("https://fresh.example/master.m3u8");
      const oIndex = command.indexOf("-o");
      const outputPath = oIndex >= 0 ? command[oIndex + 1] : command[command.length - 1];
      if (String(outputPath) === outputPath) writeFileSync(outputPath, "video-bytes");
      // SAFETY: test stub — supplies only the surface this test exercises.
      return {
        stdout: streamOf("[download] 100% of 1.2GiB\n"),
        stderr: streamOf("Duration: 00:00:10.00\n"),
        exited: Promise.resolve(0),
      } as never;
    });

    const job = await service.enqueue({
      title: { id: "tmdb:1", type: "series", name: "Example" },
      episode: { season: 1, episode: 3, name: "Episode 3" },
      providerId: "vidking",
      mode: "series",
      audioPreference: "original",
      subtitlePreference: "eng",
    });
    await service.processQueue();

    const completed = repo.get(job.id);
    expect(resolvedUrls).toEqual(["vidking:tmdb:1:3"]);
    expect(resolvedTitleExternalIds).toEqual({ tmdbId: "1" });
    expect(completed?.status).toBe("completed");
    expect(completed?.streamUrl).toBe("https://fresh.example/master.m3u8");
    expect(completed?.mode).toBe("series");
    expect(completed?.subLang).toBe("eng");
  });

  test("downloads subtitles from the freshly resolved stream metadata", async () => {
    const service = buildService({
      repo,
      downloadsEnabled: true,
      ytDlpAvailable: true,
      downloadPath: tempDir,
      resolveDownloadStream: async () => ({
        stream: {
          url: "https://fresh.example/master.m3u8",
          headers: { Referer: "https://fresh.example" },
          timestamp: 0,
          subtitle: "https://fresh.example/subs/en.vtt?q=selected",
          subtitleList: [
            {
              url: "https://fresh.example/subs/en.vtt?q=inventory",
              language: "en",
              display: "English",
            },
          ],
        },
        providerId: "vidking",
        selectionChanged: false,
      }),
    });
    spawnSpy.mockImplementation((command: string[]) => {
      const oIndex = command.indexOf("-o");
      const outputPath = oIndex >= 0 ? command[oIndex + 1] : command[command.length - 1];
      if (String(outputPath) === outputPath) writeFileSync(outputPath, "video-bytes");
      // SAFETY: test stub — supplies only the surface this test exercises.
      return {
        stdout: streamOf("[download] 100% of 1.2GiB\n"),
        stderr: streamOf("Duration: 00:00:10.00\n"),
        exited: Promise.resolve(0),
      } as never;
    });
    // SAFETY: test stub — supplies only the surface this test exercises.
    globalThis.fetch = mock(
      async () => new Response("WEBVTT\n\n00:00:00.000 --> 00:00:01.000\nHi"),
    ) as never;

    const job = await service.enqueue({
      title: { id: "tmdb:1", type: "series", name: "Example" },
      episode: { season: 1, episode: 3, name: "Episode 3" },
      providerId: "vidking",
      mode: "series",
      audioPreference: "original",
      subtitlePreference: "en",
    });
    await service.processQueue();

    const completed = repo.get(job.id);
    expect(completed?.status).toBe("completed");
    expect(completed?.subtitleUrl).toBe("https://fresh.example/subs/en.vtt?q=selected");
    expect(completed?.subtitleLanguage).toBe("en");
    expect(completed?.subtitlePath).toBeDefined();
    expect(existsSync(completed?.subtitlePath ?? "")).toBe(true);
  });

  test("clears stale subtitle metadata when a refreshed stream has no subtitles", async () => {
    const service = buildService({
      repo,
      downloadsEnabled: true,
      ytDlpAvailable: true,
      downloadPath: tempDir,
      resolveDownloadStream: async () => ({
        stream: {
          url: "https://fresh.example/master.m3u8",
          headers: {},
          timestamp: 0,
        },
        providerId: "vidking",
        selectionChanged: false,
      }),
    });
    spawnSpy.mockImplementation((command: string[]) => {
      const oIndex = command.indexOf("-o");
      const outputPath = oIndex >= 0 ? command[oIndex + 1] : command[command.length - 1];
      if (String(outputPath) === outputPath) writeFileSync(outputPath, "video-bytes");
      // SAFETY: test stub — supplies only the surface this test exercises.
      return {
        stdout: streamOf("[download] 100% of 1.2GiB\n"),
        stderr: streamOf("Duration: 00:00:10.00\n"),
        exited: Promise.resolve(0),
      } as never;
    });
    // SAFETY: test stub — supplies only the surface this test exercises.
    globalThis.fetch = mock(async () => {
      throw new Error("stale subtitle URL should not be fetched");
    }) as never;

    const job = await service.enqueue({
      title: { id: "tmdb:1", type: "series", name: "Example" },
      episode: { season: 1, episode: 4, name: "Episode 4" },
      stream: downloadStream("vidking", {
        url: "https://stale.example/master.m3u8",
        headers: {},
        timestamp: 0,
        subtitle: "https://stale.example/subs/en.vtt",
      }),
      providerId: "vidking",
      mode: "series",
      audioPreference: "original",
      subtitlePreference: "en",
    });
    const staleSubtitlePath = join(tempDir, "old-sidecar.vtt");
    writeFileSync(staleSubtitlePath, "old subtitle");
    repo.updateOfflineMetadata(
      job.id,
      { subtitlePath: staleSubtitlePath, subtitleLanguage: "en" },
      new Date().toISOString(),
    );
    await service.processQueue();

    const completed = repo.get(job.id);
    expect(completed?.status).toBe("completed");
    expect(completed?.subtitleUrl).toBeUndefined();
    expect(completed?.subtitlePath).toBeUndefined();
    expect(completed?.subtitleLanguage).toBeUndefined();
  });

  test("completes hardsub downloads without requiring an external subtitle sidecar", async () => {
    const service = buildService({
      repo,
      downloadsEnabled: true,
      ytDlpAvailable: true,
      downloadPath: tempDir,
    });
    spawnSpy.mockImplementation((command: string[]) => {
      const oIndex = command.indexOf("-o");
      const outputPath = oIndex >= 0 ? command[oIndex + 1] : command[command.length - 1];
      if (String(outputPath) === outputPath) writeFileSync(outputPath, "video-bytes");
      // SAFETY: test stub — supplies only the surface this test exercises.
      return {
        stdout: streamOf("[download] 100% of 1.2GiB\n"),
        stderr: streamOf("Duration: 00:00:10.00\n"),
        exited: Promise.resolve(0),
      } as never;
    });
    // SAFETY: test stub — supplies only the surface this test exercises.
    globalThis.fetch = mock(async () => {
      throw new Error("hardsub downloads must not fetch an external subtitle sidecar");
    }) as never;

    const job = await service.enqueue({
      title: { id: "anime:1", type: "series", name: "Example Anime" },
      episode: { season: 1, episode: 1, name: "Episode 1" },
      stream: downloadStream("allanime", {
        url: "https://example.com/hardsub.m3u8",
        headers: {},
        timestamp: 0,
        hardSubLanguage: "en",
      }),
      providerId: "allanime",
      mode: "anime",
      audioPreference: "sub",
      subtitlePreference: "en",
    });
    await service.processQueue();

    const completed = repo.get(job.id);
    expect(completed?.status).toBe("completed");
    expect(completed?.subtitleLanguage).toBe("en");
    expect(completed?.subtitlePath).toBeUndefined();
  });

  test("keeps completed video repairable when a purported subtitle is HTML", async () => {
    const service = buildService({
      repo,
      downloadsEnabled: true,
      ytDlpAvailable: true,
      downloadPath: tempDir,
      resolveDownloadStream: async () => ({
        stream: {
          url: "https://fresh.example/master.m3u8",
          headers: { Referer: "https://fresh.example" },
          timestamp: 0,
          subtitle: "https://fresh.example/subs/en.vtt?token=test-token",
          subtitleList: [{ url: "https://fresh.example/subs/en.vtt", language: "en" }],
        },
        providerId: "vidking",
        selectionChanged: false,
      }),
    });
    spawnSpy.mockImplementation((command: string[]) => {
      const oIndex = command.indexOf("-o");
      const outputPath = oIndex >= 0 ? command[oIndex + 1] : command[command.length - 1];
      if (String(outputPath) === outputPath) writeFileSync(outputPath, "video-bytes");
      // SAFETY: test stub — supplies only the surface this test exercises.
      return {
        stdout: streamOf("[download] 100% of 1.2GiB\n"),
        stderr: streamOf("Duration: 00:00:10.00\n"),
        exited: Promise.resolve(0),
      } as never;
    });
    const htmlFetch = mock(async () => new Response("<html>Not a subtitle</html>"));
    // SAFETY: test stub — supplies only the surface this test exercises.
    globalThis.fetch = htmlFetch as never;

    const job = await service.enqueue({
      title: { id: "tmdb:1", type: "series", name: "Example" },
      episode: { season: 1, episode: 5, name: "Episode 5" },
      providerId: "vidking",
      mode: "series",
      audioPreference: "original",
      subtitlePreference: "en",
    });
    await service.processQueue();

    const repairable = repo.get(job.id);
    expect(repairable?.status).toBe("repairable");
    expect(repairable?.artifactStatus).toBe("expected-missing");
    expect(repairable?.repairMetadataJson).toContain("subtitle");
    expect(repairable?.repairMetadataJson).not.toContain("test-token");
    expect(repairable?.subtitlePath).toBeUndefined();
    expect(existsSync(repairable?.outputPath ?? "")).toBe(true);
    // The HTML body reached the format check: the request was actually made.
    expect(htmlFetch).toHaveBeenCalled();
  });

  test("repairs missing subtitle sidecars without re-downloading the video", async () => {
    const service = buildService({
      repo,
      downloadsEnabled: true,
      ytDlpAvailable: true,
      downloadPath: tempDir,
      resolveDownloadStream: async () => ({
        stream: {
          url: "https://fresh.example/master.m3u8",
          headers: { Referer: "https://fresh.example" },
          timestamp: 0,
          subtitle: "https://fresh.example/subs/en.vtt",
          subtitleList: [{ url: "https://fresh.example/subs/en.vtt", language: "en" }],
        },
        providerId: "vidking",
        selectionChanged: false,
      }),
    });
    let ytDlpCalls = 0;
    spawnSpy.mockImplementation((command: string[]) => {
      if (command[0] !== "yt-dlp") {
        // SAFETY: deliberately partial test stub — the test only exercises the members it defines.
        return { stdout: streamOf(""), stderr: streamOf(""), exited: Promise.resolve(0) } as never;
      }
      ytDlpCalls += 1;
      const oIndex = command.indexOf("-o");
      const outputPath = oIndex >= 0 ? command[oIndex + 1] : command[command.length - 1];
      if (String(outputPath) === outputPath) writeFileSync(outputPath, "video-bytes");
      // SAFETY: test stub — supplies only the surface this test exercises.
      return {
        stdout: streamOf("[download] 100% of 1.2GiB\n"),
        stderr: streamOf("Duration: 00:00:10.00\n"),
        exited: Promise.resolve(0),
      } as never;
    });
    let subtitleAttempts = 0;
    // SAFETY: test stub — supplies only the surface this test exercises.
    globalThis.fetch = mock(async () => {
      subtitleAttempts += 1;
      if (subtitleAttempts === 1) return new Response("", { status: 503 });
      return new Response("WEBVTT\n\n00:00:00.000 --> 00:00:01.000\nHi");
    }) as never;

    const job = await service.enqueue({
      title: { id: "tmdb:1", type: "series", name: "Example" },
      episode: { season: 1, episode: 6, name: "Episode 6" },
      providerId: "vidking",
      mode: "series",
      audioPreference: "original",
      subtitlePreference: "en",
    });
    await service.processQueue();
    expect(repo.get(job.id)?.status).toBe("repairable");

    await service.retry(job.id);

    const repaired = repo.get(job.id);
    expect(ytDlpCalls).toBe(1);
    expect(repaired?.status).toBe("completed");
    expect(repaired?.subtitlePath).toBeDefined();
    expect(existsSync(repaired?.subtitlePath ?? "")).toBe(true);
  });

  test("repairs all repairable sidecars without re-downloading videos", async () => {
    const service = buildService({
      repo,
      downloadsEnabled: true,
      ytDlpAvailable: true,
      downloadPath: tempDir,
      resolveDownloadStream: async () => ({
        stream: {
          url: "https://fresh.example/master.m3u8",
          headers: { Referer: "https://fresh.example" },
          timestamp: 0,
          subtitle: "https://fresh.example/subs/en.vtt",
          subtitleList: [{ url: "https://fresh.example/subs/en.vtt", language: "en" }],
        },
        providerId: "vidking",
        selectionChanged: false,
      }),
    });
    let ytDlpCalls = 0;
    spawnSpy.mockImplementation((command: string[]) => {
      if (command[0] !== "yt-dlp") {
        // SAFETY: deliberately partial test stub — the test only exercises the members it defines.
        return { stdout: streamOf(""), stderr: streamOf(""), exited: Promise.resolve(0) } as never;
      }
      ytDlpCalls += 1;
      const oIndex = command.indexOf("-o");
      const outputPath = oIndex >= 0 ? command[oIndex + 1] : command[command.length - 1];
      if (String(outputPath) === outputPath) writeFileSync(outputPath, "video-bytes");
      // SAFETY: test stub — supplies only the surface this test exercises.
      return {
        stdout: streamOf("[download] 100% of 1.2GiB\n"),
        stderr: streamOf("Duration: 00:00:10.00\n"),
        exited: Promise.resolve(0),
      } as never;
    });
    let subtitleAttempts = 0;
    // SAFETY: test stub — supplies only the surface this test exercises.
    globalThis.fetch = mock(async () => {
      subtitleAttempts += 1;
      if (subtitleAttempts <= 2) return new Response("", { status: 503 });
      return new Response("WEBVTT\n\n00:00:00.000 --> 00:00:01.000\nHi");
    }) as never;

    const first = await service.enqueue({
      title: { id: "tmdb:1", type: "series", name: "Example" },
      episode: { season: 1, episode: 6, name: "Episode 6" },
      providerId: "vidking",
      mode: "series",
      audioPreference: "original",
      subtitlePreference: "en",
    });
    const second = await service.enqueue({
      title: { id: "tmdb:1", type: "series", name: "Example" },
      episode: { season: 1, episode: 7, name: "Episode 7" },
      providerId: "vidking",
      mode: "series",
      audioPreference: "original",
      subtitlePreference: "en",
    });
    await service.processQueue();
    await service.processQueue();

    expect(repo.get(first.id)?.status).toBe("repairable");
    expect(repo.get(second.id)?.status).toBe("repairable");

    await service.retry(first.id);
    await service.retry(second.id);

    expect(ytDlpCalls).toBe(2);
    expect(repo.get(first.id)?.status).toBe("completed");
    expect(repo.get(second.id)?.status).toBe("completed");
  });

  test("lists a repairable job once, as completed work rather than a failure", async () => {
    // #341: 'repairable' was returned by both listCompleted and listFailed, so
    // the download manager rendered one job as two rows sharing an id and
    // index-based selection acted on a phantom.
    const service = buildService({
      repo,
      downloadsEnabled: true,
      ytDlpAvailable: true,
      downloadPath: tempDir,
      resolveDownloadStream: async () => ({
        stream: {
          url: "https://fresh.example/master.m3u8",
          headers: { Referer: "https://fresh.example" },
          timestamp: 0,
          subtitle: "https://fresh.example/subs/en.vtt",
          subtitleList: [{ url: "https://fresh.example/subs/en.vtt", language: "en" }],
        },
        providerId: "vidking",
        selectionChanged: false,
      }),
    });
    spawnSpy.mockImplementation((command: string[]) => {
      if (command[0] !== "yt-dlp") {
        // SAFETY: deliberately partial test stub — the test only exercises the members it defines.
        return { stdout: streamOf(""), stderr: streamOf(""), exited: Promise.resolve(0) } as never;
      }
      const oIndex = command.indexOf("-o");
      const outputPath = oIndex >= 0 ? command[oIndex + 1] : command[command.length - 1];
      if (String(outputPath) === outputPath) writeFileSync(outputPath, "video-bytes");
      // SAFETY: test stub — supplies only the surface this test exercises.
      return {
        stdout: streamOf("[download] 100% of 1.2GiB\n"),
        stderr: streamOf("Duration: 00:00:10.00\n"),
        exited: Promise.resolve(0),
      } as never;
    });
    // Sidecar fetch keeps failing, so the job lands in 'repairable'.
    // SAFETY: test stub — supplies only the surface this test exercises.
    globalThis.fetch = mock(async () => new Response("", { status: 503 })) as never;

    const job = await service.enqueue({
      title: { id: "tmdb:1", type: "series", name: "Example" },
      episode: { season: 1, episode: 6, name: "Episode 6" },
      providerId: "vidking",
      mode: "series",
      audioPreference: "original",
      subtitlePreference: "en",
    });
    await service.processQueue();
    expect(repo.get(job.id)?.status).toBe("repairable");

    const ids = (jobs: readonly { id: string }[]) => jobs.map((entry) => entry.id);
    expect(ids(service.listCompleted(10))).toContain(job.id);
    expect(ids(service.listFailed(10))).not.toContain(job.id);
    expect(ids(service.listRepairable(10))).toContain(job.id);

    // The queue summary still calls it repairable, not failed.
    expect(service.describeQueueSummary()).toBeNull();
  });

  test("continues repair sweep when one repairable artifact is missing", async () => {
    const service = buildService({
      repo,
      downloadsEnabled: true,
      ytDlpAvailable: true,
      downloadPath: tempDir,
      resolveDownloadStream: async () => ({
        stream: {
          url: "https://fresh.example/master.m3u8",
          headers: { Referer: "https://fresh.example" },
          timestamp: 0,
          subtitle: "https://fresh.example/subs/en.vtt",
          subtitleList: [{ url: "https://fresh.example/subs/en.vtt", language: "en" }],
        },
        providerId: "vidking",
        selectionChanged: false,
      }),
    });
    let ytDlpCalls = 0;
    spawnSpy.mockImplementation((command: string[]) => {
      ytDlpCalls += 1;
      const oIndex = command.indexOf("-o");
      const outputPath = oIndex >= 0 ? command[oIndex + 1] : command[command.length - 1];
      if (String(outputPath) === outputPath) writeFileSync(outputPath, "video-bytes");
      // SAFETY: test stub — supplies only the surface this test exercises.
      return {
        stdout: streamOf("[download] 100% of 1.2GiB\n"),
        stderr: streamOf("Duration: 00:00:10.00\n"),
        exited: Promise.resolve(0),
      } as never;
    });
    let subtitleAttempts = 0;
    // SAFETY: test stub — supplies only the surface this test exercises.
    globalThis.fetch = mock(async () => {
      subtitleAttempts += 1;
      if (subtitleAttempts <= 2) return new Response("", { status: 503 });
      return new Response("WEBVTT\n\n00:00:00.000 --> 00:00:01.000\nHi");
    }) as never;

    const first = await service.enqueue({
      title: { id: "tmdb:1", type: "series", name: "Example" },
      episode: { season: 1, episode: 6, name: "Episode 6" },
      providerId: "vidking",
      mode: "series",
      audioPreference: "original",
      subtitlePreference: "en",
    });
    const second = await service.enqueue({
      title: { id: "tmdb:1", type: "series", name: "Example" },
      episode: { season: 1, episode: 7, name: "Episode 7" },
      providerId: "vidking",
      mode: "series",
      audioPreference: "original",
      subtitlePreference: "en",
    });
    await service.processQueue();
    await service.processQueue();

    const secondOutput = repo.get(second.id)?.outputPath;
    if (secondOutput) rmSync(secondOutput, { force: true });

    await service.retry(first.id);
    await service.retry(second.id).catch(() => undefined);

    expect(ytDlpCalls).toBe(2);
    expect(repo.get(first.id)?.status).toBe("completed");
    expect(repo.get(second.id)?.status).toBe("failed");
    expect(repo.get(second.id)?.failureKind).toBe("artifact-missing");
  });

  test("records optional artwork misses without marking the video failed", async () => {
    const service = buildService({
      repo,
      downloadsEnabled: true,
      ytDlpAvailable: true,
      downloadPath: tempDir,
    });
    spawnSpy.mockImplementation((command: string[]) => {
      const oIndex = command.indexOf("-o");
      const outputPath = oIndex >= 0 ? command[oIndex + 1] : command[command.length - 1];
      if (String(outputPath) === outputPath) writeFileSync(outputPath, "video-bytes");
      // SAFETY: test stub — supplies only the surface this test exercises.
      return {
        stdout: streamOf("[download] 100% of 1.2GiB\n"),
        stderr: streamOf("Duration: 00:00:10.00\n"),
        exited: Promise.resolve(0),
      } as never;
    });
    // SAFETY: test stub — supplies only the surface this test exercises.
    globalThis.fetch = mock(
      async () => new Response("not an image", { headers: { "content-type": "text/plain" } }),
    ) as never;

    const job = await service.enqueue({
      title: {
        id: "tmdb:1",
        type: "series",
        name: "Example",
        posterUrl: "https://img.example/poster.jpg",
      },
      episode: { season: 1, episode: 7, name: "Episode 7" },
      stream: downloadStream("vidking", {
        url: "https://example.com/master.m3u8",
        headers: {},
        timestamp: 0,
      }),
      providerId: "vidking",
    });
    await service.processQueue();
    await waitUntil(() => repo.get(job.id)?.status === "completed-with-notes");

    const completed = repo.get(job.id);
    expect(completed?.status).toBe("completed-with-notes");
    expect(completed?.artifactStatus).toBe("optional-missing");
    expect(existsSync(completed?.outputPath ?? "")).toBe(true);
  });

  test("marks zero-byte artifacts invalid instead of completed", async () => {
    const service = buildService({
      repo,
      downloadsEnabled: true,
      ytDlpAvailable: true,
      downloadPath: tempDir,
      abortGraceMs: 1,
    });
    spawnSpy.mockImplementation((command: string[]) => {
      const oIndex = command.indexOf("-o");
      const outputPath = oIndex >= 0 ? command[oIndex + 1] : command[command.length - 1];
      if (String(outputPath) === outputPath) writeFileSync(outputPath, "");
      // SAFETY: test stub — supplies only the surface this test exercises.
      return {
        stdout: streamOf("[download] 100% of 1.2GiB\n"),
        stderr: streamOf("Duration: 00:00:10.00\n"),
        exited: Promise.resolve(0),
      } as never;
    });

    const job = await service.enqueue({
      title: { id: "tmdb:1", type: "series", name: "Example" },
      episode: { season: 1, episode: 1, name: "Episode 1" },
      stream: downloadStream("vidking", {
        url: "https://example.com/master.m3u8",
        headers: {},
        timestamp: 0,
      }),
      providerId: "vidking",
    });
    writeFileSync(job.outputPath, "last-known-good");
    await service.processQueue();

    const reloaded = repo.get(job.id);
    expect(reloaded?.status).toBe("failed");
    expect(reloaded?.failureKind).toBe("artifact-invalid");
    expect(reloaded?.artifactStatus).toBe("invalid-file");
    expect(await Bun.file(job.outputPath).text()).toBe("last-known-good");
  });

  test("uses per-job destination override", async () => {
    const customDir = join(tempDir, "custom-destination");
    const service = buildService({
      repo,
      downloadsEnabled: true,
      ytDlpAvailable: true,
      downloadPath: join(tempDir, "default"),
    });

    const job = await service.enqueue({
      title: { id: "tmdb:2", type: "movie", name: "Custom Movie" },
      episode: { season: 1, episode: 1 },
      stream: downloadStream("vidking", {
        url: "https://example.com/movie.m3u8",
        headers: {},
        timestamp: 0,
      }),
      providerId: "vidking",
      outputDirectory: customDir,
    });

    expect(job.outputPath.startsWith(customDir)).toBe(true);
    expect(existsSync(customDir)).toBe(true);
  });

  test("uses media-server friendly output hierarchy", async () => {
    const service = buildService({
      repo,
      downloadsEnabled: true,
      ytDlpAvailable: true,
      downloadPath: tempDir,
    });

    const episodeJob = await service.enqueue({
      title: { id: "tmdb:1396", type: "series", name: "Breaking Bad", year: "2008" },
      episode: { season: 4, episode: 12, name: "End Times" },
      stream: downloadStream("vidking", {
        url: "https://example.com/master.m3u8",
        headers: {},
        timestamp: 0,
      }),
      providerId: "vidking",
    });
    const movieJob = await service.enqueue({
      title: { id: "tmdb:438631", type: "movie", name: "Dune", year: "2021-09-15" },
      stream: downloadStream("vidking", {
        url: "https://example.com/movie.m3u8",
        headers: {},
        timestamp: 0,
      }),
      providerId: "vidking",
    });

    expect(episodeJob.outputPath).toBe(
      join(tempDir, "Breaking Bad (2008)", "Season 04", "Breaking Bad - S04E12.mp4"),
    );
    expect(movieJob.outputPath).toBe(join(tempDir, "Dune (2021)", "Dune (2021).mp4"));
  });

  test("schedules retry for transient failures", async () => {
    const service = buildService({
      repo,
      downloadsEnabled: true,
      ytDlpAvailable: true,
      downloadPath: tempDir,
    });
    spawnSpy.mockImplementation(
      () =>
        // SAFETY: test stub — supplies only the surface this test exercises.
        ({
          stdout: streamOf(""),
          stderr: streamOf("connection timed out"),
          exited: Promise.resolve(1),
        }) as never,
    );

    const job = await service.enqueue({
      title: { id: "tmdb:1", type: "series", name: "Example" },
      episode: { season: 1, episode: 1, name: "Episode 1" },
      stream: downloadStream("vidking", {
        url: "https://example.com/master.m3u8",
        headers: {},
        timestamp: 0,
      }),
      providerId: "vidking",
    });
    await service.processQueue();

    const reloaded = repo.get(job.id);
    expect(reloaded?.status).toBe("queued");
    expect(reloaded?.retryCount).toBe(1);
    expect(reloaded?.nextRetryAt).toBeDefined();
  });

  test("aborts active process and marks job aborted", async () => {
    const processStarted = Promise.withResolvers<void>();
    const service = buildService({
      repo,
      downloadsEnabled: true,
      ytDlpAvailable: true,
      downloadPath: tempDir,
    });

    let resolveExit: ((code: number) => void) | null = null;
    const exited = new Promise<number>((resolve) => {
      resolveExit = resolve;
    });
    const killSignals: unknown[] = [];
    spawnSpy.mockImplementation(() => {
      processStarted.resolve();
      // SAFETY: test stub — supplies only the surface this test exercises.
      return {
        stdout: streamOf(""),
        stderr: streamOf(""),
        exited,
        kill: <T>(signal?: T) => {
          killSignals.push(signal);
          if (signal === "SIGKILL") resolveExit?.(1);
        },
      } as never;
    });

    const job = await service.enqueue({
      title: { id: "tmdb:1", type: "series", name: "Example" },
      episode: { season: 1, episode: 1, name: "Episode 1" },
      stream: downloadStream("vidking", {
        url: "https://example.com/master.m3u8",
        headers: {},
        timestamp: 0,
      }),
      providerId: "vidking",
    });

    const running = service.processQueue();
    // Await the spawn acknowledgment, not the earlier durable running lease.
    // Registration finishes synchronously before this continuation resumes.
    await processStarted.promise;
    await service.abort(job.id);
    await running;

    expect(repo.get(job.id)?.status).toBe("aborted");
    expect(killSignals).toEqual(["SIGTERM", "SIGKILL"]);
  });

  test("pauses active downloads for shutdown and leaves them retryable", async () => {
    const processStarted = Promise.withResolvers<void>();
    const service = buildService({
      repo,
      downloadsEnabled: true,
      ytDlpAvailable: true,
      downloadPath: tempDir,
      abortGraceMs: 1,
    });

    let resolveExit: ((code: number) => void) | null = null;
    const exited = new Promise<number>((resolve) => {
      resolveExit = resolve;
    });
    spawnSpy.mockImplementation(() => {
      processStarted.resolve();
      // SAFETY: test stub — supplies only the surface this test exercises.
      return {
        stdout: streamOf(""),
        stderr: streamOf(""),
        exited,
        kill: <T>(signal?: T) => {
          if (signal === "SIGKILL") resolveExit?.(1);
        },
      } as never;
    });

    const job = await service.enqueue({
      title: { id: "tmdb:1", type: "series", name: "Example" },
      episode: { season: 1, episode: 1, name: "Episode 1" },
      stream: downloadStream("vidking", {
        url: "https://example.com/master.m3u8",
        headers: {},
        timestamp: 0,
      }),
      providerId: "vidking",
    });

    const running = service.processQueue();
    await processStarted.promise;
    await service.pauseActiveJobsForShutdown("download paused by test shutdown");
    await running;

    const reloaded = repo.get(job.id);
    expect(reloaded?.status).toBe("queued");
    expect(reloaded?.errorMessage).toBe("download paused by test shutdown");
    expect(reloaded?.nextRetryAt).toBeDefined();
  }, 60_000);

  test("does not schedule retry for terminal failures", async () => {
    const service = buildService({
      repo,
      downloadsEnabled: true,
      ytDlpAvailable: true,
      downloadPath: tempDir,
    });
    spawnSpy.mockImplementation(
      () =>
        // SAFETY: test stub — supplies only the surface this test exercises.
        ({
          stdout: streamOf(""),
          stderr: streamOf("yt-dlp: invalid argument\n"),
          exited: Promise.resolve(1),
        }) as never,
    );

    const job = await service.enqueue({
      title: { id: "tmdb:1", type: "series", name: "Example" },
      episode: { season: 1, episode: 1, name: "Episode 1" },
      stream: downloadStream("vidking", {
        url: "https://example.com/master.m3u8",
        headers: {},
        timestamp: 0,
      }),
      providerId: "vidking",
    });
    await service.processQueue();

    const reloaded = repo.get(job.id);
    expect(reloaded?.status).toBe("failed");
    expect(reloaded?.failureKind).toBe("ytdlp-config");
    expect(reloaded?.retryCount).toBe(1);
  });

  test.each([false, true])(
    "legacy recovery preserves an unproved destination (ffprobe=%s)",
    async (ffprobeAvailable) => {
      const service = buildService({
        repo,
        downloadsEnabled: true,
        ytDlpAvailable: true,
        downloadPath: tempDir,
      });
      const job = await service.enqueue({
        title: { id: "tmdb:784", type: "movie", name: "Unproved legacy destination" },
        providerId: "vidking",
        stream: downloadStream("vidking", {
          url: "https://example.com/video.mp4",
          headers: {},
          timestamp: 0,
        }),
      });
      markLegacyRunning(repo, db, job.id, new Date(Date.now() - 120_000).toISOString());
      writeFileSync(job.outputPath, "user-owned bytes");
      const recovery = buildService({
        repo,
        downloadsEnabled: false,
        ytDlpAvailable: false,
        downloadPath: tempDir,
        ffprobeAvailable,
      });
      const events: string[] = [];
      recovery.onEvent((event) => events.push(event.type));
      await recovery.processQueue();
      expect(await Bun.file(job.outputPath).text()).toBe("user-owned bytes");
      expect(repo.get(job.id)?.status).toBe("failed");
      expect(events).not.toContain("complete");
      expect(spawnSpy).not.toHaveBeenCalled();
    },
  );

  test("adopts a valid output published before a crash instead of downloading it again", async () => {
    const enqueueService = buildService({
      repo,
      downloadsEnabled: true,
      ytDlpAvailable: true,
      downloadPath: tempDir,
    });
    const job = await enqueueService.enqueue({
      title: { id: "tmdb:1", type: "movie", name: "Crash Window" },
      stream: downloadStream("vidking", {
        url: "https://example.com/master.m3u8",
        headers: {},
        timestamp: 0,
      }),
      providerId: "vidking",
      mode: "series",
    });
    expect(markLegacyRunning(repo, db, job.id, "2026-04-29T00:01:00.000Z")).toBeTruthy();
    writeFileSync(job.tempPath, "valid-media-bytes");
    nativeFs.linkSync(job.tempPath, job.outputPath);

    const recoveryService = buildService({
      repo,
      downloadsEnabled: false,
      ytDlpAvailable: false,
      downloadPath: tempDir,
    });
    await recoveryService.processQueue();

    expect(spawnSpy).not.toHaveBeenCalled();
    expect(repo.get(job.id)?.status).toBe("completed");
    expect(repo.get(job.id)?.fileSize).toBe("valid-media-bytes".length);
    expect(existsSync(job.outputPath)).toBe(true);
    // Expiry does not prove that a legacy worker stopped writing its shared staging name.
    expect(existsSync(job.tempPath)).toBe(true);
  });

  test("removes an invalid published output before retrying an interrupted job", async () => {
    const enqueueService = buildService({
      repo,
      downloadsEnabled: true,
      ytDlpAvailable: true,
      downloadPath: tempDir,
    });
    const job = await enqueueService.enqueue({
      title: { id: "tmdb:2", type: "movie", name: "Empty Crash Window" },
      stream: downloadStream("vidking", {
        url: "https://example.com/master.m3u8",
        headers: {},
        timestamp: 0,
      }),
      providerId: "vidking",
      mode: "series",
    });
    expect(markLegacyRunning(repo, db, job.id, "2026-04-29T00:01:00.000Z")).toBeTruthy();
    writeFileSync(job.tempPath, "");
    nativeFs.linkSync(job.tempPath, job.outputPath);

    const recoveryService = buildService({
      repo,
      downloadsEnabled: false,
      ytDlpAvailable: false,
      downloadPath: tempDir,
    });
    await recoveryService.processQueue();

    expect(spawnSpy).not.toHaveBeenCalled();
    expect(repo.get(job.id)?.status).toBe("queued");
    expect(repo.get(job.id)?.errorMessage).toBe(
      "download interrupted after publishing an invalid artifact",
    );
    expect(existsSync(job.outputPath)).toBe(false);
    // Expiry does not prove that a legacy worker stopped writing its shared staging name.
    expect(existsSync(job.tempPath)).toBe(true);
  });

  test("preserves a valid published output when recovery persistence fails", async () => {
    const enqueueService = buildService({
      repo,
      downloadsEnabled: true,
      ytDlpAvailable: true,
      downloadPath: tempDir,
    });
    const job = await enqueueService.enqueue({
      title: { id: "tmdb:6", type: "movie", name: "Commit Failure" },
      stream: downloadStream("vidking", {
        url: "https://example.com/master.m3u8",
        headers: {},
        timestamp: 0,
      }),
      providerId: "vidking",
      mode: "series",
    });
    expect(markLegacyRunning(repo, db, job.id, "2026-04-29T00:01:00.000Z")).toBeTruthy();
    writeFileSync(job.tempPath, "valid-media-that-must-survive");
    nativeFs.linkSync(job.tempPath, job.outputPath);
    const updateFileSizeSpy = spyOn(repo, "updateFileSize").mockImplementation(() => {
      throw new Error("simulated SQLite write failure");
    });

    const recoveryService = buildService({
      repo,
      downloadsEnabled: false,
      ytDlpAvailable: false,
      downloadPath: tempDir,
    });
    await expect(recoveryService.processQueue()).rejects.toThrow("simulated SQLite write failure");

    expect(existsSync(job.outputPath)).toBe(true);
    expect(await Bun.file(job.outputPath).text()).toBe("valid-media-that-must-survive");
    updateFileSizeSpy.mockRestore();
  });

  test("preserves a published artifact when recovery ffprobe reaches its deadline", async () => {
    const enqueueService = buildService({
      repo,
      downloadsEnabled: true,
      ytDlpAvailable: true,
      downloadPath: tempDir,
    });
    const job = await enqueueService.enqueue({
      title: { id: "tmdb:7", type: "movie", name: "Probe Timeout" },
      stream: downloadStream("vidking", {
        url: "https://secret.example/master.m3u8",
        headers: {},
        timestamp: 0,
      }),
      providerId: "vidking",
      mode: "series",
    });
    expect(markLegacyRunning(repo, db, job.id, "2026-04-29T00:01:00.000Z")).toBeTruthy();
    writeFileSync(job.tempPath, "published-media-that-must-survive");
    nativeFs.linkSync(job.tempPath, job.outputPath);

    const probe = createHangingProbe("SIGKILL");
    whichSpy.mockImplementation((name: string) => (name === "ffprobe" ? "/usr/bin/ffprobe" : null));
    spawnSpy.mockImplementation(() => probe.process);
    const recoveryService = buildService({
      repo,
      downloadsEnabled: false,
      ytDlpAvailable: false,
      ffprobeAvailable: true,
      downloadPath: tempDir,
      ffprobeDeadline: () => ({ expired: Promise.resolve(), cancel() {} }),
    });

    await recoveryService.processQueue();

    const recovered = repo.get(job.id);
    expect(probe.killSignals).toEqual(["SIGTERM", "SIGKILL"]);
    expect(existsSync(job.outputPath)).toBe(true);
    expect(await Bun.file(job.outputPath).text()).toBe("published-media-that-must-survive");
    expect(recovered?.status).toBe("failed");
    expect(recovered?.failureKind).toBe("artifact-timeout");
    expect(recovered?.errorMessage).toBe(
      "artifact-validation-timeout: ffprobe exceeded 30000ms deadline",
    );
    expect(recovered?.errorMessage).not.toContain(job.outputPath);
    expect(recovered?.errorMessage).not.toContain("secret.example");
  });

  test("shutdown owns a standalone metadata probe without changing its saved job", async () => {
    let expireProbe!: () => void;
    const expired = new Promise<void>((resolve) => {
      expireProbe = resolve;
    });
    const service = buildService({
      repo,
      downloadsEnabled: true,
      ytDlpAvailable: true,
      ffprobeAvailable: true,
      downloadPath: tempDir,
      ffprobeDeadline: () => ({ expired, cancel() {} }),
    });
    const job = await service.enqueue({
      title: { id: "tmdb:8", type: "movie", name: "Metadata Probe" },
      stream: downloadStream("vidking", {
        url: "https://example.com/master.m3u8",
        headers: {},
        timestamp: 0,
      }),
      providerId: "vidking",
      mode: "series",
    });
    writeFileSync(job.outputPath, "keep-the-published-artifact");
    const probe = createHangingProbe("SIGTERM");
    let markStarted!: () => void;
    const started = new Promise<void>((resolve) => {
      markStarted = resolve;
    });
    whichSpy.mockImplementation((name: string) => (name === "ffprobe" ? "/usr/bin/ffprobe" : null));
    spawnSpy.mockImplementation(() => {
      markStarted();
      return probe.process;
    });
    const repair = service.repairArtifactMetadata([job.id]);
    await started;
    await service.pauseActiveJobsForShutdown("metadata probe shutdown");
    const ownedByShutdown = probe.killSignals.length > 0;
    // Always settle the fixture, including on the failing-before implementation.
    if (!ownedByShutdown) expireProbe();
    await repair;
    expect(ownedByShutdown).toBe(true);
    expect(probe.stdoutCancelled).toBe(true);
    expect(repo.get(job.id)?.status).toBe("queued");
    expect(await Bun.file(job.outputPath).text()).toBe("keep-the-published-artifact");
  });

  test("shutdown owns a recovery ffprobe and preserves its published artifact", async () => {
    const enqueueService = buildService({
      repo,
      downloadsEnabled: true,
      ytDlpAvailable: true,
      downloadPath: tempDir,
    });
    const job = await enqueueService.enqueue({
      title: { id: "tmdb:8", type: "movie", name: "Recovery Shutdown" },
      stream: downloadStream("vidking", {
        url: "https://example.com/master.m3u8",
        headers: {},
        timestamp: 0,
      }),
      providerId: "vidking",
      mode: "series",
    });
    expect(markLegacyRunning(repo, db, job.id, "2026-04-29T00:01:00.000Z")).toBeTruthy();
    writeFileSync(job.tempPath, "published-media-that-must-survive-shutdown");
    nativeFs.linkSync(job.tempPath, job.outputPath);

    let expireProbe!: () => void;
    let deadlineCount = 0;
    const probeDeadline = new Promise<void>((resolve) => {
      expireProbe = resolve;
    });
    const probe = createHangingProbe("SIGTERM");
    whichSpy.mockImplementation((name: string) => (name === "ffprobe" ? "/usr/bin/ffprobe" : null));
    let markProbeStarted!: () => void;
    const probeStarted = new Promise<void>((resolve) => {
      markProbeStarted = resolve;
    });
    spawnSpy.mockImplementation(() => {
      markProbeStarted();
      return probe.process;
    });
    const recoveryService = buildService({
      repo,
      downloadsEnabled: false,
      ytDlpAvailable: false,
      ffprobeAvailable: true,
      downloadPath: tempDir,
      ffprobeDeadline: () => {
        deadlineCount += 1;
        return {
          expired: deadlineCount === 1 ? probeDeadline : Promise.resolve(),
          cancel() {},
        };
      },
    });

    const processing = recoveryService.processQueue();
    await probeStarted;
    await recoveryService.pauseActiveJobsForShutdown("download paused by recovery shutdown");
    const killedBeforeDeadline = probe.killSignals.length > 0;
    expireProbe();
    await processing;

    const recovered = repo.get(job.id);
    expect(killedBeforeDeadline).toBe(true);
    expect(probe.stdoutCancelled).toBe(true);
    expect(probe.killSignals).toEqual(["SIGTERM"]);
    expect(existsSync(job.outputPath)).toBe(true);
    expect(await Bun.file(job.outputPath).text()).toBe(
      "published-media-that-must-survive-shutdown",
    );
    expect(recovered?.status).toBe("queued");
    expect(recovered?.failureKind).toBe("interrupted");
    expect(recovered?.errorMessage).toBe("download paused by recovery shutdown");
  });

  test("supervises startup reconciliation failures without an unhandled rejection", async () => {
    const events: DiagnosticEventInput[] = [];
    const service = buildService({
      repo,
      downloadsEnabled: true,
      ytDlpAvailable: true,
      downloadPath: tempDir,
      diagnostics: {
        record: (event) => events.push(event),
      },
    });
    const secretUrl =
      "https://cdn.example.test/private/manifest.m3u8?token=sentinel-secret-never-log";
    const listRunningSpy = spyOn(repo, "listRunning").mockImplementation(() => {
      throw new Error(`simulated SQLite failure while reading ${secretUrl}`);
    });
    const unhandled: unknown[] = [];
    const onUnhandled = <T>(reason: T) => unhandled.push(reason);
    process.on("unhandledRejection", onUnhandled);

    try {
      expect(service.kickQueue("startup")).toBeUndefined();
      await waitUntil(() => events.length === 1);
      await Promise.resolve();
      await Promise.resolve();

      expect(unhandled).toEqual([]);
      expect(events).toHaveLength(1);
      expect(events[0]?.category).toBe("download");
      expect(events[0]?.operation).toBe("download.queue.pass.failed");
      expect(events[0]?.context).toMatchObject({
        source: "startup",
        stage: "reconcile",
        status: "failed",
        severity: "degraded",
      });
      const serialized = JSON.stringify(events);
      expect(serialized).not.toContain(secretUrl);
      expect(serialized).not.toContain("sentinel-secret-never-log");
      expect(serialized).toContain("[redacted]");
      expect(serialized.length).toBeLessThan(2_000);
    } finally {
      process.off("unhandledRejection", onUnhandled);
      listRunningSpy.mockRestore();
    }
  });

  test("contains diagnostic and logger failures inside the supervised queue boundary", async () => {
    let reporterCalls = 0;
    const service = buildService({
      repo,
      downloadsEnabled: true,
      ytDlpAvailable: true,
      downloadPath: tempDir,
      diagnostics: {
        record: () => {
          reporterCalls += 1;
          throw new Error("diagnostics sink unavailable");
        },
      },
      logger: {
        debug() {},
        info() {},
        warn() {
          throw new Error("logger unavailable");
        },
        error() {},
        fatal() {},
        child() {
          return this;
        },
      },
    });
    const listRunningSpy = spyOn(repo, "listRunning").mockImplementation(() => {
      throw new Error("simulated SQLite failure");
    });
    const unhandled: unknown[] = [];
    const onUnhandled = <T>(reason: T) => unhandled.push(reason);
    process.on("unhandledRejection", onUnhandled);

    try {
      service.kickQueue("startup");
      await waitUntil(() => reporterCalls === 1);
      await nextTurn();
      await nextTurn();
      expect(unhandled).toEqual([]);
    } finally {
      process.off("unhandledRejection", onUnhandled);
      listRunningSpy.mockRestore();
    }
  });

  test("resets a failed supervised pass so a later kick completes queued work", async () => {
    const events: DiagnosticEventInput[] = [];
    const service = buildService({
      repo,
      downloadsEnabled: true,
      ytDlpAvailable: true,
      downloadPath: tempDir,
      diagnostics: {
        record: (event) => events.push(event),
      },
    });
    const originalListRunning = repo.listRunning.bind(repo);
    let failReconciliation = true;
    const listRunningSpy = spyOn(repo, "listRunning").mockImplementation((limit) => {
      if (failReconciliation) throw new Error("simulated SQLite failure");
      return originalListRunning(limit);
    });

    service.kickQueue("startup");
    await waitUntil(() => events.length === 1);
    failReconciliation = false;
    spawnSpy.mockImplementation((command: string[]) => {
      const oIndex = command.indexOf("-o");
      const outputPath = oIndex >= 0 ? command[oIndex + 1] : command[command.length - 1];
      if (String(outputPath) === outputPath) writeFileSync(outputPath, "video-bytes");
      // SAFETY: test stub — supplies only the surface this test exercises.
      return {
        stdout: streamOf("[download] 100% of 1.2GiB\n"),
        stderr: streamOf(""),
        exited: Promise.resolve(0),
      } as never;
    });
    const job = await service.enqueue({
      title: { id: "tmdb:queue-retry", type: "movie", name: "Queue Retry" },
      stream: downloadStream("vidking", {
        url: "https://example.com/master.m3u8",
        headers: {},
        timestamp: 0,
      }),
      providerId: "vidking",
      mode: "series",
    });

    service.kickQueue("download-intent");
    await waitUntil(() => repo.get(job.id)?.status === "completed");

    expect(repo.get(job.id)?.status).toBe("completed");
    listRunningSpy.mockRestore();
  });

  test("records the known worker and job when a queue worker fails unexpectedly", async () => {
    const events: DiagnosticEventInput[] = [];
    const service = buildService({
      repo,
      downloadsEnabled: true,
      ytDlpAvailable: true,
      downloadPath: tempDir,
      diagnostics: {
        record: (event) => events.push(event),
      },
    });
    const job = await service.enqueue({
      title: { id: "tmdb:worker-context", type: "movie", name: "Worker Context" },
      stream: downloadStream("vidking", {
        url: "https://example.com/master.m3u8",
        headers: {},
        timestamp: 0,
      }),
      providerId: "vidking",
      mode: "series",
    });
    const markRunningSpy = spyOn(repo, "markRunning").mockImplementation(() => {
      throw new Error(
        "simulated SQLite claim failure https://cdn.example.test/file?token=worker-secret",
      );
    });

    service.kickQueue("download-manager");
    await waitUntil(() => events.length === 1);

    expect(events[0]?.context).toMatchObject({
      source: "download-manager",
      stage: "worker",
      workerIndex: 0,
      jobId: job.id,
    });
    expect(JSON.stringify(events)).not.toContain("worker-secret");
    markRunningSpy.mockRestore();
  });

  test("attributes a failed second claim after another process wins the first job", async () => {
    const events: DiagnosticEventInput[] = [];
    const service = buildService({
      repo,
      downloadsEnabled: true,
      ytDlpAvailable: true,
      downloadPath: tempDir,
      diagnostics: {
        record: (event) => events.push(event),
      },
      // SAFETY: test stub — supplies only the surface this test exercises.
      configService: {
        downloadsEnabled: true,
        downloadPath: tempDir,
        maxConcurrentDownloads: 1,
        // Match buildService's default: keep admission deterministic instead of
        // reading the real volume's free space (a full disk would fail this test).
        offlineFreeSpaceReserveBytes: 0,
      } as ConfigService,
    });
    const firstJob = await service.enqueue({
      title: { id: "tmdb:claim-a", type: "movie", name: "Claim A" },
      stream: downloadStream("vidking", {
        url: "https://example.com/a.m3u8",
        headers: {},
        timestamp: 0,
      }),
      providerId: "vidking",
      mode: "series",
    });
    const secondJob = await service.enqueue({
      title: { id: "tmdb:claim-b", type: "movie", name: "Claim B" },
      stream: downloadStream("vidking", {
        url: "https://example.com/b.m3u8",
        headers: {},
        timestamp: 0,
      }),
      providerId: "vidking",
      mode: "series",
    });
    // This test covers competing claims, not equal-timestamp UUID ordering.
    // Anchor A before the records we just wrote without sleeping for a tick.
    const earlier = new Date(
      Math.min(Date.parse(firstJob.createdAt), Date.parse(secondJob.createdAt)) - 1,
    ).toISOString();
    db.run("UPDATE download_jobs SET created_at = ? WHERE id = ?", [earlier, firstJob.id]);
    const originalMarkRunning = repo.markRunning.bind(repo);
    const claimedJobIds: string[] = [];
    const markRunningSpy = spyOn(repo, "markRunning").mockImplementation((jobId, updatedAt) => {
      claimedJobIds.push(jobId);
      if (claimedJobIds.length === 1) {
        // Simulate another Kunai process winning this row between selection and
        // our compare-and-set. The durable update makes the recursive pass pick B.
        expect(originalMarkRunning(jobId, updatedAt)).toBeTruthy();
        return undefined;
      }
      throw new Error("simulated SQLite claim failure for job B");
    });

    service.kickQueue("download-manager");
    await waitUntil(() => events.length === 1);

    expect(claimedJobIds).toEqual([firstJob.id, secondJob.id]);
    expect(events[0]?.context).toMatchObject({
      source: "download-manager",
      stage: "worker",
      workerIndex: 0,
      jobId: secondJob.id,
    });
    markRunningSpy.mockRestore();
  });

  test("keeps processQueue and drainQueue failures explicit for awaited callers", async () => {
    const service = buildService({
      repo,
      downloadsEnabled: true,
      ytDlpAvailable: true,
      downloadPath: tempDir,
    });
    await service.enqueue({
      title: { id: "tmdb:awaited-failure", type: "movie", name: "Awaited Failure" },
      stream: downloadStream("vidking", {
        url: "https://example.com/master.m3u8",
        headers: {},
        timestamp: 0,
      }),
      providerId: "vidking",
      mode: "series",
    });
    const listRunningSpy = spyOn(repo, "listRunning").mockImplementation(() => {
      throw new Error("simulated SQLite failure");
    });

    await expect(service.processQueue()).rejects.toThrow("simulated SQLite failure");
    await expect(service.drainQueue()).rejects.toThrow("simulated SQLite failure");
    listRunningSpy.mockRestore();
  });

  test("waits for sibling queue workers before rejecting and reopening admission", async () => {
    const service = buildService({
      repo,
      downloadsEnabled: true,
      ytDlpAvailable: true,
      downloadPath: tempDir,
      // SAFETY: test stub — supplies only the surface this test exercises.
      configService: {
        downloadsEnabled: true,
        downloadPath: tempDir,
        maxConcurrentDownloads: 2,
      } as ConfigService,
    });
    const workerFailure = new Error("worker A failed");
    let calls = 0;
    let siblingProgress = 0;
    let releaseSibling!: () => void;
    let markSiblingStarted!: () => void;
    const siblingStarted = new Promise<void>((resolve) => {
      markSiblingStarted = resolve;
    });
    const processNextSpy = spyOn(service, "processNextQueued").mockImplementation(() => {
      calls += 1;
      if (calls === 1) return Promise.reject(workerFailure);
      if (calls === 2) {
        markSiblingStarted();
        return new Promise((resolve) => {
          releaseSibling = () => {
            siblingProgress += 1;
            resolve(null);
          };
        });
      }
      return Promise.resolve(null);
    });

    let settled = false;
    const running = service.processQueue();
    void running.then(
      () => {
        settled = true;
        return undefined;
      },
      () => {
        settled = true;
        return undefined;
      },
    );
    await siblingStarted;
    await Promise.resolve();
    await Promise.resolve();

    expect(settled).toBe(false);
    await service.processQueue();
    expect(calls).toBe(2);

    releaseSibling();
    await expect(running).rejects.toBe(workerFailure);
    expect(siblingProgress).toBe(1);

    let laterPassCalls = 0;
    processNextSpy.mockImplementation(() => {
      laterPassCalls += 1;
      return Promise.resolve(null);
    });
    await service.processQueue();
    expect(laterPassCalls).toBe(2);
    processNextSpy.mockRestore();
  }, 60_000);

  test("aggregates multiple worker failures with a bounded redacted message", async () => {
    const service = buildService({
      repo,
      downloadsEnabled: true,
      ytDlpAvailable: true,
      downloadPath: tempDir,
      // SAFETY: test stub — supplies only the surface this test exercises.
      configService: {
        downloadsEnabled: true,
        downloadPath: tempDir,
        maxConcurrentDownloads: 2,
      } as ConfigService,
    });
    const processNextSpy = spyOn(service, "processNextQueued").mockImplementationOnce(() =>
      Promise.reject(
        new Error(
          "worker A failed https://cdn.example.test/one.m3u8?token=sentinel-secret-never-log",
        ),
      ),
    );
    processNextSpy.mockImplementationOnce(() =>
      Promise.reject(new Error("worker B failed ".repeat(100))),
    );

    let failure: unknown;
    try {
      await service.processQueue();
    } catch (error) {
      failure = error;
    }

    expect(failure).toBeInstanceOf(AggregateError);
    // SAFETY: test stub — supplies only the surface this test exercises.
    expect((failure as AggregateError).errors).toHaveLength(2);
    // SAFETY: test stub — supplies only the surface this test exercises.
    expect((failure as Error).message).not.toContain("sentinel-secret-never-log");
    // SAFETY: test stub — supplies only the surface this test exercises.
    expect((failure as Error).message.length).toBeLessThan(500);
    processNextSpy.mockRestore();
  });

  test("redacts and bounds hostile error names in an aggregate worker summary", async () => {
    const service = buildService({
      repo,
      downloadsEnabled: true,
      ytDlpAvailable: true,
      downloadPath: tempDir,
      // SAFETY: test stub — supplies only the surface this test exercises.
      configService: {
        downloadsEnabled: true,
        downloadPath: tempDir,
        maxConcurrentDownloads: 2,
      } as ConfigService,
    });
    const namedFailure = new Error("worker A failed");
    namedFailure.name = "https://x.test/?token=hostile-name-secret";
    const longNamedFailure = new Error("worker B failed");
    longNamedFailure.name = "E".repeat(200);
    const processNextSpy = spyOn(service, "processNextQueued")
      .mockImplementationOnce(() => Promise.reject(namedFailure))
      .mockImplementationOnce(() => Promise.reject(longNamedFailure));

    let failure: unknown;
    try {
      await service.processQueue();
    } catch (error) {
      failure = error;
    }

    expect(failure).toBeInstanceOf(AggregateError);
    // SAFETY: test stub — supplies only the surface this test exercises.
    expect((failure as AggregateError).errors).toEqual([namedFailure, longNamedFailure]);
    // SAFETY: test stub — supplies only the surface this test exercises.
    expect((failure as Error).message).not.toContain("hostile-name");
    // SAFETY: test stub — supplies only the surface this test exercises.
    expect((failure as Error).message).toContain("token=[redacted]");
    // SAFETY: test stub — supplies only the surface this test exercises.
    expect((failure as Error).message).not.toContain("E".repeat(41));
    // SAFETY: test stub — supplies only the surface this test exercises.
    expect((failure as Error).message.length).toBeLessThan(500);
    processNextSpy.mockRestore();
  });

  test("does not recover a freshly heartbeating job owned by another process", async () => {
    const enqueueService = buildService({
      repo,
      downloadsEnabled: true,
      ytDlpAvailable: true,
      downloadPath: tempDir,
    });
    const job = await enqueueService.enqueue({
      title: { id: "tmdb:3", type: "movie", name: "Active Elsewhere" },
      stream: downloadStream("vidking", {
        url: "https://example.com/master.m3u8",
        headers: {},
        timestamp: 0,
      }),
      providerId: "vidking",
      mode: "series",
    });
    const activeAt = new Date().toISOString();
    expect(markLegacyRunning(repo, db, job.id, activeAt)).toBeTruthy();
    writeFileSync(job.outputPath, "partially-published-by-owner");
    writeFileSync(job.tempPath, "active-temp-bytes");

    const observingService = buildService({
      repo,
      downloadsEnabled: false,
      ytDlpAvailable: false,
      downloadPath: tempDir,
    });
    await observingService.processQueue();

    expect(repo.get(job.id)?.status).toBe("running");
    expect(existsSync(job.outputPath)).toBe(true);
    expect(existsSync(job.tempPath)).toBe(true);
  });

  test("recovering a stale job does not delete a fresh owner's temp file in the same directory", async () => {
    const enqueueService = buildService({
      repo,
      downloadsEnabled: true,
      ytDlpAvailable: true,
      downloadPath: tempDir,
    });
    const stale = await enqueueService.enqueue({
      title: { id: "tmdb:4", type: "series", name: "Shared Directory" },
      episode: { season: 1, episode: 1, name: "Stale Owner" },
      stream: downloadStream("vidking", {
        url: "https://example.com/stale.m3u8",
        headers: {},
        timestamp: 0,
      }),
      providerId: "vidking",
      mode: "series",
      outputDirectory: tempDir,
    });
    const fresh = await enqueueService.enqueue({
      title: { id: "tmdb:4", type: "series", name: "Shared Directory" },
      episode: { season: 1, episode: 2, name: "Fresh Owner" },
      stream: downloadStream("vidking", {
        url: "https://example.com/fresh.m3u8",
        headers: {},
        timestamp: 0,
      }),
      providerId: "vidking",
      mode: "series",
      outputDirectory: tempDir,
    });
    expect(markLegacyRunning(repo, db, stale.id, "2026-04-29T00:01:00.000Z")).toBeTruthy();
    expect(markLegacyRunning(repo, db, fresh.id, new Date().toISOString())).toBeTruthy();
    writeFileSync(stale.tempPath, "valid-stale-output");
    nativeFs.linkSync(stale.tempPath, stale.outputPath);
    writeFileSync(fresh.tempPath, "fresh-temp");

    const recoveryService = buildService({
      repo,
      downloadsEnabled: false,
      ytDlpAvailable: false,
      downloadPath: tempDir,
    });
    await recoveryService.processQueue();

    expect(repo.get(stale.id)?.status).toBe("completed");
    expect(repo.get(fresh.id)?.status).toBe("running");
    // Expiry does not prove that a legacy worker stopped writing its shared staging name.
    expect(existsSync(stale.tempPath)).toBe(true);
    expect(existsSync(fresh.tempPath)).toBe(true);
  });

  test("beginShutdown closes work admission before any queue snapshot", async () => {
    const service = buildService({
      repo,
      downloadsEnabled: true,
      ytDlpAvailable: true,
      downloadPath: tempDir,
    });
    const job = await service.enqueue({
      title: { id: "tmdb:1", type: "series", name: "Example" },
      episode: { season: 1, episode: 1, name: "Episode 1" },
      stream: downloadStream("vidking", {
        url: "https://example.com/master.m3u8",
        headers: {},
        timestamp: 0,
      }),
      providerId: "vidking",
    });

    service.beginShutdown("download paused by shutdown");
    await service.processQueue();
    service.kickQueue("startup");
    await Promise.resolve();

    // The queued job must not be claimed after shutdown began.
    expect(spawnSpy).not.toHaveBeenCalled();
    expect(repo.get(job.id)?.status).toBe("queued");
  });

  test("pauseActiveJobsForShutdown honors explicit shutdown wait budgets", async () => {
    const processStarted = Promise.withResolvers<void>();
    const pause = spyOn(repo, "pause");
    const service = buildService({
      repo,
      downloadsEnabled: true,
      ytDlpAvailable: true,
      downloadPath: tempDir,
      abortGraceMs: 20,
    });
    let exitProcess!: (code: number) => void;
    const exited = new Promise<number>((resolve) => {
      exitProcess = resolve;
    });
    spawnSpy.mockImplementation(() => {
      processStarted.resolve();
      // SAFETY: test stub — supplies only the surface this test exercises.
      return {
        stdout: streamOf(""),
        stderr: streamOf(""),
        exited,
        kill: () => exitProcess(0),
      } as never;
    });

    const job = await service.enqueue({
      title: { id: "tmdb:1", type: "series", name: "Example" },
      episode: { season: 1, episode: 1, name: "Episode 1" },
      stream: downloadStream("vidking", {
        url: "https://example.com/master.m3u8",
        headers: {},
        timestamp: 0,
      }),
      providerId: "vidking",
    });
    const running = service.processQueue();
    await processStarted.promise;

    const startedAt = Date.now();
    await service.pauseActiveJobsForShutdown("download paused by shutdown", {
      gracefulWaitMs: 50,
      forceWaitMs: 50,
      inactiveWaitMs: 50,
    });
    await running;

    // Budgeted waits keep the whole pause far below the legacy multi-second path.
    expect(Date.now() - startedAt).toBeLessThan(2_000);
    const reloaded = repo.get(job.id);
    expect(reloaded?.status).toBe("queued");
    expect(reloaded?.nextRetryAt).toBeDefined();
    expect(pause).toHaveBeenCalled();
    for (const call of pause.mock.calls) expect(call[4]).toBeDefined();
  });
});

// Recovery fixtures below model records created by versions without attempt ownership.
function markLegacyRunning(
  repo: DownloadJobsRepository,
  db: ReturnType<typeof openKunaiDatabase>,
  id: string,
  at: string,
): boolean {
  const claim = repo.markRunning(id, at);
  if (claim)
    db.query(
      "UPDATE download_jobs SET owner_token = NULL, claim_generation = 0, staging_dir = NULL WHERE id = ?",
    ).run(id);
  return Boolean(claim);
}

function buildService({
  repo,
  downloadsEnabled,
  ytDlpAvailable,
  downloadPath,
  resolveDownloadStream,
  abortGraceMs,
  ffprobeAvailable = false,
  ffprobeDeadline,
  diagnostics,
  logger,
  configService,
  titleAliases = { upsertAliases() {} },
  onCompletedArtifact,
  statfs,
}: {
  repo: DownloadJobsRepository;
  downloadsEnabled: boolean;
  ytDlpAvailable: boolean;
  downloadPath: string;
  resolveDownloadStream?: ConstructorParameters<typeof DownloadService>[0]["resolveDownloadStream"];
  abortGraceMs?: number;
  ffprobeAvailable?: boolean;
  ffprobeDeadline?: ConstructorParameters<typeof DownloadService>[0]["ffprobeDeadline"];
  diagnostics?: ConstructorParameters<typeof DownloadService>[0]["diagnostics"];
  logger?: ConstructorParameters<typeof DownloadService>[0]["logger"];
  configService?: ConfigService;
  titleAliases?: ConstructorParameters<typeof DownloadService>[0]["titleAliases"];
  statfs?: ConstructorParameters<typeof DownloadService>[0]["statfs"];
  onCompletedArtifact?: ConstructorParameters<typeof DownloadService>[0]["onCompletedArtifact"];
}): DownloadService {
  // SAFETY: test stub — supplies only the surface this test exercises.
  const defaultConfig = {
    downloadsEnabled,
    downloadPath,
    offlineArtworkCacheEnabled: true,
    offlineFreeSpaceReserveBytes: 0,
    offlineUnknownEpisodeEstimateBytes: 1,
  } as ConfigService;
  return new DownloadService({
    repo,
    titleAliases,
    config: configService ?? defaultConfig,
    ytDlpAvailable,
    ffprobeAvailable,
    diagnostics,
    logger: logger ?? {
      debug() {},
      info() {},
      warn() {},
      error() {},
      fatal() {},
      child() {
        return this;
      },
    },
    resolveDownloadStream,
    onCompletedArtifact,
    abortGraceMs,
    ffprobeDeadline,
    // Default to a volume with 1 TiB free so admission checks are deterministic
    // regardless of the host's actual disk headroom. Tests that exercise the
    // reserve inject their own statfs or reserveBytes.
    statfs: statfs ?? (async () => ({ bavail: 2 ** 40 / 4096, bsize: 4096 })),
  });
}

function streamOf(text: string): ReadableStream<Uint8Array> {
  return new ReadableStream({
    start(controller) {
      controller.enqueue(encoder.encode(text));
      controller.close();
    },
  });
}

function createHangingProbe(
  exitOn: "SIGTERM" | "SIGKILL",
  options: { readonly stdoutCancel?: Promise<void> } = {},
) {
  let resolveExit!: (code: number) => void;
  let markStdoutCancelStarted!: () => void;
  let stdoutCancelled = false;
  const killSignals: Array<NodeJS.Signals | number | undefined> = [];
  const exited = new Promise<number>((resolve) => {
    resolveExit = resolve;
  });
  const stdoutCancelStarted = new Promise<void>((resolve) => {
    markStdoutCancelStarted = resolve;
  });
  // SAFETY: Bun.spawn is intercepted; this fixture implements stdout, stderr, exited, and kill used here.
  const process = {
    stdout: new ReadableStream<Uint8Array>({
      cancel() {
        stdoutCancelled = true;
        markStdoutCancelStarted();
        return options.stdoutCancel;
      },
    }),
    stderr: streamOf(""),
    exited,
    kill(signal?: NodeJS.Signals | number) {
      killSignals.push(signal);
      if (signal === exitOn) resolveExit(signal === "SIGTERM" ? 143 : 137);
    },
  } as never;
  return {
    process,
    killSignals,
    stdoutCancelStarted,
    get stdoutCancelled() {
      return stdoutCancelled;
    },
  };
}

/** Local signature kept so existing call sites read unchanged. */
async function waitUntil(predicate: () => boolean, timeoutMs = 5_000): Promise<void> {
  await sharedWaitUntil(predicate, { timeoutMs });
}

function nextTurn(): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, 0);
  });
}

describe("DownloadService stream provenance", () => {
  let tempDir: string;
  let db: ReturnType<typeof openKunaiDatabase>;
  let repo: DownloadJobsRepository;
  let spawnSpy: ReturnType<typeof spyOn>;

  beforeEach(() => {
    tempDir = mkdtempSync(join(tmpdir(), "kunai-download-provenance-"));
    db = openKunaiDatabase(join(tempDir, "data.sqlite"));
    runMigrations(db, "data");
    repo = new DownloadJobsRepository(db);
    spawnSpy = spyOn(Bun, "spawn");
    // Same refusal as the main harness: a missed stub would spawn host yt-dlp.
    spawnSpy.mockImplementation((command: string[]) => {
      throw new Error(
        `DownloadService unit tests must stub Bun.spawn; refusing ${String(command[0] ?? "unknown")}`,
      );
    });
  });

  afterEach(() => {
    spawnSpy.mockRestore();
    db.close();
    rmSync(tempDir, { recursive: true, force: true });
  });

  test("enqueue rejects a stream carrying addon provenance under a built-in provider", async () => {
    const service = buildService({
      repo,
      downloadsEnabled: true,
      ytDlpAvailable: true,
      downloadPath: tempDir,
    });
    await expect(
      service.enqueue({
        title: { id: "tmdb:prov-a", type: "movie", name: "Provenance refusal" },
        providerId: "vidlink",
        stream: downloadStream("stremio-fixture-12345678", {
          url: "https://addon.example/media.mp4",
          headers: {},
          timestamp: 0,
        }),
      }),
    ).rejects.toMatchObject({ code: "addon-source" });
    expect(repo.listActive()).toHaveLength(0);
  });

  test("a legacy row with a provenance-less cached URL fails resolve instead of spawning", async () => {
    const now = new Date().toISOString();
    repo.enqueue({
      id: "legacy-1",
      titleId: "tmdb:prov-b",
      titleName: "Legacy mislabel",
      mediaKind: "movie",
      providerId: "vidlink",
      streamUrl: "https://legacy.example/cached.mp4",
      headers: {},
      outputPath: join(tempDir, "legacy.mp4"),
      tempPath: join(tempDir, ".legacy.part"),
      createdAt: now,
      updatedAt: now,
    });
    // Rows written before stream_provider_id can be mislabeled under a
    // built-in id; the label alone must not vouch for the cached URL.
    db.query("UPDATE download_jobs SET last_resolved_provider_id = ? WHERE id = ?").run(
      "vidlink",
      "legacy-1",
    );
    const service = buildService({
      repo,
      downloadsEnabled: true,
      ytDlpAvailable: true,
      downloadPath: tempDir,
      resolveDownloadStream: async () => null,
    });
    await service.processQueue();
    expect(spawnSpy).not.toHaveBeenCalled();
    expect(repo.get("legacy-1")?.errorMessage).toContain("stream resolve failed");
  });

  test("retrying a stored addon job rejects addon-source and does not requeue", async () => {
    const now = new Date().toISOString();
    repo.enqueue({
      id: "addon-1",
      titleId: "tmdb:prov-c",
      titleName: "Stored addon",
      mediaKind: "movie",
      providerId: "stremio-fixture-12345678",
      streamUrl: "https://addon.example/cached.mp4",
      streamProviderId: "stremio-fixture-12345678",
      headers: {},
      outputPath: join(tempDir, "addon.mp4"),
      tempPath: join(tempDir, ".addon.part"),
      createdAt: now,
      updatedAt: now,
    });
    repo.fail("addon-1", "refused", false, now, "addon-source");
    const service = buildService({
      repo,
      downloadsEnabled: true,
      ytDlpAvailable: true,
      downloadPath: tempDir,
    });
    await expect(service.retry("addon-1")).rejects.toMatchObject({ code: "addon-source" });
    expect(repo.get("addon-1")?.status).toBe("failed");
  });

  test("a resolve that lands on an addon producer terminates the worker without a retry", async () => {
    const service = buildService({
      repo,
      downloadsEnabled: true,
      ytDlpAvailable: true,
      downloadPath: tempDir,
      resolveDownloadStream: async () => ({
        stream: downloadStream("stremio-fixture-12345678", {
          url: "https://addon.example/fallback.mp4",
          headers: {},
          timestamp: 0,
        }),
        providerId: "vidlink",
      }),
    });
    const job = await service.enqueue({
      title: { id: "tmdb:prov-d", type: "movie", name: "Addon fallback" },
      providerId: "vidlink",
    });
    await service.processQueue();
    const stored = repo.get(job.id);
    expect(stored?.status).toBe("failed");
    expect(stored?.failureKind).toBe("addon-source");
    expect(stored?.nextRetryAt).toBeUndefined();
    expect(stored?.retryCount).toBe(0);
    expect(spawnSpy).not.toHaveBeenCalled();
  });

  test("a provenance-carrying built-in URL stays a usable fallback when re-resolve returns null", async () => {
    const service = buildService({
      repo,
      downloadsEnabled: true,
      ytDlpAvailable: true,
      downloadPath: tempDir,
      resolveDownloadStream: async () => null,
    });
    spawnSpy.mockImplementation((command: string[]) => {
      writeFileSync(command[command.indexOf("-o") + 1]!, "verified bytes");
      // SAFETY: the spawn spy only supplies the subprocess fields this test exercises.
      return {
        stdout: streamOf(""),
        stderr: streamOf(""),
        exited: Promise.resolve(0),
        kill() {},
      } as never;
    });
    const job = await service.enqueue({
      title: { id: "tmdb:prov-e", type: "movie", name: "Verified fallback" },
      providerId: "vidlink",
      stream: downloadStream("vidlink", {
        url: "https://cdn.example/verified.mp4",
        headers: {},
        timestamp: 0,
      }),
    });
    expect(repo.get(job.id)?.streamProviderId).toBe("vidlink");
    await service.processQueue();
    expect(repo.get(job.id)?.status).toBe("completed");
    expect(spawnSpy).toHaveBeenCalledTimes(1);
  });
});
