const DEFAULT_BASE_DELAY_MS = 2_000;
const DEFAULT_MAX_DELAY_MS = 60_000;

export type YoutubeRateLimitBackoffOptions = {
  readonly baseDelayMs?: number;
  readonly maxDelayMs?: number;
  readonly now?: () => number;
  readonly sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
};

export type YoutubeRateLimitBackoff = {
  /** Record an HTTP 429 / rate-limit failure and return the next backoff delay in ms. */
  readonly recordRateLimit: () => number;
  /** Reset consecutive rate-limit state after a healthy response. */
  readonly recordSuccess: () => void;
  /** Remaining cooldown in ms (0 when ready). */
  readonly remainingMs: () => number;
  /** Wait for any active cooldown before issuing another YouTube request. */
  readonly waitIfNeeded: (signal?: AbortSignal) => Promise<void>;
};

function abortError(signal: AbortSignal): Error {
  return signal.reason instanceof Error
    ? signal.reason
    : new DOMException("The operation was aborted.", "AbortError");
}

function defaultAbortableSleep(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  if (signal?.aborted) return Promise.reject(abortError(signal));
  return new Promise<void>((resolve, reject) => {
    const onAbort = () => {
      clearTimeout(timer);
      reject(
        signal ? abortError(signal) : new DOMException("The operation was aborted.", "AbortError"),
      );
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

/**
 * Exponential backoff shared across YouTube metadata lookups so HTTP 429
 * responses wait longer each time (2s -> 4s -> 8s -> ... -> 60s) instead of
 * hammering YouTube again immediately.
 */
export function createYoutubeRateLimitBackoff(
  options: YoutubeRateLimitBackoffOptions = {},
): YoutubeRateLimitBackoff {
  const baseDelayMs = Math.max(1, options.baseDelayMs ?? DEFAULT_BASE_DELAY_MS);
  const maxDelayMs = Math.max(baseDelayMs, options.maxDelayMs ?? DEFAULT_MAX_DELAY_MS);
  const now = options.now ?? Date.now;
  const sleep = options.sleep ?? defaultAbortableSleep;

  let streak = 0;
  let blockedUntilMs = 0;

  function remainingMs(): number {
    return Math.max(0, blockedUntilMs - now());
  }

  return {
    recordRateLimit() {
      streak += 1;
      const delayMs = Math.min(maxDelayMs, baseDelayMs * 2 ** (streak - 1));
      blockedUntilMs = Math.max(blockedUntilMs, now() + delayMs);
      return delayMs;
    },
    recordSuccess() {
      streak = 0;
      blockedUntilMs = 0;
    },
    remainingMs,
    async waitIfNeeded(signal?: AbortSignal) {
      if (signal?.aborted) throw abortError(signal);
      // Another lookup may be turned away meanwhile, which makes the wait longer.
      for (let waitMs = remainingMs(); waitMs > 0; waitMs = remainingMs()) {
        await sleep(waitMs, signal);
      }
    },
  };
}
