import { existsSync, statSync } from "node:fs";
import { mkdir, open, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { addonFile, downloadAddonFile } from "@/services/playback/subtitle-addon";
import { fetchGuardedStreamTarget, type StreamReachabilityFetch } from "@kunai/core";
import type { DownloadJobRecord } from "@kunai/storage";

import {
  availableDiskBytes,
  headersForStreamUrl,
  isInvalidProgressiveHead,
  isLowSpaceError,
  readDownloadMeta,
  writeDownloadMeta,
  type DownloadMeta,
} from "./phone-download-files";
import {
  buildLocalHlsPlaylist,
  buildLocalMasterPlaylist,
  hlsLayoutMatches,
  parseHlsPlaylist,
  parseQualityMaxHeight,
  selectHlsAudioTrack,
  selectHlsVariant,
  UNSAVABLE_STREAM_ERROR,
  type HlsByteRange,
  type SavedHlsSegment,
} from "./phone-download-hls";
import { toWebVtt } from "./phone-subtitles";

export const MAX_PLAYLIST_BYTES = 2 * 1024 * 1024;
export const MAX_SUBTITLE_BYTES = 4 * 1024 * 1024;
const EXPIRED_STATUSES = new Set([401, 403, 404, 410]);

export class HttpStatusError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

export class MeteredPauseError extends Error {
  constructor() {
    super("Waiting for Wi-Fi.");
  }
}

export function isExpiredLinkError(error: Error): boolean {
  return error instanceof HttpStatusError && EXPIRED_STATUSES.has(error.status);
}

export type TransferContext = {
  readonly fetchImpl: StreamReachabilityFetch;
  readonly resolvesLocally?: (url: string) => boolean;
  readonly reserveBytes: number;
  readonly folder: string;
  readonly signal: AbortSignal;
  readonly shouldPauseForMetered: () => boolean;
  readonly onProgress: (pct: number) => void;
  readonly qualityPreference?: () => string | undefined;
  readonly audioPreference?: () => string | undefined;
};

export async function fetchDownloadText(input: {
  readonly fetchImpl: StreamReachabilityFetch;
  readonly sourceUrl: string;
  readonly url: string;
  readonly headers: Readonly<Record<string, string>>;
  readonly maxBytes: number;
  readonly signal: AbortSignal;
  readonly resolvesLocally?: (url: string) => boolean;
}): Promise<{ readonly text: string; readonly url: string }> {
  const outcome = await fetchGuardedStreamTarget({
    fetchImpl: input.fetchImpl,
    url: input.url,
    init: {
      method: "GET",
      headers: headersForStreamUrl(input.sourceUrl, input.url, input.headers),
    },
    signal: input.signal,
    resolvesLocally: input.resolvesLocally,
  });
  if (outcome.kind !== "response") {
    throw new Error("Could not reach the stream host.");
  }
  if (!outcome.response.ok) {
    throw new HttpStatusError(
      outcome.response.status,
      `Stream returned HTTP ${outcome.response.status}.`,
    );
  }
  const text = await outcome.response.text();
  if (text.length > input.maxBytes) {
    throw new Error(UNSAVABLE_STREAM_ERROR);
  }
  return { text, url: outcome.finalUrl };
}

export async function fetchSegmentToFile(input: {
  readonly ctx: TransferContext;
  readonly sourceUrl: string;
  readonly url: string;
  readonly headers: Readonly<Record<string, string>>;
  readonly path: string;
  readonly byteRange?: HlsByteRange;
}): Promise<void> {
  const { ctx, byteRange } = input;
  const backoffs = [0, 400, 1000];
  let lastError: unknown;
  for (let attempt = 0; attempt < backoffs.length; attempt += 1) {
    ctx.signal.throwIfAborted();
    if (ctx.shouldPauseForMetered()) throw new MeteredPauseError();
    const waitMs = backoffs[attempt] ?? 0;
    if (waitMs > 0) await Bun.sleep(waitMs);
    ctx.signal.throwIfAborted();
    if (ctx.shouldPauseForMetered()) throw new MeteredPauseError();
    try {
      const requestHeaders = headersForStreamUrl(input.sourceUrl, input.url, input.headers);
      if (byteRange) requestHeaders.set("Range", `bytes=${byteRange.start}-${byteRange.end}`);
      const outcome = await fetchGuardedStreamTarget({
        fetchImpl: ctx.fetchImpl,
        url: input.url,
        init: { method: "GET", headers: requestHeaders },
        signal: ctx.signal,
        resolvesLocally: ctx.resolvesLocally,
      });
      if (outcome.kind !== "response") throw new Error("Could not download a stream segment.");
      const response = outcome.response;
      if (byteRange && response.status === 200) {
        void response.body?.cancel().catch(() => {});
        throw new Error("Stream host ignored the requested byte range.");
      }
      if (!response.ok) {
        void response.body?.cancel().catch(() => {});
        throw new HttpStatusError(
          response.status,
          `Could not download a stream segment (HTTP ${response.status}).`,
        );
      }
      const bytes = new Uint8Array(await response.arrayBuffer());
      if (byteRange) {
        const expected = byteRange.end - byteRange.start + 1;
        if (bytes.byteLength !== expected) {
          throw new Error("Stream host returned an incomplete byte range.");
        }
      }
      const free = await availableDiskBytes(ctx.folder);
      if (free > 0 && free - bytes.byteLength < ctx.reserveBytes) {
        throw Object.assign(new Error("ENOSPC"), { code: "ENOSPC" });
      }
      const temp = `${input.path}.part`;
      await writeFile(temp, bytes);
      await rename(temp, input.path);
      return;
    } catch (error) {
      if (
        ctx.signal.aborted ||
        error instanceof MeteredPauseError ||
        (error instanceof Error && (isLowSpaceError(error) || isExpiredLinkError(error)))
      ) {
        throw error;
      }
      lastError = error;
    }
  }
  throw lastError instanceof Error ? lastError : new Error("Could not download a stream segment.");
}

export async function downloadProgressiveStream(
  job: DownloadJobRecord,
  ctx: TransferContext,
): Promise<void> {
  await mkdir(ctx.folder, { recursive: true });
  const partPath = join(ctx.folder, "video.part");
  const finalPath = join(ctx.folder, "video.mp4");
  const existingBytes = existsSync(partPath) ? statSync(partPath).size : 0;

  const headers = headersForStreamUrl(job.streamUrl, job.streamUrl, job.headers);
  if (existingBytes > 0) headers.set("Range", `bytes=${existingBytes}-`);

  const outcome = await fetchGuardedStreamTarget({
    fetchImpl: ctx.fetchImpl,
    url: job.streamUrl,
    init: { method: "GET", headers },
    signal: ctx.signal,
    resolvesLocally: ctx.resolvesLocally,
  });
  if (outcome.kind !== "response") throw new Error("Could not reach the stream host.");
  const response = outcome.response;
  if (!response.ok || !response.body) {
    throw new HttpStatusError(response.status, `Stream returned HTTP ${response.status}.`);
  }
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
      ctx.signal.throwIfAborted();
      if (ctx.shouldPauseForMetered()) throw new MeteredPauseError();
      const { done, value } = await reader.read();
      if (done) break;
      if (value && value.byteLength > 0) {
        if (written === startOffset && isInvalidProgressiveHead(contentType, value)) {
          throw new Error("Stream host returned a page or playlist instead of video.");
        }
        if (written - lastSpaceCheck >= 256 * 1024 || written === startOffset) {
          const free = await availableDiskBytes(ctx.folder);
          if (free > 0 && free - value.byteLength < ctx.reserveBytes) {
            throw Object.assign(new Error("ENOSPC"), { code: "ENOSPC" });
          }
          lastSpaceCheck = written;
        }
        await handle.write(value, 0, value.byteLength, written);
        written += value.byteLength;
        if (totalBytes > 0 && (written - lastReport >= 256 * 1024 || written === totalBytes)) {
          lastReport = written;
          ctx.onProgress(Math.min(99, Math.round((written / totalBytes) * 100)));
        }
      }
    }
  } finally {
    await handle.close();
  }
  await rename(partPath, finalPath);
}

