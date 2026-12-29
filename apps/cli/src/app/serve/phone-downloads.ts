import { randomUUID } from "node:crypto";
import { existsSync, readFileSync, statSync } from "node:fs";
import { mkdir, open, rename, rm, statfs, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { seasonEpisodeCode } from "@/domain/media/spoken-episode";
import { didPlaybackReachCompletionThreshold } from "@/domain/playback/playback-policy";
import type { EpisodeInfo, StreamInfo, TitleInfo } from "@/domain/types";
import {
  DEFAULT_UNKNOWN_EPISODE_ESTIMATE_BYTES,
  evaluateStorageAdmission,
} from "@/services/download/StorageBudgetPolicy";
import { fetchGuardedStreamTarget, type StreamReachabilityFetch } from "@kunai/core";
import {
  getKunaiPaths,
  type DownloadJobRecord,
  type DownloadJobsRepository,
  type HistoryRepository,
} from "@kunai/storage";

import { historyLookup, type KnownTitle } from "./phone-cards";
import {
  directoryBytes as dirBytes,
  isLowSpaceError,
  sanitizeDownloadHeaders as sanitizeHeaders,
  serveDownloadedFile,
} from "./phone-download-files";
import {
  buildLocalHlsPlaylist,
  parseHlsPlaylist,
  parseQualityMaxHeight,
  selectHlsVariant,
} from "./phone-download-hls";
import { toWebVtt } from "./phone-subtitles";
import type {
  PhoneDownloadItem,
  PhoneDownloadState,
  PhoneDownloads,
  PhonePlay,
  PhoneSubtitle,
} from "./phone-types";

/** Leave at least 256 MB free on mobile storage so phones/emulators stay usable. */
export const MOBILE_FREE_SPACE_RESERVE_BYTES = 256 * 1024 * 1024;
const MAX_PLAYLIST_BYTES = 2 * 1024 * 1024;
const MAX_SUBTITLE_BYTES = 4 * 1024 * 1024;

type DownloadMeta = {
  readonly format: "mp4" | "hls";
  readonly subtitleUrl?: string;
  readonly subtitleFile?: string;
  readonly subtitleLabel?: string;
  readonly subtitleLanguage?: string;
  readonly hlsSegments?: readonly {
    readonly uri: string;
    readonly duration: number;
    readonly file: string;
  }[];
  readonly hlsInitUri?: string;
  readonly hlsTargetDuration?: number;
};

type DownloadPrefs = {
  readonly wifiOnly: boolean;
};

export type PhoneDownloadsDeps = {
  readonly supported: boolean;
  readonly downloadJobs: Pick<
    DownloadJobsRepository,
    | "enqueue"
    | "get"
    | "listQueued"
    | "listRunning"
    | "listPaused"
    | "listCompleted"
    | "listFailed"
    | "listActive"
    | "markRunning"
    | "updateProgress"
    | "updateFileSize"
    | "complete"
    | "fail"
    | "pause"
    | "abort"
    | "requeue"
    | "delete"
  >;
  readonly historyRepository: Pick<HistoryRepository, "getProgress" | "upsertProgress">;
  readonly resolveStream: (
    known: KnownTitle,
    title: TitleInfo,
    episode: EpisodeInfo,
    signal: AbortSignal,
  ) => Promise<{ readonly stream: StreamInfo; readonly providerId: string } | null>;
  readonly downloadsDir?: string;
  readonly prefsFile?: string;
  readonly reserveBytes?: number;
  readonly fetchImpl?: StreamReachabilityFetch;
  readonly resolvesLocally?: (url: string) => boolean;
  readonly now?: () => string;
  readonly qualityPreference?: () => string | undefined;
};

function mapState(job: DownloadJobRecord): PhoneDownloadState {
  if (job.status === "completed" || job.status === "completed-with-notes") return "completed";
  if (job.status === "running") return "running";
  if (job.status === "aborted") return "paused";
  if (job.status === "queued") return job.failureKind === "interrupted" ? "paused" : "queued";
  if (job.status === "failed" || job.status === "repairable") return "failed";
  return "paused";
}

export class PhoneDownloadManager {
  private readonly dir: string;
  private readonly prefsPath: string;
  private readonly reserveBytes: number;
  private readonly fetchImpl: StreamReachabilityFetch;
  private readonly now: () => string;
  private readonly controllers = new Map<string, AbortController>();
  private readonly pausedIds = new Set<string>();
  private readonly resumeAgain = new Set<string>();
  private readonly working = new Set<string>();
  private readonly tasks = new Set<Promise<void>>();
  private wifiOnly = true;

  constructor(private readonly deps: PhoneDownloadsDeps) {
    const paths = getKunaiPaths();
    this.dir = deps.downloadsDir ?? join(paths.dataDir, "downloads");
    this.prefsPath = deps.prefsFile ?? join(paths.configDir, "downloads-prefs.json");
    this.reserveBytes = deps.reserveBytes ?? MOBILE_FREE_SPACE_RESERVE_BYTES;
    this.fetchImpl = deps.fetchImpl ?? fetch;
    this.now = deps.now ?? (() => new Date().toISOString());
    this.loadPrefs();
    // Re-hydrate any job left mid-flight when the app closed so it resumes cleanly.
    if (deps.supported) {
      const ts = this.now();
      for (const job of deps.downloadJobs.listRunning()) {
        this.deps.downloadJobs.pause(job.id, "Paused when Kunai closed.", ts, ts);
      }
    }
  }

  private loadPrefs(): void {
    try {
      const parsed = JSON.parse(readFileSync(this.prefsPath, "utf8")) as Partial<DownloadPrefs>;
      if (typeof parsed.wifiOnly === "boolean") this.wifiOnly = parsed.wifiOnly;
    } catch {
      this.wifiOnly = true;
    }
  }

  private async savePrefs(): Promise<void> {
    await mkdir(join(this.prefsPath, ".."), { recursive: true });
    await writeFile(this.prefsPath, JSON.stringify({ wifiOnly: this.wifiOnly }, null, 2));
  }

  private jobDir(id: string): string {
    return join(this.dir, id);
  }

  private metaPath(id: string): string {
    return join(this.jobDir(id), "meta.json");
  }

  private readMeta(id: string): DownloadMeta | null {
    try {
      return JSON.parse(readFileSync(this.metaPath(id), "utf8")) as DownloadMeta;
    } catch {
      return null;
    }
  }
  private async writeMeta(id: string, meta: DownloadMeta): Promise<void> {
    await mkdir(this.jobDir(id), { recursive: true });
    await writeFile(this.metaPath(id), JSON.stringify(meta));
  }
  private async freeBytes(): Promise<number> {
    try {
      await mkdir(this.dir, { recursive: true });
      const stats = await statfs(this.dir);
      return Number(stats.bavail) * Number(stats.bsize);
    } catch {
      return 0;
    }
  }
  private hasEnoughSpace(availableBytes: number, estimateBytes = 0): boolean {
    return evaluateStorageAdmission({
      availableBytes,
      estimatedBytes: estimateBytes,
      reserveBytes: this.reserveBytes,
      unknownEpisodeEstimateBytes: DEFAULT_UNKNOWN_EPISODE_ESTIMATE_BYTES,
    }).allowed;
  }

  async list(): Promise<PhoneDownloads> {
    const jobs = this.deps.supported
      ? [
          ...this.deps.downloadJobs.listRunning(),
          ...this.deps.downloadJobs.listQueued(),
          ...this.deps.downloadJobs.listPaused(),
          ...this.deps.downloadJobs.listFailed(),
          ...this.deps.downloadJobs.listCompleted(200),
        ]
      : [];
    const seen = new Set<string>();
    const items: PhoneDownloadItem[] = [];
    for (const job of jobs) {
      if (seen.has(job.id)) continue;
      seen.add(job.id);
      const meta = this.readMeta(job.id);
      const bytes = job.fileSize ?? dirBytes(this.jobDir(job.id));
      const detail =
        job.contentType === "series" && typeof job.episode === "number"
          ? seasonEpisodeCode(job.season ?? 1, job.episode)
          : undefined;
      items.push({
        id: job.id,
        titleId: job.titleId,
        title: job.titleName,
        kind: job.mediaKind === "anime" ? "anime" : job.contentType === "movie" ? "film" : "series",
        ...(detail ? { detail } : {}),
        state: mapState(job),
        progress: Math.max(0, Math.min(100, Math.round(job.progressPercent))),
        bytes,
        ...(job.errorMessage ? { error: job.errorMessage } : {}),
        ...(meta?.subtitleFile ? { hasSubtitles: true } : {}),
      });
    }
    const usedBytes = this.deps.supported ? dirBytes(this.dir) : 0;
    const freeBytes = this.deps.supported ? await this.freeBytes() : 0;
    return {
      supported: this.deps.supported,
      wifiOnly: this.wifiOnly,
      usedBytes,
      freeBytes,
      items,
    };
  }

  async setWifiOnly(on: boolean): Promise<PhoneDownloads> {
    this.wifiOnly = on;
    await this.savePrefs();
    return this.list();
  }

  async enqueue(input: {
    readonly known: KnownTitle;
    readonly title: TitleInfo;
    readonly episode: EpisodeInfo;
    readonly metered: boolean;
    readonly signal: AbortSignal;
  }): Promise<
    { readonly ok: true; readonly id: string } | { readonly ok: false; readonly error: string }
  > {
    if (!this.deps.supported) {
      return { ok: false, error: "Downloads are available in the Android app only." };
    }
    if (this.wifiOnly && input.metered) {
      return {
        ok: false,
        error: "Waiting for Wi-Fi. Turn off Wi-Fi only in Downloads to use mobile data.",
      };
    }
    const available = await this.freeBytes();
    if (!this.hasEnoughSpace(available, 0)) {
      return { ok: false, error: "Not enough free storage space to save this title." };
    }

    const found = await this.deps.resolveStream(
      input.known,
      input.title,
      input.episode,
      input.signal,
    );
    if (!found) {
      return { ok: false, error: "No downloadable stream was found for this title." };
    }

    const id = randomUUID();
    const lookup = historyLookup({ ...input.known, title: input.title });
    const nowIso = this.now();
    const folder = this.jobDir(id);
    const isHls = /\.m3u8(?:$|\?)/i.test(found.stream.url);
    const outputPath = join(folder, isHls ? "index.m3u8" : "video.mp4");
    const tempPath = join(folder, isHls ? "index.m3u8.part" : "video.part");

    // Pre-check encrypted HLS honestly before enqueueing.
    if (isHls) {
      const playlistText = await this.fetchText(
        found.stream.url,
        sanitizeHeaders(found.stream.headers),
        MAX_PLAYLIST_BYTES,
        input.signal,
      );
      if (!playlistText) {
        return { ok: false, error: "Could not read this stream playlist." };
      }
      const parsed = parseHlsPlaylist(playlistText.text, playlistText.url);
      if (parsed.kind === "encrypted") {
        return {
          ok: false,
          error: "This stream is encrypted and cannot be saved offline without DRM support.",
        };
      }
      await this.writeMeta(id, {
        format: "hls",
        ...(found.stream.subtitle ? { subtitleUrl: found.stream.subtitle } : {}),
      });
    } else {
      await this.writeMeta(id, {
        format: "mp4",
        ...(found.stream.subtitle ? { subtitleUrl: found.stream.subtitle } : {}),
      });
    }

    this.deps.downloadJobs.enqueue({
      id,
      titleId: input.title.id,
      externalIds: input.title.externalIds,
      titleName: input.title.name,
      mediaKind: lookup.kind === "movie" ? "movie" : lookup.kind === "anime" ? "anime" : "series",
      contentType: input.title.type,
      season: input.title.type === "series" ? input.episode.season : undefined,
      episode: input.title.type === "series" ? input.episode.episode : undefined,
      providerId: found.providerId,
      mode: input.known.lane === "anime" ? "anime" : "series",
      streamUrl: found.stream.url,
      streamProviderId: found.providerId,
      headers: sanitizeHeaders(found.stream.headers),
      outputPath,
      tempPath,
      posterUrl: input.title.posterUrl,
      createdAt: nowIso,
      updatedAt: nowIso,
    });

    void this.startJob(id, false);
    return { ok: true, id };
  }

  private async saveSubtitle(
    id: string,
    subUrl: string,
    headers: Record<string, string>,
    signal: AbortSignal,
  ): Promise<void> {
    const fetched = await this.fetchText(subUrl, headers, MAX_SUBTITLE_BYTES, signal);
    if (!fetched) return;
    const converted = fetched.text.trimStart().startsWith("WEBVTT")
      ? fetched.text
      : toWebVtt(fetched.text);
    if (!converted) return;
    const subtitleFile = "sub-0.vtt";
    await mkdir(this.jobDir(id), { recursive: true });
    await writeFile(join(this.jobDir(id), subtitleFile), converted, "utf8");
    const existing = this.readMeta(id) ?? { format: "mp4" as const };
    await this.writeMeta(id, {
      ...existing,
      subtitleFile,
      subtitleLabel: "Subtitles",
      subtitleLanguage: "en",
    });
  }

  pause(id: string): boolean {
    const job = this.deps.downloadJobs.get(id);
    if (!job) return false;
    this.resumeAgain.delete(id);
    this.pausedIds.add(id);
    this.controllers.get(id)?.abort();
    this.deps.downloadJobs.abort(id, this.now());
    return true;
  }

  resume(id: string, metered: boolean): { readonly ok: boolean; readonly error?: string } {
    const job = this.deps.downloadJobs.get(id);
    if (!job) return { ok: false, error: "Download not found." };
    if (this.wifiOnly && metered) {
      return {
        ok: false,
        error: "Waiting for Wi-Fi. Turn off Wi-Fi only in Downloads to use mobile data.",
      };
    }
    this.pausedIds.delete(id);
    if (this.working.has(id)) {
      this.resumeAgain.add(id);
      return { ok: true };
    }
    this.deps.downloadJobs.requeue(id, this.now());
    void this.startJob(id, true);
    return { ok: true };
  }

  async remove(id: string): Promise<boolean> {
    const job = this.deps.downloadJobs.get(id);
    if (!job) return false;
    this.resumeAgain.delete(id);
    this.pausedIds.add(id);
    this.controllers.get(id)?.abort();
    this.controllers.delete(id);
    await rm(this.jobDir(id), { recursive: true, force: true });
    this.deps.downloadJobs.delete(id);
    return true;
  }

  private async fetchText(
    url: string,
    headers: Record<string, string>,
    maxBytes: number,
    signal: AbortSignal,
  ): Promise<{ readonly text: string; readonly url: string } | null> {
    const outcome = await fetchGuardedStreamTarget({
      fetchImpl: this.fetchImpl,
      url,
      init: { method: "GET", headers },
      signal,
      ...(this.deps.resolvesLocally ? { resolvesLocally: this.deps.resolvesLocally } : {}),
    });
    if (outcome.kind !== "response") return null;
    const response = outcome.response;
    if (!response.ok) return null;
    const text = await response.text();
    if (text.length > maxBytes) return null;
    return { text, url: outcome.finalUrl };
  }

  async waitForIdle(): Promise<void> {
    await Promise.allSettled(this.tasks);
  }

  private async startJob(id: string, _isResume: boolean): Promise<void> {
    if (this.working.has(id)) return;
    const task = this.runJob(id, _isResume);
    this.tasks.add(task);
    try {
      await task;
    } finally {
      this.tasks.delete(task);
    }
  }

  private async runJob(id: string, _isResume: boolean): Promise<void> {
    if (this.working.has(id)) return;
    const job = this.deps.downloadJobs.get(id);
    if (!job) return;
    this.working.add(id);
    this.pausedIds.delete(id);
    const controller = new AbortController();
    this.controllers.set(id, controller);
    const claim = this.deps.downloadJobs.markRunning(id, this.now());

    try {
      const meta = this.readMeta(id);
      if (meta?.format === "hls" || /\.m3u8(?:$|\?)/i.test(job.streamUrl)) {
        await this.downloadHls(job, controller.signal, claim);
      } else {
        await this.downloadProgressive(job, controller.signal, claim);
      }
      const latestMeta = this.readMeta(id);
      if (
        latestMeta?.subtitleUrl &&
        !latestMeta.subtitleFile &&
        !controller.signal.aborted &&
        !this.pausedIds.has(id)
      ) {
        await this.saveSubtitle(id, latestMeta.subtitleUrl, job.headers, controller.signal).catch(
          () => {},
        );
      }
      if (!controller.signal.aborted && !this.pausedIds.has(id)) {
        const size = dirBytes(this.jobDir(id));
        this.deps.downloadJobs.updateFileSize(id, size, this.now(), claim);
        this.deps.downloadJobs.updateProgress(id, 100, this.now(), claim);
        this.deps.downloadJobs.complete(id, this.now(), claim);
      }
    } catch (error) {
      const ts = this.now();
      if (this.pausedIds.has(id)) {
        this.deps.downloadJobs.abort(id, ts, claim);
      } else if (controller.signal.aborted) {
        this.deps.downloadJobs.pause(id, "Paused when Kunai closed.", ts, ts, claim);
      } else if (isLowSpaceError(error)) {
        this.deps.downloadJobs.pause(id, "Stopped: low storage space.", ts, ts, claim);
      } else {
        const msg = error instanceof Error ? error.message : "Download failed.";
        this.deps.downloadJobs.fail(id, msg, false, ts, "unknown", claim);
      }
    } finally {
      this.controllers.delete(id);
      this.working.delete(id);
      if (this.resumeAgain.delete(id) && !this.pausedIds.has(id)) {
        this.deps.downloadJobs.requeue(id, this.now());
        void this.startJob(id, true);
      }
    }
  }

  private async downloadProgressive(
    job: DownloadJobRecord,
    signal: AbortSignal,
    claim: ReturnType<DownloadJobsRepository["markRunning"]>,
  ): Promise<void> {
    const folder = this.jobDir(job.id);
    await mkdir(folder, { recursive: true });
    const partPath = join(folder, "video.part");
    const finalPath = join(folder, "video.mp4");
    const existingBytes = existsSync(partPath) ? statSync(partPath).size : 0;

    const headers: Record<string, string> = { ...job.headers };
    if (existingBytes > 0) headers.Range = `bytes=${existingBytes}-`;

    const outcome = await fetchGuardedStreamTarget({
      fetchImpl: this.fetchImpl,
      url: job.streamUrl,
      init: { method: "GET", headers },
      signal,
      ...(this.deps.resolvesLocally ? { resolvesLocally: this.deps.resolvesLocally } : {}),
    });
    if (outcome.kind !== "response") throw new Error("Could not reach the stream host.");
    const response = outcome.response;
    if (!response.ok || !response.body) throw new Error(`Stream returned HTTP ${response.status}.`);
    const contentType = (response.headers.get("content-type") ?? "").toLowerCase();
    if (/^(text\/html|application\/json|text\/plain)\b/.test(contentType)) {
      throw new Error("Stream host returned a page instead of video.");
    }

    const resumed = response.status === 206 && existingBytes > 0;
    const startOffset = resumed ? existingBytes : 0;
    const contentLength = Number(response.headers.get("content-length") ?? "0") || 0;
    const totalBytes = contentLength > 0 ? startOffset + contentLength : 0;
    let written = startOffset;

    const handle = await open(partPath, resumed ? "r+" : "w");
    try {
      const reader = response.body.getReader();
      let lastReport = startOffset;
      let lastSpaceCheck = startOffset;
      while (true) {
        signal.throwIfAborted();
        const { done, value } = await reader.read();
        if (done) break;
        if (value && value.byteLength > 0) {
          if (written - lastSpaceCheck >= 256 * 1024 || written === startOffset) {
            const free = await this.freeBytes();
            if (free > 0 && free - value.byteLength < this.reserveBytes) {
              throw Object.assign(new Error("ENOSPC"), { code: "ENOSPC" });
            }
            lastSpaceCheck = written;
          }
          await handle.write(value, 0, value.byteLength, written);
          written += value.byteLength;
          if (totalBytes > 0 && (written - lastReport >= 256 * 1024 || written === totalBytes)) {
            lastReport = written;
            const pct = Math.min(99, Math.round((written / totalBytes) * 100));
            this.deps.downloadJobs.updateProgress(job.id, pct, this.now(), claim);
          }
        }
      }
    } finally {
      await handle.close();
    }
    await rename(partPath, finalPath);
  }

  private async downloadHls(
    job: DownloadJobRecord,
    signal: AbortSignal,
    claim: ReturnType<DownloadJobsRepository["markRunning"]>,
  ): Promise<void> {
    const folder = this.jobDir(job.id);
    await mkdir(folder, { recursive: true });
    let meta = this.readMeta(job.id) ?? { format: "hls" as const };
    let segments = meta.hlsSegments;
    let initUri = meta.hlsInitUri;
    let targetDuration = meta.hlsTargetDuration ?? 10;

    if (!segments) {
      const first = await this.fetchText(job.streamUrl, job.headers, MAX_PLAYLIST_BYTES, signal);
      if (!first) throw new Error("Could not read HLS playlist.");
      let parsed = parseHlsPlaylist(first.text, first.url);
      if (parsed.kind === "encrypted") {
        throw new Error("This stream is encrypted and cannot be saved offline.");
      }
      if (parsed.kind === "master") {
        const chosen = selectHlsVariant(
          parsed.variants,
          parseQualityMaxHeight(this.deps.qualityPreference?.()),
        );
        if (!chosen) throw new Error("Playlist had no usable video stream.");
        const media = await this.fetchText(chosen.uri, job.headers, MAX_PLAYLIST_BYTES, signal);
        if (!media) throw new Error("Could not read HLS media playlist.");
        parsed = parseHlsPlaylist(media.text, media.url);
        if (parsed.kind === "encrypted") {
          throw new Error("This stream is encrypted and cannot be saved offline.");
        }
      }
      if (parsed.kind !== "media" || parsed.segments.length === 0) {
        throw new Error("Playlist had no downloadable segments.");
      }
      initUri = parsed.initUri;
      targetDuration = parsed.targetDuration;
      segments = parsed.segments.map((seg, i) => ({
        uri: seg.uri,
        duration: seg.duration,
        file: `seg-${String(i + 1).padStart(5, "0")}.${initUri ? "m4s" : "ts"}`,
      }));
      meta = {
        ...meta,
        format: "hls",
        hlsSegments: segments,
        hlsInitUri: initUri,
        hlsTargetDuration: targetDuration,
      };
      await this.writeMeta(job.id, meta);
    }

    if (initUri && !existsSync(join(folder, "init.mp4"))) {
      await this.fetchToFile(initUri, job.headers, join(folder, "init.mp4"), signal);
    }

    for (let i = 0; i < segments.length; i += 1) {
      signal.throwIfAborted();
      const seg = segments[i];
      if (!seg) continue;
      const target = join(folder, seg.file);
      if (!existsSync(target)) {
        const free = await this.freeBytes();
        if (free > 0 && free < this.reserveBytes) {
          throw Object.assign(new Error("ENOSPC"), { code: "ENOSPC" });
        }
        await this.fetchToFile(seg.uri, job.headers, target, signal);
      }
      const pct = Math.min(99, Math.round(((i + 1) / segments.length) * 100));
      this.deps.downloadJobs.updateProgress(job.id, pct, this.now(), claim);
    }

    const playlist = buildLocalHlsPlaylist({
      targetDuration,
      ...(initUri ? { initFile: "init.mp4" } : {}),
      segments: segments.map(({ file, duration }) => ({ file, duration })),
    });
    await writeFile(join(folder, "index.m3u8"), playlist, "utf8");
  }

  private async fetchToFile(
    url: string,
    headers: Record<string, string>,
    path: string,
    signal: AbortSignal,
  ): Promise<void> {
    const backoffs = [0, 400, 1000];
    let lastError: unknown;
    for (let attempt = 0; attempt < backoffs.length; attempt += 1) {
      signal.throwIfAborted();
      const waitMs = backoffs[attempt] ?? 0;
      if (waitMs > 0) await Bun.sleep(waitMs);
      signal.throwIfAborted();
      try {
        const outcome = await fetchGuardedStreamTarget({
          fetchImpl: this.fetchImpl,
          url,
          init: { method: "GET", headers },
          signal,
          ...(this.deps.resolvesLocally ? { resolvesLocally: this.deps.resolvesLocally } : {}),
        });
        if (outcome.kind !== "response" || !outcome.response.ok) {
          throw new Error("Could not download a stream segment.");
        }
        const bytes = new Uint8Array(await outcome.response.arrayBuffer());
        const free = await this.freeBytes();
        if (free > 0 && free - bytes.byteLength < this.reserveBytes) {
          throw Object.assign(new Error("ENOSPC"), { code: "ENOSPC" });
        }
        const temp = `${path}.part`;
        await writeFile(temp, bytes);
        await rename(temp, path);
        return;
      } catch (error) {
        if (signal.aborted || isLowSpaceError(error)) throw error;
        lastError = error;
      }
    }
    throw lastError instanceof Error
      ? lastError
      : new Error("Could not download a stream segment.");
  }

  /** Serves a downloaded local file with Range support for offline playback. */
  serveMedia(jobId: string, fileName: string, request: Request): Response {
    return serveDownloadedFile(this.dir, jobId, fileName, request);
  }

  /** Returns a PhonePlay pointing at local offline files so the shared player handles playback. */
  play(jobId: string): PhonePlay | null {
    const job = this.deps.downloadJobs.get(jobId);
    if (!job || (job.status !== "completed" && job.status !== "completed-with-notes")) return null;
    const meta = this.readMeta(jobId);
    const isHls = meta?.format === "hls" && existsSync(join(this.jobDir(jobId), "index.m3u8"));
    const media = isHls ? `/d/${jobId}/index.m3u8` : `/d/${jobId}/video.mp4`;
    const localFile = isHls
      ? join(this.jobDir(jobId), "index.m3u8")
      : join(this.jobDir(jobId), "video.mp4");
    if (!existsSync(localFile)) return null;
    const detail =
      job.contentType === "series" && typeof job.episode === "number"
        ? seasonEpisodeCode(job.season ?? 1, job.episode)
        : undefined;
    const savedProgress = this.deps.historyRepository.getProgress(
      {
        id: job.titleId,
        kind: job.mediaKind,
        title: job.titleName,
        externalIds: job.externalIds,
      },
      job.contentType === "movie"
        ? undefined
        : { season: job.season ?? 1, episode: job.episode ?? 1 },
    );
    const subtitles: PhoneSubtitle[] =
      meta?.subtitleFile && existsSync(join(this.jobDir(jobId), meta.subtitleFile))
        ? [
            {
              src: `/d/${jobId}/${meta.subtitleFile}`,
              label: meta.subtitleLabel ?? "Subtitles",
              language: meta.subtitleLanguage ?? "en",
            },
          ]
        : [];
    return {
      session: `offline:${jobId}`,
      media,
      kind: isHls ? "hls" : "file",
      title: job.titleName,
      ...(detail ? { detail } : {}),
      ...(job.posterUrl ? { poster: job.posterUrl } : {}),
      start: savedProgress && !savedProgress.completed ? savedProgress.positionSeconds : 0,
      source: "Saved on phone",
      sourceId: "offline",
      sources: [],
      showSubtitles: subtitles.length > 0,
      autoNext: false,
      subtitles,
    };
  }

  recordProgress(
    jobId: string,
    report: { readonly position: number; readonly duration: number; readonly state: string },
  ): boolean {
    const job = this.deps.downloadJobs.get(jobId);
    if (!job) return false;
    const completed =
      report.state === "ended" ||
      (report.duration > 0 &&
        didPlaybackReachCompletionThreshold({
          endReason: report.state === "ended" ? "eof" : "quit",
          watchedSeconds: report.position,
          duration: report.duration,
          lastTrustedProgressSeconds: report.position,
        }));
    const title = {
      id: job.titleId,
      kind: job.mediaKind,
      title: job.titleName,
      externalIds: job.externalIds,
    };
    const episode =
      job.contentType === "movie"
        ? undefined
        : { season: job.season ?? 1, episode: job.episode ?? 1 };
    const existing = this.deps.historyRepository.getProgress(title, episode);
    const keepCompleted = completed || existing?.completed === true;
    const nowIso = this.now();
    this.deps.historyRepository.upsertProgress({
      title,
      episode,
      positionSeconds: keepCompleted ? 0 : Math.max(0, report.position),
      durationSeconds: report.duration > 0 ? report.duration : existing?.durationSeconds,
      completed: keepCompleted,
      ...(keepCompleted ? { completedAt: existing?.completedAt ?? nowIso } : {}),
      lastWatchedAt: nowIso,
      updatedAt: nowIso,
      posterUrl: job.posterUrl,
    });
    return keepCompleted;
  }

  close(): void {
    const ts = this.now();
    for (const [id, controller] of this.controllers) {
      this.pausedIds.add(id);
      controller.abort();
      this.deps.downloadJobs.pause(id, "Paused when Kunai closed.", ts, ts);
    }
    this.controllers.clear();
  }
}
