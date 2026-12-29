import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { rm } from "node:fs/promises";
import { join } from "node:path";

import { seasonEpisodeCode } from "@/domain/media/spoken-episode";
import { didPlaybackReachCompletionThreshold } from "@/domain/playback/playback-policy";
import type { EpisodeInfo, StreamInfo, TitleInfo } from "@/domain/types";
import {
  DEFAULT_UNKNOWN_EPISODE_ESTIMATE_BYTES,
  evaluateStorageAdmission,
} from "@/services/download/StorageBudgetPolicy";
import type { StreamReachabilityFetch } from "@kunai/core";
import {
  DownloadJobAdmissionConflictError,
  getKunaiPaths,
  type DownloadJobRecord,
  type DownloadJobsRepository,
  type HistoryProgress,
  type HistoryRepository,
} from "@kunai/storage";

import { historyLookup, type KnownTitle } from "./phone-cards";
import {
  availableDiskBytes,
  buildDownloadItem,
  detectStreamFormat,
  directoryBytes as dirBytes,
  isLowSpaceError,
  loadDownloadPrefs,
  readDownloadMeta,
  readNetworkMeteredFile,
  reconstructResolveTarget,
  sanitizeDownloadHeaders,
  saveDownloadPrefs,
  serveDownloadedFile,
  sortDownloadJobsFifo as sortFifo,
  writeDownloadMeta,
  type DownloadMeta,
} from "./phone-download-files";
import { UNSAVABLE_STREAM_ERROR } from "./phone-download-hls";
import {
  canKeepFinishedHlsPieces,
  clearOldDownloadMedia,
  downloadHlsStream,
  downloadProgressiveStream,
  isExpiredLinkError,
  MeteredPauseError,
  planToMetaFields,
  resolveHlsPlan,
  saveDownloadSubtitle,
  type TransferContext,
} from "./phone-download-transfer";
import { phoneSubtitles } from "./phone-subtitles";
import type { PhoneDownloads, PhonePlay, PhoneSubtitle } from "./phone-types";

/** Leave at least 256 MB free on mobile storage so phones/emulators stay usable. */
export const MOBILE_FREE_SPACE_RESERVE_BYTES = 256 * 1024 * 1024;
export const WAITING_FOR_WIFI_MESSAGE = "Waiting for Wi-Fi.";
export const PAUSED_ON_CLOSE_MESSAGE = "Paused when Kunai closed.";
const LIST_QUEUED_LIMIT = 500;
const NETWORK_POLL_MS = 1000;

export type DownloadNoticeState = {
  readonly active: number;
  readonly title: string;
  readonly progress: number;
};

export type PhoneDownloadsDeps = {
  readonly supported: boolean;
  readonly downloadJobs: Pick<
    DownloadJobsRepository,
    | "enqueue"
    | "get"
    | "findBlockingEpisodeIntent"
    | "listQueued"
    | "listRunning"
    | "listPaused"
    | "listCompleted"
    | "listFailed"
    | "listActive"
    | "markRunning"
    | "updateProgress"
    | "updateFileSize"
    | "updateResolvedStream"
    | "complete"
    | "fail"
    | "pause"
    | "abort"
    | "requeue"
    | "delete"
  >;
  readonly historyRepository: Pick<
    HistoryRepository,
    "getProgressForTitleIdentity" | "upsertProgress"
  >;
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
  readonly audioPreference?: () => string | undefined;
  /** Reads authoritative metered state (Android writes KUNAI_NETWORK_STATE_FILE). */
  readonly isMetered?: () => boolean;
  /** Told after offline progress is saved, so tracker sync mirrors offline watches too. */
  readonly onSaved?: (titleId: string, saved: HistoryProgress) => void;
  /** Told when the active queue/progress changes so Android updates its notice directly. */
  readonly onNotice?: (state: DownloadNoticeState) => void;
};

type ResumeDownloadResult = { readonly ok: true } | { readonly ok: false; readonly error: string };