export type ResolvedHlsPlan = {
  readonly videoSegments: readonly SavedHlsSegment[];
  readonly videoInitUri?: string;
  readonly videoInitByteRange?: HlsByteRange;
  readonly videoTargetDuration: number;
  readonly audioSegments?: readonly SavedHlsSegment[];
  readonly audioInitUri?: string;
  readonly audioInitByteRange?: HlsByteRange;
  readonly audioTargetDuration?: number;
  readonly audioName?: string;
  readonly audioLanguage?: string;
  readonly bandwidth?: number;
  readonly resolution?: string;
  readonly codecs?: string;
};

type MutableSavedSegment = {
  uri: string;
  duration: number;
  file: string;
  byteRange?: HlsByteRange;
};

type MutableAudioPlan = {
  segments: readonly SavedHlsSegment[];
  initUri?: string;
  initByteRange?: HlsByteRange;
  targetDuration: number;
  name: string;
  language?: string;
};

type MutableResolvedHlsPlan = {
  videoSegments: readonly SavedHlsSegment[];
  videoInitUri?: string;
  videoInitByteRange?: HlsByteRange;
  videoTargetDuration: number;
  audioSegments?: readonly SavedHlsSegment[];
  audioInitUri?: string;
  audioInitByteRange?: HlsByteRange;
  audioTargetDuration?: number;
  audioName?: string;
  audioLanguage?: string;
  bandwidth?: number;
  resolution?: string;
  codecs?: string;
};

