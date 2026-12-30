import { rm, writeFile } from "node:fs/promises";
import { join } from "node:path";

import type { StreamInfo } from "@/domain/types";
import { createDeadlineSignal } from "@/infra/abort/timeout-signal";
import { createPrivateTempDir } from "@/infra/fs/temp-dir";
import { streamNeedsHlsRelay } from "@/infra/player/hls-relay";
import {
  absolutizeHlsManifest,
  fetchGuardedStreamTarget,
  isHlsMasterPlaylist,
  isHlsPlaylistUrl,
  limitHlsMasterQuality,
  parseFirstHlsMediaSegmentPath,
  parseHighestBandwidthHlsVariantPath,
  quickStartHlsMaster,
  resolveHlsPlaylistUrl,
  shouldMaterializeHlsManifest,
  takeVerifiedPlaylists,
  type PlaylistPreference,
} from "@kunai/providers";

export type MaterializedHlsManifest = {
  readonly stream: StreamInfo;
  readonly cleanup: () => Promise<void>;
};

const HLS_FETCH_TIMEOUT_MS = 30_000;
/** A slower answer than this costs more than the shorter playlist saves. */
const QUICK_START_CHECK_TIMEOUT_MS = 5_000;
/** Manifests are kilobytes; a body past this is a hostile or broken endpoint. */
const MAX_MANIFEST_BYTES = 2 * 1024 * 1024;

export {
  absolutizeHlsManifest,
  isHlsPlaylistUrl,
  manifestUsesHostRootSegmentPaths,
  shouldMaterializeHlsManifest,
} from "@kunai/providers";

/**
 * Why materialization was skipped. Materializing is an optimization (rewrite
 * host-root segment paths so ffmpeg/mpv parses large playlists, drop the
 * qualities and languages ffmpeg would open before the first frame, and save
 * mpv a second download of a list already in hand). Transport
 * failures fall through because mpv may negotiate them differently, while a
 * terminal HTTP response is surfaced to the player boundary so it can reject a
 * known-dead URL before opening a black player window.
 */
export type HlsMaterializeSkipReason =
  | "not-hls"
  | "relay-owned"
  | "fetch-failed"
  | "http-error"
  | "blocked-target"
  | "not-needed";

export function isTerminalHlsHttpStatus(status: number | undefined): boolean {
  return status === 401 || status === 403 || status === 404 || status === 410;
}

export async function materializeHlsManifestForPlayback(
  stream: StreamInfo,
  onSkipped?: (reason: HlsMaterializeSkipReason, detail?: string, httpStatus?: number) => void,
  callerSignal?: AbortSignal,
  preference?: PlaylistPreference,
): Promise<MaterializedHlsManifest | null> {
  const manifestUrl = stream.url;
  if (!manifestUrl?.startsWith("http") || !isHlsStream(stream)) {
    onSkipped?.("not-hls");
    return null;
  }
  // Fingerprint-blocked CDNs must stay remote so the HLS relay can proxy segments.
  if (streamNeedsHlsRelay(manifestUrl)) {
    onSkipped?.("relay-owned");
    return null;
  }

  const headers = stream.headers ?? {};
  const result = stream.providerResolveResult;
  const selected = result?.streams.find((s) => s.id === result.selectedStreamId);
  const verified = takeVerifiedPlaylists(selected, manifestUrl, headers);
  const manifest =
    verified?.playlist ?? (await fetchManifest(manifestUrl, headers, callerSignal, onSkipped));
  if (!manifest || callerSignal?.aborted) return null;
  const manifestBaseUrl = manifest.finalUrl;
  const manifestText = limitHlsMasterQuality(manifest.text, preference?.quality);

  const quickStart = await checkedQuickStart(
    manifestText,
    manifestBaseUrl,
    headers,
    preference,
    callerSignal,
    verified?.variant,
  );
  // Single-variant VOD masters with no separate #EXT-X-MEDIA renditions can
  // also hand mpv the already-verified media playlist directly, saving mpv a
  // second playlist roundtrip before segment 0.
  const inlinedSingleVariant =
    !quickStart &&
    isHlsMasterPlaylist(manifestText) &&
    verified?.variant &&
    !hasAddressedMediaRendition(manifestText) &&
    verified.variant.playlist.text.includes("#EXT-X-ENDLIST") &&
    parseFirstHlsMediaSegmentPath(verified.variant.playlist.text) !== null &&
    matchesExpectedVariant(manifestText, manifestBaseUrl, verified.variant.url)
      ? verified.variant.playlist
      : null;

  if (
    !quickStart &&
    !inlinedSingleVariant &&
    !isCompletePlaylist(manifestText) &&
    !shouldMaterializeHlsManifest(manifestUrl, manifestText)
  ) {
    onSkipped?.("not-needed");
    return null;
  }

  const dir = await createPrivateTempDir("hls");
  const playlistPath = join(dir, "playlist.m3u8");
  const target = inlinedSingleVariant ??
    quickStart ?? { text: manifestText, finalUrl: manifestBaseUrl };
  const absolutized = absolutizeHlsManifest(target.text, target.finalUrl);
  // Signed CDN URLs land in this file — keep it owner-only like the mpv IPC
  // socket dir, not world-readable in a shared tmp.
  await writeFile(playlistPath, absolutized, { encoding: "utf8", mode: 0o600 });

  return {
    stream: {
      ...stream,
      url: playlistPath,
    },
    cleanup: async () => {
      await rm(dir, { recursive: true, force: true });
    },
  };
}