export class PhoneDownloadManager {
  private readonly dir: string;
  private readonly prefsPath: string;
  private readonly reserveBytes: number;
  private readonly fetchImpl: StreamReachabilityFetch;
  private readonly now: () => string;
  private readonly checkMetered: () => boolean;
  private readonly pausedIds = new Set<string>();
  private readonly deletingIds = new Set<string>();
  private readonly lastOrderByJob = new Map<string, number>();
  private activeId: string | null = null;
  private activeController: AbortController | null = null;
  private activeTask: Promise<void> | null = null;
  private meteredPaused = false;
  private noticeIdle = false;
  private closing = false;
  private wifiOnly = true;
  private networkTimer: ReturnType<typeof setInterval> | undefined;

  constructor(private readonly deps: PhoneDownloadsDeps) {
    const paths = getKunaiPaths();
    this.dir = deps.downloadsDir ?? join(paths.dataDir, "downloads");
    this.prefsPath = deps.prefsFile ?? join(paths.configDir, "downloads-prefs.json");
    this.reserveBytes = deps.reserveBytes ?? MOBILE_FREE_SPACE_RESERVE_BYTES;
    this.fetchImpl = deps.fetchImpl ?? fetch;
    this.now = deps.now ?? (() => new Date().toISOString());
    this.checkMetered =
      deps.isMetered ?? (() => readNetworkMeteredFile(process.env.KUNAI_NETWORK_STATE_FILE));
    this.wifiOnly = loadDownloadPrefs(this.prefsPath);
    if (deps.supported) {
      const ts = this.now();
      for (const job of sortFifo(deps.downloadJobs.listRunning())) {
        this.deps.downloadJobs.pause(job.id, PAUSED_ON_CLOSE_MESSAGE, ts, ts);
        this.deps.downloadJobs.requeue(job.id, ts);
      }
      for (const job of sortFifo(deps.downloadJobs.listQueued(LIST_QUEUED_LIMIT))) {
        if (job.failureKind === "interrupted" && job.errorMessage === PAUSED_ON_CLOSE_MESSAGE) {
          this.deps.downloadJobs.requeue(job.id, ts);
        }
      }
      this.startNetworkMonitor();
      this.checkNetworkPolicy();
    }
  }

  private emitNotice(): void {
    if (!this.deps.supported || !this.deps.onNotice) return;
    const running = this.deps.downloadJobs.listRunning();
    const queued = sortFifo(this.deps.downloadJobs.listQueued(LIST_QUEUED_LIMIT)).filter(
      (job) => job.failureKind !== "interrupted",
    );
    const active = [...running, ...queued];
    const first = active[0];
    if (!first) {
      // The network check asks every second; say "nothing to show" once.
      if (this.noticeIdle) return;
      this.noticeIdle = true;
      this.deps.onNotice({ active: 0, title: "", progress: 0 });
      return;
    }
    this.noticeIdle = false;
    const detail =
      first.contentType === "series" && first.episode !== undefined
        ? ` ${seasonEpisodeCode(first.season ?? 1, first.episode)}`
        : "";
    this.deps.onNotice({
      active: active.length,
      title: `${first.titleName}${detail}`,
      progress: Math.max(0, Math.min(100, Math.round(first.progressPercent))),
    });
  }

  private startNetworkMonitor(): void {
    if (this.networkTimer) return;
    this.networkTimer = setInterval(() => this.checkNetworkPolicy(), NETWORK_POLL_MS);
    this.networkTimer.unref?.();
  }

  private isBlockedByWifi(): boolean {
    return this.wifiOnly && this.checkMetered();
  }