type MutableDownloadMeta = {
  format: "hls";
  subtitleUrl?: string;
  subtitleFile?: string;
  subtitleLabel?: string;
  subtitleLanguage?: string;
  hlsSegments: readonly SavedHlsSegment[];
  hlsInitUri?: string;
  hlsInitByteRange?: HlsByteRange;
  hlsTargetDuration: number;
  hlsAudioSegments?: readonly SavedHlsSegment[];
  hlsAudioInitUri?: string;
  hlsAudioInitByteRange?: HlsByteRange;
  hlsAudioTargetDuration?: number;
  hlsAudioName?: string;
  hlsAudioLanguage?: string;
  hlsBandwidth?: number;
  hlsResolution?: string;
  hlsCodecs?: string;
  expiredRetries?: number;
};

/** Resolves an HLS URL (master or media) into concrete video and optional separate audio plans. */
export async function resolveHlsPlan(input: {
  readonly fetchImpl: StreamReachabilityFetch;
  readonly url: string;
  readonly headers: Readonly<Record<string, string>>;
  readonly signal: AbortSignal;
  readonly resolvesLocally?: (url: string) => boolean;
  readonly qualityPreference?: string;
  readonly audioPreference?: string;
}): Promise<ResolvedHlsPlan> {
  const first = await fetchDownloadText({
    fetchImpl: input.fetchImpl,
    sourceUrl: input.url,
    url: input.url,
    headers: input.headers,
    maxBytes: MAX_PLAYLIST_BYTES,
    signal: input.signal,
    resolvesLocally: input.resolvesLocally,
  });
  let parsed = parseHlsPlaylist(first.text, first.url);
  if (parsed.kind === "encrypted") throw new Error(UNSAVABLE_STREAM_ERROR);

  let audioPlan:
    | {
        readonly segments: readonly SavedHlsSegment[];
        readonly initUri?: string;
        readonly initByteRange?: HlsByteRange;
        readonly targetDuration: number;
        readonly name: string;
        readonly language?: string;
      }
    | undefined;
  let bandwidth: number | undefined;
  let resolution: string | undefined;
  let codecs: string | undefined;

  if (parsed.kind === "master") {
    const chosen = selectHlsVariant(
      parsed.variants,
      parseQualityMaxHeight(input.qualityPreference),
    );
    if (!chosen) throw new Error(UNSAVABLE_STREAM_ERROR);
    bandwidth = chosen.bandwidth;
    resolution = chosen.resolution;
    codecs = chosen.codecs;

    const audioSelection = selectHlsAudioTrack(chosen, parsed.audioTracks, input.audioPreference);
    if (audioSelection.kind === "unsupported") throw new Error(UNSAVABLE_STREAM_ERROR);

    const media = await fetchDownloadText({
      fetchImpl: input.fetchImpl,
      sourceUrl: input.url,
      url: chosen.uri,
      headers: input.headers,
      maxBytes: MAX_PLAYLIST_BYTES,
      signal: input.signal,
      resolvesLocally: input.resolvesLocally,
    });
    parsed = parseHlsPlaylist(media.text, media.url);
    if (parsed.kind === "encrypted") throw new Error(UNSAVABLE_STREAM_ERROR);

    if (audioSelection.kind === "separate" && audioSelection.track.uri) {
      const audioRes = await fetchDownloadText({
        fetchImpl: input.fetchImpl,
        sourceUrl: input.url,
        url: audioSelection.track.uri,
        headers: input.headers,
        maxBytes: MAX_PLAYLIST_BYTES,
        signal: input.signal,
        resolvesLocally: input.resolvesLocally,
      });
      const audioParsed = parseHlsPlaylist(audioRes.text, audioRes.url);
      if (audioParsed.kind !== "media" || audioParsed.segments.length === 0) {
        throw new Error(UNSAVABLE_STREAM_ERROR);
      }
      const audioExt = audioParsed.initUri ? "m4s" : "aac";
      const audioSegments: SavedHlsSegment[] = audioParsed.segments.map((seg, i) => {
        const saved: MutableSavedSegment = {
          uri: seg.uri,
          duration: seg.duration,
          file: `aud-${String(i + 1).padStart(5, "0")}.${audioExt}`,
        };
        if (seg.byteRange) saved.byteRange = seg.byteRange;
        return saved;
      });
      const builtAudio: MutableAudioPlan = {
        segments: audioSegments,
        targetDuration: audioParsed.targetDuration,
        name: audioSelection.track.name,
      };
      if (audioParsed.initUri) builtAudio.initUri = audioParsed.initUri;
      if (audioParsed.initByteRange) builtAudio.initByteRange = audioParsed.initByteRange;
      if (audioSelection.track.language) builtAudio.language = audioSelection.track.language;
      audioPlan = builtAudio;
    }
  }

  if (parsed.kind !== "media" || parsed.segments.length === 0) {
    throw new Error("Playlist had no downloadable segments.");
  }
  const ext = parsed.initUri ? "m4s" : "ts";
  const videoSegments: SavedHlsSegment[] = parsed.segments.map((seg, i) => {
    const saved: MutableSavedSegment = {
      uri: seg.uri,
      duration: seg.duration,
      file: `seg-${String(i + 1).padStart(5, "0")}.${ext}`,
    };
    if (seg.byteRange) saved.byteRange = seg.byteRange;
    return saved;
  });

  const plan: MutableResolvedHlsPlan = {
    videoSegments,
    videoTargetDuration: parsed.targetDuration,
  };
  if (parsed.initUri) plan.videoInitUri = parsed.initUri;
  if (parsed.initByteRange) plan.videoInitByteRange = parsed.initByteRange;
  if (audioPlan) {
    plan.audioSegments = audioPlan.segments;
    plan.audioTargetDuration = audioPlan.targetDuration;
    plan.audioName = audioPlan.name;
    if (audioPlan.initUri) plan.audioInitUri = audioPlan.initUri;
    if (audioPlan.initByteRange) plan.audioInitByteRange = audioPlan.initByteRange;
    if (audioPlan.language) plan.audioLanguage = audioPlan.language;
  }
  if (bandwidth) plan.bandwidth = bandwidth;
  if (resolution) plan.resolution = resolution;
  if (codecs) plan.codecs = codecs;
  return plan;
}

