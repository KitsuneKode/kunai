import { createHash } from "node:crypto";
import { mkdir, open, rm, stat, type FileHandle } from "node:fs/promises";
import { dirname } from "node:path";
import type { ReadableStreamDefaultReader as NodeStreamReader } from "node:stream/web";

export interface DownloadPolicy {
  readonly totalDeadlineMs: number;
  readonly stallDeadlineMs: number;
  readonly maxAttempts: number;
  readonly maxBytes: number;
  readonly retryBaseDelayMs: number;
}

/** Default native binary download policy (global S6). */
export const DEFAULT_BINARY_DOWNLOAD_POLICY: DownloadPolicy = {
  totalDeadlineMs: 300_000,
  stallDeadlineMs: 30_000,
  maxAttempts: 3,
  maxBytes: 256 * 1024 * 1024,
  retryBaseDelayMs: 1_000,
};

/** Checksum document policy: same deadlines/retries, 1 MiB cap. */
export const DEFAULT_CHECKSUM_DOWNLOAD_POLICY: DownloadPolicy = {
  ...DEFAULT_BINARY_DOWNLOAD_POLICY,
  maxBytes: 1024 * 1024,
};

export type FetchLike = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;

/** Bytes so far, and how many there will be when the server says. */
export type DownloadProgress = (receivedBytes: number, totalBytes: number | null) => void;

export type DownloadResult = {
  readonly path: string;
  readonly sizeBytes: number;
  readonly sha256: string;
  readonly attempts: number;
};

export type DownloadErrorCode =
  | "DOWNLOAD_HTTP"
  | "DOWNLOAD_STALL"
  | "DOWNLOAD_DEADLINE"
  | "DOWNLOAD_SIZE"
  | "DOWNLOAD_EMPTY"
  | "DOWNLOAD_INCOMPLETE"
  | "DOWNLOAD_INVALID_BODY"
  | "DOWNLOAD_ABORTED"
  | "DOWNLOAD_NETWORK";

export class DownloadError extends Error {
  readonly code: DownloadErrorCode;
  readonly status?: number;
  readonly retryable: boolean;

  constructor(
    code: DownloadErrorCode,
    message: string,
    options: { readonly status?: number; readonly retryable: boolean; readonly cause?: unknown } = {
      retryable: false,
    },
  ) {
    super(message, options.cause !== undefined ? { cause: options.cause } : undefined);
    this.name = "DownloadError";
    this.code = code;
    this.status = options.status;
    this.retryable = options.retryable;
  }
}

function isObjectLike<T>(value: T): value is T & object {
  return value !== null && value instanceof Object;
}

export function isRetryableDownloadError<T>(error: T): boolean {
  if (error instanceof DownloadError) return error.retryable;
  if (!isObjectLike(error)) return false;
  // SAFETY: error is a thrown object; code/status/retryable are validated below.
  const value = error as { code?: unknown; status?: unknown; retryable?: unknown };
  if (value.retryable === true || value.retryable === false) return value.retryable;
  if (
    value.code === "DOWNLOAD_STALL" ||
    value.code === "DOWNLOAD_NETWORK" ||
    value.code === "DOWNLOAD_INCOMPLETE"
  ) {
    return true;
  }
  if (value.code === "DOWNLOAD_DEADLINE" || value.code === "DOWNLOAD_ABORTED") return false;
  if (value.code === "DOWNLOAD_SIZE" || value.code === "DOWNLOAD_EMPTY") return false;
  if (value.code === "DOWNLOAD_INVALID_BODY") return false;
  if (value.code === "DOWNLOAD_HTTP" && Number.isFinite(value.status)) {
    // SAFETY: Number.isFinite has already rejected every non-number status.
    return isRetryableHttpStatus(value.status as number);
  }
  return false;
}

function isRetryableHttpStatus(status: number): boolean {
  return status === 408 || status === 429 || status >= 500;
}

function isAbortError<T>(error: T): boolean {
  if (!isObjectLike(error)) return false;
  // SAFETY: error is a thrown object; name/code are read for the abort probe.
  const value = error as { name?: unknown; code?: unknown };
  return value.name === "AbortError" || value.code === "ABORT_ERR";
}

function mergePolicy(policy?: DownloadPolicy): DownloadPolicy {
  return { ...DEFAULT_BINARY_DOWNLOAD_POLICY, ...policy };
}

type DeadlineSignal = { readonly signal: AbortSignal; readonly clear: () => void };
type StallWatch = { readonly reset: () => void; readonly clear: () => void };
type AbortSignalWithAny = typeof AbortSignal & {
  any?: (input: readonly AbortSignal[]) => AbortSignal;
};