  /** Enforces Wi-Fi only on active and queued downloads, resuming automatically when Wi-Fi returns. */
  checkNetworkPolicy(): void {
    if (!this.deps.supported || this.closing) return;
    const blocked = this.isBlockedByWifi();
    const ts = this.now();
    if (blocked) {
      this.meteredPaused = true;
      if (this.activeId && this.activeController) {
        this.activeController.abort();
      }
      for (const job of this.deps.downloadJobs.listQueued(LIST_QUEUED_LIMIT)) {
        if (job.failureKind !== "interrupted" || job.errorMessage !== WAITING_FOR_WIFI_MESSAGE) {
          this.deps.downloadJobs.pause(job.id, WAITING_FOR_WIFI_MESSAGE, ts, ts);
        }
      }
      this.emitNotice();
      return;
    }
    this.meteredPaused = false;
    for (const job of this.deps.downloadJobs.listQueued(LIST_QUEUED_LIMIT)) {
      if (job.failureKind === "interrupted" && job.errorMessage === WAITING_FOR_WIFI_MESSAGE) {
        this.deps.downloadJobs.requeue(job.id, ts);
      }
    }
    this.pumpQueue();
  }

  private jobDir(id: string): string {
    return join(this.dir, id);
  }

  private metaPath(id: string): string {
    return join(this.jobDir(id), "meta.json");
  }

  private hasEnoughSpace(availableBytes: number): boolean {
    return evaluateStorageAdmission({
      availableBytes,
      estimatedBytes: 0,
      reserveBytes: this.reserveBytes,
      unknownEpisodeEstimateBytes: DEFAULT_UNKNOWN_EPISODE_ESTIMATE_BYTES,
    }).allowed;
  }

  async list(): Promise<PhoneDownloads> {
    this.checkNetworkPolicy();
    const jobs = this.deps.supported
      ? [
          ...this.deps.downloadJobs.listRunning(),
          ...sortFifo(this.deps.downloadJobs.listQueued(LIST_QUEUED_LIMIT)),
          ...this.deps.downloadJobs.listPaused(),
          ...this.deps.downloadJobs.listFailed(),
          ...this.deps.downloadJobs.listCompleted(200),
        ]
      : [];
    const seen = new Set<string>();
    const items = jobs
      .filter((job) => {
        if (seen.has(job.id)) return false;
        seen.add(job.id);
        return true;
      })
      .map((job) =>
        buildDownloadItem(job, this.jobDir(job.id), readDownloadMeta(this.metaPath(job.id))),
      );
    return {
      supported: this.deps.supported,
      wifiOnly: this.wifiOnly,
      usedBytes: this.deps.supported ? dirBytes(this.dir) : 0,
      freeBytes: this.deps.supported ? await availableDiskBytes(this.dir) : 0,
      items,
    };
  }