export function planToMetaFields(base: DownloadMeta, plan: ResolvedHlsPlan): DownloadMeta {
  const next: MutableDownloadMeta = {
    format: "hls",
    hlsSegments: plan.videoSegments,
    hlsTargetDuration: plan.videoTargetDuration,
  };
  if (base.subtitleUrl) next.subtitleUrl = base.subtitleUrl;
  if (base.subtitleFile) next.subtitleFile = base.subtitleFile;
  if (base.subtitleLabel) next.subtitleLabel = base.subtitleLabel;
  if (base.subtitleLanguage) next.subtitleLanguage = base.subtitleLanguage;
  if (base.expiredRetries !== undefined) next.expiredRetries = base.expiredRetries;
  if (plan.videoInitUri) next.hlsInitUri = plan.videoInitUri;
  if (plan.videoInitByteRange) next.hlsInitByteRange = plan.videoInitByteRange;
  if (plan.audioSegments) next.hlsAudioSegments = plan.audioSegments;
  if (plan.audioInitUri) next.hlsAudioInitUri = plan.audioInitUri;
  if (plan.audioInitByteRange) next.hlsAudioInitByteRange = plan.audioInitByteRange;
  if (plan.audioTargetDuration !== undefined)
    next.hlsAudioTargetDuration = plan.audioTargetDuration;
  if (plan.audioName) next.hlsAudioName = plan.audioName;
  if (plan.audioLanguage) next.hlsAudioLanguage = plan.audioLanguage;
  if (plan.bandwidth !== undefined) next.hlsBandwidth = plan.bandwidth;
  if (plan.resolution) next.hlsResolution = plan.resolution;
  if (plan.codecs) next.hlsCodecs = plan.codecs;
  return next;
}

