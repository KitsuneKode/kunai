import {
  ProviderHttpError,
  type ProviderFailure,
  type ProviderFetchPort,
  type ProviderId,
  type ProviderResolveInput,
  type ProviderResolveResult,
  type ProviderTraceEvent,
  type ResolveErrorCode,
  type StreamCandidate,
} from "@kunai/types";

import { ProviderResolveAbortError, ProviderResolveFailureError } from "./resolver";

export type ProviderFetchPortFactory = (providerId: ProviderId) => ProviderFetchPort | undefined;

export function resolveFetchPort(
  fetchPort: ProviderFetchPort | ProviderFetchPortFactory | undefined,
  providerId: ProviderId,
): ProviderFetchPort | undefined {
  if (!fetchPort) return undefined;
  return typeof fetchPort === "function" ? fetchPort(providerId) : fetchPort;
}

export function sleepWithAbort(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) throw new ProviderResolveAbortError();
  return new Promise<void>((resolve, reject) => {
    const onAbort = () => {
      clearTimeout(timer);
      reject(new ProviderResolveAbortError());
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

export function createTimeoutResolveResult({
  input,
  providerId,
  startedAt,
  endedAt,
  events,
  failure,
}: {
  readonly input: ProviderResolveInput;
  readonly providerId: ProviderId;
  readonly startedAt: string;
  readonly endedAt: string;
  readonly events: readonly ProviderTraceEvent[];
  readonly failure: ProviderFailure;
}): ProviderResolveResult {
  return {
    status: "exhausted",
    providerId,
    streams: [],
    subtitles: [],
    sources: [],
    variants: [],
    trace: {
      id: `trace:${providerId}:timeout:${Date.parse(startedAt) || 0}`,
      startedAt,
      endedAt,
      title: input.title,
      episode: input.episode,
      selectedProviderId: providerId,
      cacheHit: false,
      runtime: input.allowedRuntimes[0],
      steps: [],
      events,
      failures: [failure],
    },
    failures: [failure],
    healthDelta: {
      providerId,
      outcome: "timeout",
      resolveMs: elapsedMs(startedAt, endedAt),
      at: endedAt,
    },
  };
}

/** Errors from the engine's own attempt timer, as opposed to a provider's inner timeouts. */
const attemptTimeoutErrors = new WeakSet<ProviderResolveFailureError>();

export function createAttemptTimeoutError(
  input: ProviderResolveInput,
  providerId: ProviderId,
  startedAt: string,
  at: string,
  events: readonly ProviderTraceEvent[],
  timeoutMs: number,
): ProviderResolveFailureError {
  const failure: ProviderFailure = {
    providerId,
    code: "timeout",
    message: `Provider did not return a stream within ${Math.round(timeoutMs / 1000)}s`,
    retryable: true,
    at,
  };
  const error = new ProviderResolveFailureError(
    failure,
    createTimeoutResolveResult({ input, providerId, startedAt, endedAt: at, events, failure }),
  );
  attemptTimeoutErrors.add(error);
  return error;
}

/** True only when the attempt ran its full window, so a retry would cost another one. */
export function isAttemptTimeoutError(error: ProviderResolveFailureError | null): boolean {
  return error !== null && attemptTimeoutErrors.has(error);
}

export function withAttemptResolveMs(
  result: ProviderResolveResult,
  durationMs: number,
): ProviderResolveResult {
  if (!result.healthDelta || result.healthDelta.resolveMs !== undefined) return result;
  return { ...result, healthDelta: { ...result.healthDelta, resolveMs: durationMs } };
}

function readProviderHttpError(error: Error): {
  readonly code: ResolveErrorCode;
  readonly retryable: boolean;
  readonly message: string;
} | null {
  if (error instanceof ProviderHttpError) return error;
  // A source pack carries its own copy of @kunai/types, so recognize the class
  // shape structurally across bundle boundaries.
  if (
    error.name === "ProviderHttpError" &&
    "code" in error &&
    typeof error.code === "string" &&
    "retryable" in error &&
    typeof error.retryable === "boolean"
  ) {
    return {
      // SAFETY: only ProviderHttpError carries this name, and its code is a ResolveErrorCode.
      code: error.code as ResolveErrorCode,
      retryable: error.retryable,
      message: error.message,
    };
  }
  return null;
}

export function failureFromResolveError(
  error: unknown,
  providerId: ProviderId,
  at: string,
): ProviderFailure {
  if (error instanceof ProviderResolveFailureError) return error.failure;
  const httpError = error instanceof Error ? readProviderHttpError(error) : null;
  if (httpError) {
    return {
      providerId,
      code: httpError.code,
      message: httpError.message,
      retryable: httpError.retryable,
      at,
    };
  }
  return {
    providerId,
    code: "unknown",
    message: error instanceof Error ? error.message : String(error),
    retryable: true,
    at,
  };
}

export function elapsedMs(startedAt: string, finishedAt: string): number {
  const started = Date.parse(startedAt);
  const finished = Date.parse(finishedAt);
  if (!Number.isFinite(started) || !Number.isFinite(finished)) return 0;
  return Math.max(0, finished - started);
}

/** Only explicit conflicts count. Missing track metadata is common on HLS. */
export function conflictsWithLanguage(
  input: ProviderResolveInput,
  stream: StreamCandidate,
): boolean {
  const presentation = input.preferredPresentation;
  if (
    presentation &&
    presentation !== "raw" &&
    stream.presentation &&
    stream.presentation !== presentation
  )
    return true;
  const audio = input.preferredAudioLanguage;
  const languages = stream.audioLanguages;
  if (
    audio &&
    audio !== "original" &&
    audio !== "dub" &&
    languages?.length &&
    !languages.some((language) => language.toLowerCase() === audio.toLowerCase())
  )
    return true;
  return Boolean(
    input.preferredSubtitleLanguage &&
    stream.hardSubLanguage &&
    stream.hardSubLanguage.toLowerCase() !== input.preferredSubtitleLanguage.toLowerCase(),
  );
}