  async setWifiOnly(on: boolean): Promise<PhoneDownloads> {
    if (!this.deps.supported) return this.list();
    this.wifiOnly = on;
    await saveDownloadPrefs(this.prefsPath, this.wifiOnly);
    this.checkNetworkPolicy();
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
    const meteredNow = input.metered || this.checkMetered();
    if (this.wifiOnly && meteredNow) {
      return {
        ok: false,
        error: "Waiting for Wi-Fi. Turn off Wi-Fi only in Downloads to use mobile data.",
      };
    }
    const available = await availableDiskBytes(this.dir);
    if (!this.hasEnoughSpace(available)) {
      return { ok: false, error: "Not enough free storage space to save this title." };
    }

    const existingIntent = this.deps.downloadJobs.findBlockingEpisodeIntent({
      titleId: input.title.id,
      season: input.title.type === "series" ? input.episode.season : undefined,
      episode: input.title.type === "series" ? input.episode.episode : undefined,
      providerEpisodeIdentity: input.episode.providerEpisodeIdentity,
    });
    if (existingIntent) {
      return {
        ok: false,
        error:
          existingIntent.status === "completed" || existingIntent.status === "completed-with-notes"
            ? "Already saved."
            : "Already in Downloads.",
      };
    }

    const found = await this.deps.resolveStream(
      input.known,
      input.title,
      input.episode,
      input.signal,
    );
    if (!found) return { ok: false, error: "No downloadable stream was found for this title." };

    const headers = sanitizeDownloadHeaders(found.stream.headers);
    const format = await detectStreamFormat({
      fetchImpl: this.fetchImpl,
      url: found.stream.url,
      headers,
      signal: input.signal,
      resolvesLocally: this.deps.resolvesLocally,
    });
    if (format === "invalid") {
      return { ok: false, error: "Stream host returned a page instead of video." };
    }

    const chosenSub = phoneSubtitles(found.stream)[0];
    let meta: DownloadMeta = { format };
    if (chosenSub) {
      meta = {
        ...meta,
        subtitleUrl: chosenSub.url,
        subtitleLabel: chosenSub.label,
        subtitleLanguage: chosenSub.language,
      };
    }

    if (format === "hls") {
      try {
        const plan = await resolveHlsPlan({
          fetchImpl: this.fetchImpl,
          url: found.stream.url,
          headers,
          signal: input.signal,
          resolvesLocally: this.deps.resolvesLocally,
          qualityPreference: this.deps.qualityPreference?.(),
          audioPreference: this.deps.audioPreference?.(),
        });
        meta = planToMetaFields(meta, plan);
      } catch (error) {
        const message = error instanceof Error ? error.message : UNSAVABLE_STREAM_ERROR;
        return { ok: false, error: message };
      }
    }

    const id = randomUUID();
    const folder = this.jobDir(id);
    const outputPath = join(folder, format === "hls" ? "index.m3u8" : "video.mp4");
    const tempPath = join(folder, format === "hls" ? "index.m3u8.part" : "video.part");
    const lookup = historyLookup({ ...input.known, title: input.title });
    const nowIso = this.now();

    try {
      await writeDownloadMeta(this.metaPath(id), meta);
      this.deps.downloadJobs.enqueue({
        id,
        titleId: input.title.id,
        externalIds: input.title.externalIds,
        titleName: input.title.name,
        mediaKind: lookup.kind === "movie" ? "movie" : lookup.kind === "anime" ? "anime" : "series",
        contentType: input.title.type,
        season: input.title.type === "series" ? input.episode.season : undefined,
        episode: input.title.type === "series" ? input.episode.episode : undefined,
        providerEpisodeIdentity: input.episode.providerEpisodeIdentity,
        providerId: found.providerId,
        mode: input.known.lane === "anime" ? "anime" : "series",
        streamUrl: found.stream.url,
        streamProviderId: found.providerId,
        headers,
        outputPath,
        tempPath,
        posterUrl: input.title.posterUrl,
        createdAt: nowIso,
        updatedAt: nowIso,
      });
    } catch (error) {
      await rm(folder, { recursive: true, force: true });
      if (error instanceof DownloadJobAdmissionConflictError) {
        return { ok: false, error: "Already in Downloads." };
      }
      throw error;
    }

    this.emitNotice();
    this.pumpQueue();
    return { ok: true, id };
  }

  pause(id: string): boolean {
    if (!this.deps.supported) return false;
    const job = this.deps.downloadJobs.get(id);
    if (!job) return false;
    this.pausedIds.add(id);
    if (this.activeId === id) this.activeController?.abort();
    this.deps.downloadJobs.abort(id, this.now());
    this.emitNotice();
    this.pumpQueue();
    return true;
  }

  resume(id: string, metered: boolean): ResumeDownloadResult {
    if (!this.deps.supported) {
      return { ok: false, error: "Downloads are available in the Android app only." };
    }
    const job = this.deps.downloadJobs.get(id);
    if (!job) return { ok: false, error: "Download not found." };
    if (this.wifiOnly && (metered || this.checkMetered())) {
      return {
        ok: false,
        error: "Waiting for Wi-Fi. Turn off Wi-Fi only in Downloads to use mobile data.",
      };
    }
    this.pausedIds.delete(id);
    this.deps.downloadJobs.requeue(id, this.now());
    this.emitNotice();
    this.pumpQueue();
    return { ok: true };
  }