export function canKeepFinishedHlsPieces(prev: DownloadMeta, next: ResolvedHlsPlan): boolean {
  const prevVideo = prev.hlsSegments ?? [];
  if (
    !hlsLayoutMatches(
      prevVideo,
      next.videoSegments,
      Boolean(prev.hlsInitUri),
      Boolean(next.videoInitUri),
    )
  ) {
    return false;
  }
  const prevAudio = prev.hlsAudioSegments ?? [];
  const nextAudio = next.audioSegments ?? [];
  if (prevAudio.length === 0 && nextAudio.length === 0) return true;
  return hlsLayoutMatches(
    prevAudio,
    nextAudio,
    Boolean(prev.hlsAudioInitUri),
    Boolean(next.audioInitUri),
  );
}

export async function clearOldDownloadMedia(folder: string): Promise<void> {
  const { readdir } = await import("node:fs/promises");
  if (!existsSync(folder)) return;
  for (const name of await readdir(folder)) {
    if (name === "meta.json") continue;
    await rm(join(folder, name), { recursive: true, force: true });
  }
}

export async function downloadHlsStream(
  job: DownloadJobRecord,
  ctx: TransferContext,
): Promise<void> {
  await mkdir(ctx.folder, { recursive: true });
  const metaPath = join(ctx.folder, "meta.json");
  let meta = readDownloadMeta(metaPath) ?? { format: "hls" as const };
  if (!meta.hlsSegments) {
    const plan = await resolveHlsPlan({
      fetchImpl: ctx.fetchImpl,
      url: job.streamUrl,
      headers: job.headers,
      signal: ctx.signal,
      resolvesLocally: ctx.resolvesLocally,
      qualityPreference: ctx.qualityPreference?.(),
      audioPreference: ctx.audioPreference?.(),
    });
    meta = planToMetaFields(meta, plan);
    await writeDownloadMeta(metaPath, meta);
  }

  const videoSegments = meta.hlsSegments ?? [];
  const audioSegments = meta.hlsAudioSegments ?? [];
  const totalSteps = videoSegments.length + audioSegments.length;
  let doneSteps = 0;

  if (meta.hlsInitUri && !existsSync(join(ctx.folder, "init.mp4"))) {
    await fetchSegmentToFile({
      ctx,
      sourceUrl: job.streamUrl,
      url: meta.hlsInitUri,
      headers: job.headers,
      path: join(ctx.folder, "init.mp4"),
      byteRange: meta.hlsInitByteRange,
    });
  }
  for (const seg of videoSegments) {
    ctx.signal.throwIfAborted();
    if (ctx.shouldPauseForMetered()) throw new MeteredPauseError();
    const target = join(ctx.folder, seg.file);
    if (!existsSync(target)) {
      const free = await availableDiskBytes(ctx.folder);
      if (free > 0 && free < ctx.reserveBytes) {
        throw Object.assign(new Error("ENOSPC"), { code: "ENOSPC" });
      }
      await fetchSegmentToFile({
        ctx,
        sourceUrl: job.streamUrl,
        url: seg.uri,
        headers: job.headers,
        path: target,
        byteRange: seg.byteRange,
      });
    }
    doneSteps += 1;
    ctx.onProgress(Math.min(99, Math.round((doneSteps / Math.max(1, totalSteps)) * 100)));
  }

  if (audioSegments.length > 0) {
    if (meta.hlsAudioInitUri && !existsSync(join(ctx.folder, "audio-init.mp4"))) {
      await fetchSegmentToFile({
        ctx,
        sourceUrl: job.streamUrl,
        url: meta.hlsAudioInitUri,
        headers: job.headers,
        path: join(ctx.folder, "audio-init.mp4"),
        byteRange: meta.hlsAudioInitByteRange,
      });
    }
    for (const seg of audioSegments) {
      ctx.signal.throwIfAborted();
      if (ctx.shouldPauseForMetered()) throw new MeteredPauseError();
      const target = join(ctx.folder, seg.file);
      if (!existsSync(target)) {
        const free = await availableDiskBytes(ctx.folder);
        if (free > 0 && free < ctx.reserveBytes) {
          throw Object.assign(new Error("ENOSPC"), { code: "ENOSPC" });
        }
        await fetchSegmentToFile({
          ctx,
          sourceUrl: job.streamUrl,
          url: seg.uri,
          headers: job.headers,
          path: target,
          byteRange: seg.byteRange,
        });
      }
      doneSteps += 1;
      ctx.onProgress(Math.min(99, Math.round((doneSteps / Math.max(1, totalSteps)) * 100)));
    }
    const videoPlaylist = buildLocalHlsPlaylist({
      targetDuration: meta.hlsTargetDuration ?? 10,
      initFile: meta.hlsInitUri ? "init.mp4" : undefined,
      segments: videoSegments.map(({ file, duration }) => ({ file, duration })),
    });
    const audioPlaylist = buildLocalHlsPlaylist({
      targetDuration: meta.hlsAudioTargetDuration ?? 10,
      initFile: meta.hlsAudioInitUri ? "audio-init.mp4" : undefined,
      segments: audioSegments.map(({ file, duration }) => ({ file, duration })),
    });
    const master = buildLocalMasterPlaylist({
      videoFile: "video.m3u8",
      audioFile: "audio.m3u8",
      audioName: meta.hlsAudioName ?? "Audio",
      audioLanguage: meta.hlsAudioLanguage,
      bandwidth: meta.hlsBandwidth ?? 1_000_000,
      resolution: meta.hlsResolution,
      codecs: meta.hlsCodecs,
    });
    await writeFile(join(ctx.folder, "video.m3u8"), videoPlaylist, "utf8");
    await writeFile(join(ctx.folder, "audio.m3u8"), audioPlaylist, "utf8");
    await writeFile(join(ctx.folder, "index.m3u8"), master, "utf8");
    return;
  }

  const playlist = buildLocalHlsPlaylist({
    targetDuration: meta.hlsTargetDuration ?? 10,
    initFile: meta.hlsInitUri ? "init.mp4" : undefined,
    segments: videoSegments.map(({ file, duration }) => ({ file, duration })),
  });
  await writeFile(join(ctx.folder, "index.m3u8"), playlist, "utf8");
}