async function fetchManifest(
  manifestUrl: string,
  headers: Record<string, string>,
  callerSignal: AbortSignal | undefined,
  onSkipped?: (reason: HlsMaterializeSkipReason, detail?: string, httpStatus?: number) => void,
) {
  // A user abort must cancel the fetch, not wait out the deadline.
  const deadline = createDeadlineSignal(callerSignal, HLS_FETCH_TIMEOUT_MS);
  // References resolve against where the playlist was finally served from: a
  // redirect to another host or path changes what every relative URI means.
  let manifestBaseUrl = manifestUrl;
  try {
    const outcome = await fetchGuardedStreamTarget({
      fetchImpl: fetch,
      url: manifestUrl,
      init: {
        headers: {
          accept: "*/*",
          ...headers,
        },
      },
      signal: deadline.signal,
    });
    if (outcome.kind === "blocked") {
      // A private or non-http target is terminal, not a skip — letting mpv
      // take the direct URL would fetch the very address the guard rejected.
      onSkipped?.("blocked-target", outcome.reason);
      return null;
    }
    if (outcome.kind === "timeout") {
      onSkipped?.("fetch-failed", "manifest fetch aborted");
      return null;
    }
    const response = outcome.response;
    manifestBaseUrl = outcome.finalUrl;
    if (!response.ok) {
      await response.body?.cancel().catch(() => undefined);
      onSkipped?.("http-error", `HTTP ${response.status}`, response.status);
      return null;
    }
    // The deadline stays armed through the body read — headers arriving fast
    // must not disarm it against a body that drips forever.
    const body = await readBodyCapped(response);
    if (body === null) {
      onSkipped?.("fetch-failed", `manifest body exceeds ${MAX_MANIFEST_BYTES} bytes`);
      return null;
    }
    return { text: body, finalUrl: manifestBaseUrl };
  } catch (error: unknown) {
    // Connection reset / TLS rejection / timeout mid-body: the CDN likely
    // blocks Bun's fetch fingerprint the same way those CDNs block mpv. mpv
    // may still negotiate it directly, so fall through rather than failing
    // playback.
    onSkipped?.("fetch-failed", error instanceof Error ? error.message : String(error));
    return null;
  } finally {
    deadline.release();
  }
}

/** A list that will not change, so mpv need not download it a second time. */
function isCompletePlaylist(manifestText: string): boolean {
  return (
    manifestText.trimStart().startsWith("#EXTM3U") &&
    (manifestText.includes("#EXT-X-ENDLIST") || isHlsMasterPlaylist(manifestText))
  );
}

/** Many sources serve playlists from addresses with no `.m3u8`, and say so. */
function isHlsStream(stream: StreamInfo): boolean {
  return (
    isHlsPlaylistUrl(stream.url) ||
    stream.providerResolveResult?.streams.some(
      (candidate) => candidate.url === stream.url && candidate.protocol === "hls",
    ) === true
  );
}

function hasAddressedMediaRendition(manifestText: string): boolean {
  return manifestText
    .split(/\r?\n/)
    .some((line) => line.trimStart().startsWith("#EXT-X-MEDIA:") && /\bURI="[^"]+"/i.test(line));
}

function matchesExpectedVariant(
  manifestText: string,
  manifestBaseUrl: string,
  verifiedVariantUrl: string,
): boolean {
  const variantPath = parseHighestBandwidthHlsVariantPath(manifestText);
  return (
    variantPath !== null &&
    resolveHlsPlaylistUrl(manifestBaseUrl, variantPath) === verifiedVariantUrl
  );
}

async function checkedQuickStart(
  manifestText: string,
  manifestBaseUrl: string,
  headers: Record<string, string>,
  preference: PlaylistPreference | undefined,
  callerSignal: AbortSignal | undefined,
  verifiedVariant?: {
    readonly url: string;
    readonly playlist: { readonly text: string; readonly finalUrl: string };
  },
): Promise<{ readonly text: string; readonly finalUrl: string } | null> {
  const master = quickStartHlsMaster(manifestText, preference);
  if (!master) return null;
  const variantUrl = resolveHlsPlaylistUrl(manifestBaseUrl, master.variantUri);
  const pick = (variant: { readonly text: string; readonly finalUrl: string }) => {
    if (!variant.text.includes("#EXT-X-ENDLIST")) return null;
    if (!hasAddressedMediaRendition(master.text) && parseFirstHlsMediaSegmentPath(variant.text)) {
      return variant;
    }
    return { text: master.text, finalUrl: manifestBaseUrl };
  };
  if (verifiedVariant?.url === variantUrl) return pick(verifiedVariant.playlist);
  const deadline = createDeadlineSignal(callerSignal, QUICK_START_CHECK_TIMEOUT_MS);
  try {
    const outcome = await fetchGuardedStreamTarget({
      fetchImpl: fetch,
      url: variantUrl,
      init: { headers: { accept: "*/*", ...headers } },
      signal: deadline.signal,
    });
    if (outcome.kind !== "response") return null;
    if (!outcome.response.ok) {
      await outcome.response.body?.cancel().catch(() => undefined);
      return null;
    }
    const text = await readBodyCapped(outcome.response);
    return text === null ? null : pick({ text, finalUrl: outcome.finalUrl });
  } catch {
    return null;
  } finally {
    deadline.release();
  }
}

async function readBodyCapped(response: Response): Promise<string | null> {
  const body = response.body;
  if (!body) return null;
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let received = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      received += value.byteLength;
      if (received > MAX_MANIFEST_BYTES) {
        await reader.cancel();
        return null;
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const bytes = new Uint8Array(received);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(bytes);
}