  async remove(id: string): Promise<boolean> {
    if (!this.deps.supported) return false;
    const job = this.deps.downloadJobs.get(id);
    if (!job) return false;
    this.deletingIds.add(id);
    this.pausedIds.add(id);
    if (this.activeId === id) {
      this.activeController?.abort();
      await this.activeTask;
    }
    await rm(this.jobDir(id), { recursive: true, force: true });
    this.deps.downloadJobs.delete(id);
    this.lastOrderByJob.delete(id);
    this.deletingIds.delete(id);
    this.pausedIds.delete(id);
    this.emitNotice();
    this.pumpQueue();
    return true;
  }

  async waitForIdle(): Promise<void> {
    while (this.activeTask) {
      await this.activeTask.catch(() => {});
    }
  }

  /** Starts at most one queued job in FIFO order when allowed by Wi-Fi policy. */
  private pumpQueue(): void {
    if (!this.deps.supported || this.closing || this.activeId !== null) return;
    if (this.isBlockedByWifi()) return;
    const next = sortFifo(this.deps.downloadJobs.listQueued(LIST_QUEUED_LIMIT)).find(
      (job) =>
        !this.pausedIds.has(job.id) &&
        !this.deletingIds.has(job.id) &&
        job.failureKind !== "interrupted",
    );
    if (!next) {
      this.emitNotice();
      return;
    }
    this.activeId = next.id;
    const controller = new AbortController();
    this.activeController = controller;
    const task = this.runJob(next.id, controller).finally(() => {
      if (this.activeId === next.id) {
        this.activeId = null;
        this.activeController = null;
        this.activeTask = null;
      }
      this.emitNotice();
      if (!this.closing) this.pumpQueue();
    });
    this.activeTask = task;
  }

  private async tryRefreshExpiredLink(
    job: DownloadJobRecord,
    signal: AbortSignal,
    claim: ReturnType<DownloadJobsRepository["markRunning"]>,
  ): Promise<DownloadJobRecord | null> {
    const meta = readDownloadMeta(this.metaPath(job.id));
    if (!meta || (meta.expiredRetries ?? 0) >= 1) return null;
    await writeDownloadMeta(this.metaPath(job.id), {
      ...meta,
      expiredRetries: (meta.expiredRetries ?? 0) + 1,
    });
    const target = reconstructResolveTarget(job);
    const refreshed = await this.deps.resolveStream(
      target.known,
      target.title,
      target.episode,
      signal,
    );
    if (!refreshed) return null;
    const headers = sanitizeDownloadHeaders(refreshed.stream.headers);
    const ts = this.now();
    this.deps.downloadJobs.updateResolvedStream(
      job.id,
      { streamUrl: refreshed.stream.url, headers, providerId: refreshed.providerId },
      ts,
      claim,
    );
    if (meta.format === "hls") {
      const plan = await resolveHlsPlan({
        fetchImpl: this.fetchImpl,
        url: refreshed.stream.url,
        headers,
        signal,
        resolvesLocally: this.deps.resolvesLocally,
        qualityPreference: this.deps.qualityPreference?.(),
        audioPreference: this.deps.audioPreference?.(),
      });
      if (!canKeepFinishedHlsPieces(meta, plan)) {
        await clearOldDownloadMedia(this.jobDir(job.id));
      }
      await writeDownloadMeta(this.metaPath(job.id), {
        ...planToMetaFields(meta, plan),
        expiredRetries: (meta.expiredRetries ?? 0) + 1,
      });
    } else {
      await rm(join(this.jobDir(job.id), "video.part"), { force: true });
    }
    return this.deps.downloadJobs.get(job.id) ?? null;
  }