export async function saveDownloadSubtitle(input: {
  readonly fetchImpl: StreamReachabilityFetch;
  readonly sourceUrl: string;
  readonly folder: string;
  readonly metaPath: string;
  readonly subUrl: string;
  readonly subLabel: string;
  readonly subLanguage: string;
  readonly headers: Readonly<Record<string, string>>;
  readonly signal: AbortSignal;
  readonly resolvesLocally?: (url: string) => boolean;
}): Promise<void> {
  let converted: string | null;
  if (addonFile(input.subUrl)) {
    const file = await downloadAddonFile(input.subUrl, input.signal);
    converted = file ? new TextDecoder().decode(file.bytes) : null;
  } else {
    const fetched = await fetchDownloadText({
      fetchImpl: input.fetchImpl,
      sourceUrl: input.sourceUrl,
      url: input.subUrl,
      headers: input.headers,
      maxBytes: MAX_SUBTITLE_BYTES,
      signal: input.signal,
      resolvesLocally: input.resolvesLocally,
    });
    converted = fetched.text.trimStart().startsWith("WEBVTT")
      ? fetched.text
      : toWebVtt(fetched.text);
  }
  if (!converted) return;
  const subtitleFile = "sub-0.vtt";
  await mkdir(input.folder, { recursive: true });
  await writeFile(join(input.folder, subtitleFile), converted, "utf8");
  const existing = readDownloadMeta(input.metaPath) ?? { format: "mp4" as const };
  await writeDownloadMeta(input.metaPath, {
    ...existing,
    subtitleFile,
    subtitleLabel: input.subLabel,
    subtitleLanguage: input.subLanguage,
  });
}