function remainingMs(deadlineAt: number): number {
  return Math.max(0, deadlineAt - Date.now());
}

function createDeadlineSignal(ms: number): DeadlineSignal {
  const controller = new AbortController();
  if (ms <= 0) {
    controller.abort(
      new DownloadError("DOWNLOAD_DEADLINE", "Download total deadline exceeded", {
        retryable: false,
      }),
    );
    return { signal: controller.signal, clear: () => {} };
  }
  const timer = setTimeout(() => {
    controller.abort(
      new DownloadError("DOWNLOAD_DEADLINE", "Download total deadline exceeded", {
        retryable: false,
      }),
    );
  }, ms);
  timer.unref?.();
  return {
    signal: controller.signal,
    clear: () => clearTimeout(timer),
  };
}

function createStallWatch(stallDeadlineMs: number, onStall: () => void): StallWatch {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const clear = () => {
    if (timer !== undefined) {
      clearTimeout(timer);
      timer = undefined;
    }
  };
  const reset = () => {
    clear();
    timer = setTimeout(onStall, stallDeadlineMs);
    timer.unref?.();
  };
  return { reset, clear };
}

function linkSignals(signals: readonly AbortSignal[]): AbortSignal {
  // SAFETY: AbortSignal.any is newer than the ambient lib types; the runtime
  // check below confirms availability before calling.
  const any = (AbortSignal as AbortSignalWithAny).any;
  if (any !== undefined) {
    return any(signals);
  }
  const controller = new AbortController();
  for (const signal of signals) {
    if (signal.aborted) {
      controller.abort(signal.reason);
      return controller.signal;
    }
    signal.addEventListener(
      "abort",
      () => {
        if (!controller.signal.aborted) controller.abort(signal.reason);
      },
      { once: true },
    );
  }
  return controller.signal;
}

/**
 * How long cleanup will wait for a cancelled reader before moving on.
 *
 * `ReadableStreamDefaultReader.cancel()` resolves only once the underlying
 * source acknowledges it, and a source that has stopped producing may never do
 * so — which is exactly the situation on the stall path. Awaiting it unbounded
 * meant the stall deadline fired, cleanup began, and the download then hung
 * forever on the cancel itself: the one failure the deadline exists to bound
 * became unbounded. Cancel is best-effort cleanup and the error is already in
 * hand, so give it a moment and continue regardless.
 */
const READER_CANCEL_GRACE_MS = 250;

async function cancelReaderBounded(reader: { cancel: () => Promise<void> }): Promise<void> {
  const deadline = Promise.withResolvers<void>();
  const timer = setTimeout(deadline.resolve, READER_CANCEL_GRACE_MS);
  try {
    await Promise.race([reader.cancel().catch(() => {}), deadline.promise]);
  } finally {
    clearTimeout(timer);
  }
}

function abortReason(signal: AbortSignal): Error {
  if (signal.reason instanceof Error) return signal.reason;
  return new DownloadError("DOWNLOAD_ABORTED", "Download aborted", { retryable: false });
}

async function readChunkOrAbort(
  reader: Pick<NodeStreamReader<Uint8Array>, "read">,
  signal: AbortSignal,
) {
  if (signal.aborted) throw abortReason(signal);
  const aborted = Promise.withResolvers<never>();
  const onAbort = () => aborted.reject(abortReason(signal));
  signal.addEventListener("abort", onAbort, { once: true });
  try {
    return await Promise.race([reader.read(), aborted.promise]);
  } finally {
    // A successful read must release its abort closure and race result too.
    signal.removeEventListener("abort", onAbort);
  }
}

async function cleanupPartial(path: string): Promise<void> {
  await rm(path, { force: true }).catch(() => {});
}

/**
 * Writer that accepts a slice of `chunk` and returns how many bytes were written.
 * Used so unit tests can simulate short writes from FileHandle.write.
 */
export type ChunkWriter = (chunk: Uint8Array, offset: number, length: number) => Promise<number>;

/**
 * Loop until every byte is accepted. FileHandle.write may short-write; hashing
 * the network buffer then trusting a partial disk flush would activate a
 * truncated binary — callers must also assert on-disk size after close.
 */
export async function writeAllBytes(write: ChunkWriter, bytes: Uint8Array): Promise<void> {
  let offset = 0;
  while (offset < bytes.byteLength) {
    const bytesWritten = await write(bytes, offset, bytes.byteLength - offset);
    if (bytesWritten <= 0) {
      throw new DownloadError(
        "DOWNLOAD_INCOMPLETE",
        "Disk write returned zero bytes before buffer was fully flushed",
        { retryable: true },
      );
    }
    offset += bytesWritten;
  }
}