  private async runJob(id: string, controller: AbortController): Promise<void> {
    let job = this.deps.downloadJobs.get(id);
    if (!job || this.deletingIds.has(id) || this.pausedIds.has(id)) return;
    const claim = this.deps.downloadJobs.markRunning(id, this.now());
    const makeCtx = (): TransferContext => ({
      fetchImpl: this.fetchImpl,
      resolvesLocally: this.deps.resolvesLocally,
      reserveBytes: this.reserveBytes,
      folder: this.jobDir(id),
      signal: controller.signal,
      shouldPauseForMetered: () => this.isBlockedByWifi(),
      onProgress: (pct) => {
        this.deps.downloadJobs.updateProgress(id, pct, this.now(), claim);
        this.emitNotice();
      },
      qualityPreference: this.deps.qualityPreference,
      audioPreference: this.deps.audioPreference,
    });

    try {
      const execute = async (current: DownloadJobRecord) => {
        const meta = readDownloadMeta(this.metaPath(id));
        if (meta?.format === "hls" || /\.m3u8(?:$|\?)/i.test(current.streamUrl)) {
          await downloadHlsStream(current, makeCtx());
        } else {
          await downloadProgressiveStream(current, makeCtx());
        }
      };
      try {
        await execute(job);
      } catch (error) {
        if (
          !(error instanceof Error && isExpiredLinkError(error)) ||
          controller.signal.aborted ||
          this.deletingIds.has(id)
        ) {
          throw error;
        }
        const refreshed = await this.tryRefreshExpiredLink(job, controller.signal, claim);
        if (!refreshed) throw error;
        job = refreshed;
        await execute(job);
      }

      const latestMeta = readDownloadMeta(this.metaPath(id));
      if (
        latestMeta?.subtitleUrl &&
        !latestMeta.subtitleFile &&
        !controller.signal.aborted &&
        !this.pausedIds.has(id) &&
        !this.deletingIds.has(id)
      ) {
        await saveDownloadSubtitle({
          fetchImpl: this.fetchImpl,
          sourceUrl: job.streamUrl,
          folder: this.jobDir(id),
          metaPath: this.metaPath(id),
          subUrl: latestMeta.subtitleUrl,
          subLabel: latestMeta.subtitleLabel ?? "Subtitles",
          subLanguage: latestMeta.subtitleLanguage ?? "und",
          headers: job.headers,
          signal: controller.signal,
          resolvesLocally: this.deps.resolvesLocally,
        }).catch(() => {});
      }

      if (!controller.signal.aborted && !this.pausedIds.has(id) && !this.deletingIds.has(id)) {
        const size = dirBytes(this.jobDir(id));
        this.deps.downloadJobs.updateFileSize(id, size, this.now(), claim);
        this.deps.downloadJobs.updateProgress(id, 100, this.now(), claim);
        this.deps.downloadJobs.complete(id, this.now(), claim);
      }
    } catch (error) {
      if (this.deletingIds.has(id)) return;
      const ts = this.now();
      if (this.pausedIds.has(id)) {
        this.deps.downloadJobs.abort(id, ts, claim);
      } else if (error instanceof MeteredPauseError || this.meteredPaused) {
        this.deps.downloadJobs.pause(id, WAITING_FOR_WIFI_MESSAGE, ts, ts, claim);
      } else if (controller.signal.aborted) {
        this.deps.downloadJobs.pause(id, PAUSED_ON_CLOSE_MESSAGE, ts, ts, claim);
      } else if (error instanceof Error && isLowSpaceError(error)) {
        this.deps.downloadJobs.pause(id, "Stopped: low storage space.", ts, ts, claim);
      } else {
        const msg = error instanceof Error ? error.message : "Download failed.";
        this.deps.downloadJobs.fail(id, msg, false, ts, "unknown", claim);
      }
    }
  }

  /** Serves a downloaded local file with Range support for offline playback. */
  serveMedia(jobId: string, fileName: string, request: Request): Response {
    if (!this.deps.supported) return new Response("Not found", { status: 404 });
    return serveDownloadedFile(this.dir, jobId, fileName, request, (id) =>
      Boolean(this.deps.downloadJobs.get(id)),
    );
  }

