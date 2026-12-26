export {
  isDirectMediaPrefix,
  runStreamHealthCheck as checkStreamHealthDetailed,
  shouldAbortPlaybackForPreflight,
  STREAM_HEALTH_DEFAULTS,
  type StreamHealthPhase,
  type StreamReachabilityFetch as StreamHealthFetch,
  type StreamReachabilityProbeResult as StreamPreflightResult,
} from "@kunai/providers";

import type { StreamInfo } from "@/domain/types";
import {
  isStreamReachableForResolve,
  isStremioAddonProviderId,
  runStreamHealthCheck,
  STREAM_HEALTH_DEFAULTS,
  type StreamReachabilityFetch,
  type StreamReachabilityProbeResult,
} from "@kunai/providers";

/**
 * True when the stream came from a user-added Stremio addon provider. Infra
 * callers use this instead of re-deriving the provider-id prefix so the strict
 * direct-media rules apply at exactly one decision point.
 */
export function isStremioPlayback(stream: Pick<StreamInfo, "providerResolveResult">): boolean {
  return isStremioAddonProviderId(stream.providerResolveResult?.providerId ?? "");
}

/** Last-chance playback handoff check. Lenient on timeout so mpv can still try. */
export async function checkStreamPreflight(
  url: string,
  headers?: Record<string, string>,
  timeoutMs: number = STREAM_HEALTH_DEFAULTS.preflightTimeoutMs,
  options: {
    readonly cachedAt?: number | null;
    readonly streamReachabilityVerified?: boolean;
    readonly requiresYtdl?: boolean;
    /** Strict addon media proof: guarded direct files and verified HLS only. */
    readonly requireVerifiedMedia?: boolean;
    readonly signal?: AbortSignal;
    readonly fetchImpl?: StreamReachabilityFetch;
    readonly resolveAddresses?: (host: string) => Promise<readonly string[]>;
  } = {},
): Promise<StreamReachabilityProbeResult> {
  const result = await runStreamHealthCheck({
    phase: "playback-preflight",
    url,
    headers,
    cachedAt: options.cachedAt,
    streamReachabilityVerified: options.streamReachabilityVerified,
    requiresYtdl: options.requiresYtdl,
    requireVerifiedMedia: options.requireVerifiedMedia,
    timeoutMs,
    signal: options.signal,
    fetchImpl: options.fetchImpl,
    resolveAddresses: options.resolveAddresses,
  });
  return result.probe ?? { status: "reachable" };
}

const STILL_ANSWERS_TIMEOUT_MS = 3_000;

/**
 * Whether a stream that stopped on its own is still being served. Only a clear
 * refusal says no: a slow or odd answer must not reopen what the user stopped.
 */
export async function streamStillAnswers(stream: {
  readonly url: string;
  readonly headers: Record<string, string>;
}): Promise<boolean> {
  return isStreamReachableForResolve(
    await checkStreamPreflight(stream.url, stream.headers, STILL_ANSWERS_TIMEOUT_MS),
  );
}

/**
 * Strict preflight for a Stremio addon stream: a fresh guarded request that
 * passes only on positive media evidence (direct file bytes or a verified HLS
 * segment) with every redirect and playlist hop checked by the guard.
 */
export async function checkStremioPlaybackPreflight(
  stream: { readonly url: string; readonly headers?: Record<string, string> },
  signal?: AbortSignal,
  options?: {
    readonly fetchImpl?: StreamReachabilityFetch;
    readonly resolveAddresses?: (host: string) => Promise<readonly string[]>;
  },
): Promise<StreamReachabilityProbeResult> {
  const result = await runStreamHealthCheck({
    phase: "playback-preflight",
    url: stream.url,
    headers: stream.headers,
    requireVerifiedMedia: true,
    signal,
    fetchImpl: options?.fetchImpl,
    resolveAddresses: options?.resolveAddresses,
  });
  return result.probe ?? { status: "reachable" };
}