async function streamResponseToFile(input: {
  readonly response: Response;
  readonly destinationPath: string;
  readonly maxBytes: number;
  readonly stallDeadlineMs: number;
  readonly signal: AbortSignal;
  readonly onProgress?: DownloadProgress;
}): Promise<{ readonly sizeBytes: number; readonly sha256: string }> {
  const contentLength = input.response.headers.get("content-length");
  let totalBytes: number | null = null;
  if (contentLength !== null) {
    const declared = Number(contentLength);
    if (Number.isFinite(declared) && declared > 0) totalBytes = declared;
    if (Number.isFinite(declared) && declared > input.maxBytes) {
      throw new DownloadError(
        "DOWNLOAD_SIZE",
        `Content-Length ${declared} exceeds size limit of ${input.maxBytes} bytes`,
        { retryable: false },
      );
    }
  }

  if (!input.response.body) {
    throw new DownloadError("DOWNLOAD_INVALID_BODY", "Response body is missing", {
      retryable: false,
    });
  }

  await mkdir(dirname(input.destinationPath), { recursive: true });
  await cleanupPartial(input.destinationPath);

  const hash = createHash("sha256");
  let sizeBytes = 0;
  let stalled = false;
  const reader = input.response.body.getReader();
  const stallController = new AbortController();
  const stall = createStallWatch(input.stallDeadlineMs, () => {
    stalled = true;
    stallController.abort(
      new DownloadError(
        "DOWNLOAD_STALL",
        "Download stalled: no data received within stall deadline",
        { retryable: true },
      ),
    );
  });

  const combined = linkSignals([input.signal, stallController.signal]);
  let handle: FileHandle | undefined;

  try {
    const fileHandle = await open(input.destinationPath, "w");
    handle = fileHandle;
    while (true) {
      // Only network reads consume the stall budget. Local open/write latency
      // remains subject to the overall deadline, not a response inactivity timer.
      stall.reset();
      let readResult;
      try {
        readResult = await readChunkOrAbort(reader, combined);
      } finally {
        stall.clear();
      }
      if (readResult.done) break;

      const bytes = readResult.value;
      sizeBytes += bytes.byteLength;
      if (sizeBytes > input.maxBytes) {
        throw new DownloadError(
          "DOWNLOAD_SIZE",
          `Downloaded size exceeded limit of ${input.maxBytes} bytes`,
          { retryable: false },
        );
      }
      hash.update(bytes);
      await writeAllBytes(async (chunk, offset, length) => {
        const result = await fileHandle.write(chunk, offset, length);
        return result.bytesWritten;
      }, bytes);
      input.onProgress?.(sizeBytes, totalBytes);
    }
  } catch (error) {
    await cancelReaderBounded(reader);
    await handle?.close().catch(() => {});
    await cleanupPartial(input.destinationPath);
    stall.clear();

    if (stalled || (error instanceof DownloadError && error.code === "DOWNLOAD_STALL")) {
      throw new DownloadError(
        "DOWNLOAD_STALL",
        "Download stalled: no data received within stall deadline",
        { retryable: true, cause: error },
      );
    }
    if (error instanceof DownloadError) throw error;
    if (isAbortError(error) || combined.aborted) {
      const reason = combined.reason;
      if (reason instanceof DownloadError) throw reason;
      throw new DownloadError("DOWNLOAD_ABORTED", "Download aborted", {
        retryable: false,
        cause: error,
      });
    }
    throw new DownloadError(
      "DOWNLOAD_NETWORK",
      error instanceof Error ? error.message : "Download stream failed",
      { retryable: true, cause: error },
    );
  } finally {
    stall.clear();
    await handle?.close().catch(() => {});
    reader.releaseLock();
  }

  if (sizeBytes === 0) {
    await cleanupPartial(input.destinationPath);
    throw new DownloadError("DOWNLOAD_EMPTY", "Downloaded zero bytes", { retryable: false });
  }

  // Defense in depth: never trust the in-memory hash unless the on-disk size
  // matches what we streamed (guards against any missed short-write path).
  const onDisk = await stat(input.destinationPath);
  if (onDisk.size !== sizeBytes) {
    await cleanupPartial(input.destinationPath);
    throw new DownloadError(
      "DOWNLOAD_INCOMPLETE",
      `On-disk size ${onDisk.size} does not match streamed size ${sizeBytes}`,
      { retryable: true },
    );
  }

  return { sizeBytes, sha256: hash.digest("hex") };
}

