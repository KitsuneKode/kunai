import {
  createDeadlineSignal,
  fetchProbeTarget,
  probeFailureTarget,
  videoKeepsUp,
  VIDEO_SAMPLE_BYTES,
  type StreamReachabilityFetch,
} from "@kunai/core";

import {
  isDefinitiveHttpStatus,
  isDefinitiveNetworkError,
  streamUrlHost,
} from "./refusal-classification";
import { isHlsContentType, isImageDecoy } from "./segment-evidence";
import type { StreamReachabilityProbeResult } from "./stream-reachability";
import { readPrefixBytes } from "./verified-media-evidence";

export async function probeHttpStatus(
  fetchImpl: StreamReachabilityFetch,
  url: string,
  options: {
    readonly sampleClock?: () => number;
    readonly method: "HEAD" | "GET";
    readonly headers: Record<string, string>;
    readonly remainingMs: () => number;
    readonly parentSignal?: AbortSignal;
    readonly resolveNamesFor: (url: string) => boolean;
    readonly resolveAddresses?: (host: string) => Promise<readonly string[]>;
  },
): Promise<StreamReachabilityProbeResult> {
  if (options.parentSignal?.aborted) {
    return { status: "timeout" };
  }

  const started = options.sampleClock?.();
  const deadline = createDeadlineSignal(options.parentSignal, options.remainingMs());

  try {
    const outcome = await fetchProbeTarget({
      fetchImpl,
      url,
      init: {
        method: options.method,
        headers: options.headers,
        signal: deadline.signal,
      },
      remaining: options.remainingMs,
      parentSignal: options.parentSignal,
      resolveNamesFor: options.resolveNamesFor,
      resolveAddresses: options.resolveAddresses,
    });
    if (outcome.kind === "timeout") return { status: "timeout" };
    if (outcome.kind === "blocked") {
      return hostUnreachable(`blocked stream target: ${outcome.reason}`, true, outcome.url);
    }
    const response = outcome.response;
    const type = response.headers.get("content-type") ?? "";
    if (options.sampleClock && started !== undefined && response.ok && !isHlsContentType(type)) {
      const sample = await readPrefixBytes(
        response.body,
        VIDEO_SAMPLE_BYTES,
        undefined,
        deadline.signal,
      );
      if (isImageDecoy(sample)) {
        return {
          status: "unreachable",
          reason: "Direct video returned an image",
          definitive: true,
        };
      }
      if (!sample.length || /text\/html|application\/json/i.test(type)) {
        return { status: "unreachable", reason: "Missing media body", definitive: true };
      }
      return {
        status: "reachable",
        contentType: type,
        quick: videoKeepsUp(response.headers, sample.length, options.sampleClock() - started),
      };
    }
    await response.body?.cancel().catch(() => undefined);
    if (response.ok) {
      return {
        status: "reachable",
        contentType: response.headers.get("content-type") ?? undefined,
      };
    }
    if (options.method === "HEAD" && (response.status === 403 || response.status === 405)) {
      return { status: "unreachable", definitive: false, reason: `HEAD ${response.status}` };
    }
    const definitive = isDefinitiveHttpStatus(response.status);
    return {
      status: "unreachable",
      httpStatus: response.status,
      reason: `HTTP ${response.status}`,
      definitive,
    };
  } catch (error) {
    if (deadline.signal.aborted) {
      return { status: "timeout" };
    }
    const message = error instanceof Error ? error.message : String(error);
    const failed = error instanceof Error ? (probeFailureTarget(error) ?? url) : url;
    return hostUnreachable(message, isDefinitiveNetworkError(message), failed);
  } finally {
    deadline.release();
  }
}

export function hostUnreachable(
  reason: string,
  definitive: boolean,
  url: string,
): StreamReachabilityProbeResult {
  return {
    status: "unreachable",
    reason,
    definitive,
    refusalScope: "host",
    refusalHost: streamUrlHost(url),
  };
}
