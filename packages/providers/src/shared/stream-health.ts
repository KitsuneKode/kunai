import { isYoutubeWatchUrl } from "../youtube/ids";
import { isHlsPlaylistUrl } from "./hls-manifest";
import type { ReadPlaylist, VerifiedPlaylists } from "./playlists-just-read";
import {
  isStreamReachableForPlaybackPreflight,
  isStreamReachableForResolve,
  probeStreamReachability,
  type StreamReachabilityFetch,
  type StreamReachabilityProbeResult,
} from "./stream-reachability";

export type StreamHealthPhase = "resolve-gate" | "cache-revalidate" | "playback-preflight";

export type StreamHealthStrategy =
  | "none"
  | "hls-manifest-get"
  | "head-then-range"
  | "range-direct-media";

export type StreamHealthSkipReason = "provider-attested" | "fresh-cache";

export type StreamHealthPolicyReason =
  | "no-cache"
  | "fresh"
  | "forced-hls"
  | "forced-direct"
  | "stale-hls"
  | "stale-direct"
  | "provider-attested";

export const STREAM_HEALTH_DEFAULTS = {
  staleAfterMs: 60_000,
  playbackTrustMs: 5 * 60 * 1000,
  /**
   * One budget for every provider resolve gate.
   *
   * An HLS gate is three sequential round trips (master, variant, segment),
   * measured at 2.1-2.9s against a live dead mirror. A cut-short probe reports
   * `timeout`, which `isStreamReachableForResolve` treats as "not proven dead"
   * — so a budget that cannot reach a verdict does not fail loudly, it passes
   * dead streams intermittently. Videasy used to carry its own tighter 2.5s
   * copy; per-provider budgets are how that drifts back.
   */
  resolveGateTimeoutMs: 6_000,
  preflightTimeoutMs: 3_000,
} as const;

export type StreamHealthPlan = {
  readonly shouldProbe: boolean;
  readonly skipReason?: StreamHealthSkipReason;
  readonly strategy: StreamHealthStrategy;
  readonly policyReason: StreamHealthPolicyReason;
  readonly timeoutMs: number;
  readonly ageMs?: number;
};

export type StreamHealthCheckInput = {
  readonly phase: StreamHealthPhase;
  readonly url: string;
  readonly headers?: Record<string, string>;
  readonly cachedAt?: number | null;
  readonly streamReachabilityVerified?: boolean;
  readonly force?: boolean;
  readonly fetchImpl?: StreamReachabilityFetch;
  readonly resolvesLocally?: (url: string) => boolean;
  readonly resolveAddresses?: (host: string) => Promise<readonly string[]>;
  readonly timeoutMs?: number;
  readonly signal?: AbortSignal;
  readonly now?: number;
  readonly staleAfterMs?: number;
  readonly playbackTrustMs?: number;
  readonly requiresYtdl?: boolean;
  /** Strict addon media proof: guarded direct files and verified HLS only. */
  readonly requireVerifiedMedia?: boolean;
  readonly minimumVodSeconds?: number;
  /** This address's playlist, when it was read a moment ago. */
  readonly playlist?: ReadPlaylist;
  /** Called with the playlists actually verified when an HLS probe succeeds. */
  readonly onPlaylistsRead?: (read: VerifiedPlaylists) => void;
  readonly expectHls?: boolean;
  readonly sampleClock?: () => number;
};

export type StreamHealthResult = {
  readonly healthy: boolean;
  readonly probed: boolean;
  readonly strategy: StreamHealthStrategy;
  readonly policyReason: StreamHealthPolicyReason;
  readonly skipReason?: StreamHealthSkipReason;
  readonly ageMs?: number;
  readonly probe?: StreamReachabilityProbeResult;
};

type PlanContext = {
  readonly now: number;
  readonly ageMs?: number;
  readonly staleAfterMs: number;
  readonly playbackTrustMs: number;
  readonly timeoutMs: number;
  readonly strategy: Exclude<StreamHealthStrategy, "none">;
};