async function attemptDownload(input: {
  readonly url: string;
  readonly destinationPath: string;
  readonly fetchImpl: FetchLike;
  readonly policy: DownloadPolicy;
  readonly signal: AbortSignal;
  readonly deadlineAt: number;
  readonly onProgress?: DownloadProgress;
}): Promise<{ readonly sizeBytes: number; readonly sha256: string }> {
  const remaining = remainingMs(input.deadlineAt);
  if (remaining <= 0 || input.signal.aborted) {
    if (input.signal.aborted && input.signal.reason instanceof DownloadError) {
      throw input.signal.reason;
    }
    throw new DownloadError("DOWNLOAD_DEADLINE", "Download total deadline exceeded", {
      retryable: false,
    });
  }

  const attemptDeadline = createDeadlineSignal(remaining);
  const combined = linkSignals([input.signal, attemptDeadline.signal]);
  let response: Response | undefined;

  try {
    try {
      response = await input.fetchImpl(input.url, { signal: combined });
    } catch (error) {
      if (error instanceof DownloadError) throw error;
      if (isAbortError(error) || combined.aborted) {
        const reason = combined.reason;
        if (reason instanceof DownloadError) throw reason;
        throw new DownloadError("DOWNLOAD_ABORTED", "Download aborted", {
          retryable: false,
          cause: error,
        });
      }
      throw new DownloadError(
        "DOWNLOAD_NETWORK",
        error instanceof Error ? error.message : "Network request failed",
        { retryable: true, cause: error },
      );
    }

    if (!response.ok) {
      throw new DownloadError("DOWNLOAD_HTTP", `Download failed with HTTP ${response.status}`, {
        status: response.status,
        retryable: isRetryableHttpStatus(response.status),
      });
    }

    return await streamResponseToFile({
      response,
      destinationPath: input.destinationPath,
      maxBytes: input.policy.maxBytes,
      stallDeadlineMs: input.policy.stallDeadlineMs,
      signal: combined,
      onProgress: input.onProgress,
    });
  } finally {
    attemptDeadline.clear();
    // Own unused HTTP-error/size-refusal bodies as well as completed streams.
    if (response?.body && !response.body.locked) await cancelReaderBounded(response.body);
  }
}

/**
 * Stream a URL to disk with total/stall deadlines, size bounds, retries, and
 * incremental SHA-256. Partial files are removed on failure.
 */
export async function downloadToFile(input: {
  readonly url: string;
  readonly destinationPath: string;
  readonly fetchImpl?: FetchLike;
  readonly policy?: DownloadPolicy;
  readonly signal?: AbortSignal;
  readonly onProgress?: DownloadProgress;
}): Promise<DownloadResult> {
  const policy = mergePolicy(input.policy);
  const fetchImpl = input.fetchImpl ?? fetch;
  const callerSignal = input.signal;
  const deadlineAt = Date.now() + policy.totalDeadlineMs;
  const maxAttempts = Math.max(1, policy.maxAttempts);

  let lastError: unknown;
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    if (callerSignal?.aborted) {
      throw new DownloadError("DOWNLOAD_ABORTED", "Download aborted", {
        retryable: false,
        cause: callerSignal.reason,
      });
    }

    try {
      const result = await attemptDownload({
        url: input.url,
        destinationPath: input.destinationPath,
        fetchImpl,
        policy,
        signal: callerSignal ?? new AbortController().signal,
        deadlineAt,
        onProgress: input.onProgress,
      });
      return {
        path: input.destinationPath,
        sizeBytes: result.sizeBytes,
        sha256: result.sha256,
        attempts: attempt,
      };
    } catch (error) {
      lastError = error;
      await cleanupPartial(input.destinationPath);

      const retryable = isRetryableDownloadError(error);
      const budgetLeft = remainingMs(deadlineAt);
      if (!retryable || attempt >= maxAttempts || budgetLeft <= 0) {
        if (
          budgetLeft <= 0 &&
          retryable &&
          !(error instanceof DownloadError && error.code === "DOWNLOAD_DEADLINE")
        ) {
          throw new DownloadError("DOWNLOAD_DEADLINE", "Download total deadline exceeded", {
            retryable: false,
            cause: error,
          });
        }
        throw error;
      }

      const delay = Math.min(policy.retryBaseDelayMs * attempt, budgetLeft);
      if (delay > 0) await Bun.sleep(delay);
    }
  }

  throw lastError instanceof Error
    ? lastError
    : new DownloadError("DOWNLOAD_NETWORK", "Download failed after all retries", {
        retryable: false,
      });
}