  /** Returns a PhonePlay pointing at local offline files so the shared player handles playback. */
  play(jobId: string): PhonePlay | null {
    if (!this.deps.supported) return null;
    const job = this.deps.downloadJobs.get(jobId);
    if (!job || (job.status !== "completed" && job.status !== "completed-with-notes")) return null;
    const meta = readDownloadMeta(this.metaPath(jobId));
    const isHls = meta?.format === "hls" && existsSync(join(this.jobDir(jobId), "index.m3u8"));
    const media = isHls ? `/d/${jobId}/index.m3u8` : `/d/${jobId}/video.mp4`;
    const localFile = isHls
      ? join(this.jobDir(jobId), "index.m3u8")
      : join(this.jobDir(jobId), "video.mp4");
    if (!existsSync(localFile)) return null;
    this.lastOrderByJob.delete(jobId);
    const savedProgress = this.deps.historyRepository.getProgressForTitleIdentity(
      { id: job.titleId, kind: job.mediaKind, title: job.titleName, externalIds: job.externalIds },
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
              language: meta.subtitleLanguage ?? "und",
            },
          ]
        : [];
    const playInfo: PhonePlay = {
      session: `offline:${jobId}`,
      media,
      kind: isHls ? "hls" : "file",
      title: job.titleName,
      start: savedProgress && !savedProgress.completed ? savedProgress.positionSeconds : 0,
      source: "Saved on phone",
      sourceId: "offline",
      sources: [],
      showSubtitles: subtitles.length > 0,
      autoNext: false,
      subtitles,
    };
    const detail =
      job.contentType === "series" && job.episode !== undefined
        ? seasonEpisodeCode(job.season ?? 1, job.episode)
        : undefined;
    if (detail) return { ...playInfo, detail, poster: job.posterUrl };
    if (job.posterUrl) return { ...playInfo, poster: job.posterUrl };
    return playInfo;
  }

  recordProgress(
    jobId: string,
    report: {
      readonly position: number;
      readonly duration: number;
      readonly state: string;
      readonly order?: number;
    },
  ): boolean {
    if (!this.deps.supported) return false;
    const job = this.deps.downloadJobs.get(jobId);
    if (!job) return false;
    if (report.order !== undefined) {
      const prevOrder = this.lastOrderByJob.get(jobId) ?? -1;
      if (report.order <= prevOrder) return false;
      this.lastOrderByJob.set(jobId, report.order);
    }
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
    const existing = this.deps.historyRepository.getProgressForTitleIdentity(title, episode);
    const keepCompleted = completed || existing?.completed === true;
    const nowIso = this.now();
    this.deps.historyRepository.upsertProgress({
      title,
      episode,
      providerId: job.providerId,
      positionSeconds: keepCompleted ? 0 : Math.max(0, report.position),
      durationSeconds: report.duration > 0 ? report.duration : existing?.durationSeconds,
      completed: keepCompleted,
      completedAt: keepCompleted ? (existing?.completedAt ?? nowIso) : undefined,
      lastWatchedAt: nowIso,
      updatedAt: nowIso,
      posterUrl: job.posterUrl,
    });
    const saved = this.deps.historyRepository.getProgressForTitleIdentity(title, episode);
    if (saved) this.deps.onSaved?.(saved.titleId, saved);
    return keepCompleted;
  }

  close(): void {
    this.closing = true;
    if (this.networkTimer) {
      clearInterval(this.networkTimer);
      this.networkTimer = undefined;
    }
    const ts = this.now();
    if (this.activeId && this.activeController) {
      this.activeController.abort();
      this.deps.downloadJobs.pause(this.activeId, PAUSED_ON_CLOSE_MESSAGE, ts, ts);
    }
    this.activeId = null;
    this.activeController = null;
    this.deps.onNotice?.({ active: 0, title: "", progress: 0 });
  }
}