export function planStreamHealth(input: StreamHealthCheckInput): StreamHealthPlan {
  const now = input.now ?? Date.now();
  const ageMs = resolveAgeMs(input.cachedAt, now);
  const context: PlanContext = {
    now,
    ageMs,
    staleAfterMs: input.staleAfterMs ?? STREAM_HEALTH_DEFAULTS.staleAfterMs,
    playbackTrustMs: input.playbackTrustMs ?? STREAM_HEALTH_DEFAULTS.playbackTrustMs,
    timeoutMs:
      input.timeoutMs ??
      (input.phase === "playback-preflight"
        ? STREAM_HEALTH_DEFAULTS.preflightTimeoutMs
        : STREAM_HEALTH_DEFAULTS.resolveGateTimeoutMs),
    strategy: input.requireVerifiedMedia
      ? isHlsPlaylistUrl(input.url)
        ? "hls-manifest-get"
        : "range-direct-media"
      : input.expectHls
        ? "hls-manifest-get"
        : probeStrategyForUrl(input.url),
  };

  // A strict preflight always probes: a fresh resolve attestation covers the
  // URL it verified, not an addon's right to skip the strict media check.
  if (input.requireVerifiedMedia && input.phase === "playback-preflight") {
    return probePlan(context, "forced");
  }

  switch (input.phase) {
    case "resolve-gate":
      return planResolveGateHealth(input, context);
    case "playback-preflight":
      return planPlaybackPreflightHealth(input, context);
    case "cache-revalidate":
      return planCacheRevalidateHealth(input, context);
  }
}

export function evaluateStreamHealth(
  phase: StreamHealthPhase,
  probe: StreamReachabilityProbeResult | null,
): boolean {
  if (!probe) return true;
  return phase === "playback-preflight"
    ? isStreamReachableForPlaybackPreflight(probe)
    : isStreamReachableForResolve(probe);
}

export async function runStreamHealthCheck(
  input: StreamHealthCheckInput,
): Promise<StreamHealthResult> {
  const plan = planStreamHealth(input);
  if (!plan.shouldProbe) {
    return skippedHealthResult(plan);
  }

  let probe = await probeStreamReachability({
    url: input.url,
    headers: input.headers,
    fetchImpl: input.fetchImpl,
    resolvesLocally: input.resolvesLocally,
    resolveAddresses: input.resolveAddresses,
    requireVerifiedMedia: input.requireVerifiedMedia,
    minimumVodSeconds: input.minimumVodSeconds,
    playlist: input.playlist,
    onPlaylistsRead: input.onPlaylistsRead,
    sampleClock: input.sampleClock,
    expectHls: input.expectHls,
    timeoutMs: plan.timeoutMs,
    signal: input.signal,
  });

  if (
    input.phase === "resolve-gate" &&
    !input.sampleClock &&
    !input.signal?.aborted &&
    shouldRetryResolveGateProbe(probe)
  ) {
    probe = await probeStreamReachability({
      url: input.url,
      headers: input.headers,
      fetchImpl: input.fetchImpl,
      resolvesLocally: input.resolvesLocally,
      resolveAddresses: input.resolveAddresses,
      requireVerifiedMedia: input.requireVerifiedMedia,
      minimumVodSeconds: input.minimumVodSeconds,
      onPlaylistsRead: input.onPlaylistsRead,
      expectHls: input.expectHls,
      timeoutMs: plan.timeoutMs,
      signal: input.signal,
    });
  }

  return {
    // A strict probe answers "is there playable media", not "is the URL
    // alive" — anything short of positive evidence fails it.
    healthy: input.requireVerifiedMedia
      ? probe.status === "reachable"
      : evaluateStreamHealth(input.phase, probe),
    probed: true,
    strategy: plan.strategy,
    policyReason: plan.policyReason,
    ageMs: plan.ageMs,
    probe,
  };
}

function shouldRetryResolveGateProbe(probe: StreamReachabilityProbeResult): boolean {
  if (probe.status === "timeout") return true;
  return probe.status === "unreachable" && !probe.definitive;
}

function planResolveGateHealth(
  input: StreamHealthCheckInput,
  context: PlanContext,
): StreamHealthPlan {
  if (isYoutubeAttestedStream(input)) {
    return skipPlan(context, "provider-attested", "provider-attested");
  }
  if (input.streamReachabilityVerified === true) {
    return skipPlan(context, "provider-attested", "provider-attested");
  }
  return probePlan(context, "forced");
}

function planPlaybackPreflightHealth(
  input: StreamHealthCheckInput,
  context: PlanContext,
): StreamHealthPlan {
  if (isYoutubeAttestedStream(input)) {
    return skipPlan(context, "provider-attested", "provider-attested");
  }
  if (
    input.streamReachabilityVerified === true &&
    typeof context.ageMs === "number" &&
    context.ageMs <= context.playbackTrustMs
  ) {
    return skipPlan(context, "provider-attested", "provider-attested");
  }
  // Resolve age alone is not evidence: providers without a resolve-gate hand
  // playback URLs no code has fetched, so the trust window only applies to
  // streams a probe already verified.
  return probePlan(context, "forced");
}

function planCacheRevalidateHealth(
  input: StreamHealthCheckInput,
  context: PlanContext,
): StreamHealthPlan {
  if (isYoutubeAttestedStream(input)) {
    return skipPlan(context, "provider-attested", "provider-attested");
  }
  if (!input.url || input.cachedAt === undefined || input.cachedAt === null) {
    return {
      shouldProbe: false,
      strategy: "none",
      policyReason: "no-cache",
      timeoutMs: context.timeoutMs,
    };
  }
  if (input.force) {
    return probePlan(context, "forced");
  }
  if (
    input.streamReachabilityVerified === true &&
    typeof context.ageMs === "number" &&
    context.ageMs <= context.playbackTrustMs
  ) {
    return skipPlan(context, "provider-attested", "provider-attested");
  }
  if (typeof context.ageMs === "number" && context.ageMs <= context.staleAfterMs) {
    return skipPlan(context, "fresh-cache", "fresh");
  }
  return probePlan(context, "stale");
}

function skipPlan(
  context: PlanContext,
  skipReason: StreamHealthSkipReason,
  policyReason: StreamHealthPolicyReason,
): StreamHealthPlan {
  return {
    shouldProbe: false,
    skipReason,
    strategy: "none",
    policyReason,
    timeoutMs: context.timeoutMs,
    ageMs: context.ageMs,
  };
}

function probePlan(context: PlanContext, mode: "forced" | "stale"): StreamHealthPlan {
  const isHls = context.strategy === "hls-manifest-get";
  const policyReason: StreamHealthPolicyReason =
    mode === "forced"
      ? isHls
        ? "forced-hls"
        : "forced-direct"
      : isHls
        ? "stale-hls"
        : "stale-direct";

  return {
    shouldProbe: true,
    strategy: context.strategy,
    policyReason,
    timeoutMs: context.timeoutMs,
    ageMs: context.ageMs,
  };
}

function skippedHealthResult(plan: StreamHealthPlan): StreamHealthResult {
  return {
    healthy: true,
    probed: false,
    strategy: plan.strategy,
    policyReason: plan.policyReason,
    skipReason: plan.skipReason,
    ageMs: plan.ageMs,
  };
}

function resolveAgeMs(cachedAt: number | null | undefined, now: number): number | undefined {
  if (cachedAt === undefined || cachedAt === null) return undefined;
  return Math.max(0, now - cachedAt);
}

function probeStrategyForUrl(url: string): Exclude<StreamHealthStrategy, "none"> {
  return isHlsPlaylistUrl(url) ? "hls-manifest-get" : "head-then-range";
}

function isYoutubeAttestedStream(input: StreamHealthCheckInput): boolean {
  return input.requiresYtdl === true || isYoutubeWatchUrl(input.url);
}
