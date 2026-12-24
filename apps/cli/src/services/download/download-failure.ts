export type DownloadFailureAnalysis = {
  readonly failureKind: string;
  readonly retryable: boolean;
};

export function analyzeDownloadFailure(message: string): DownloadFailureAnalysis {
  const normalized = message.toLowerCase();
  if (normalized.includes("artifact-validation-timeout")) {
    return { failureKind: "artifact-timeout", retryable: false };
  }
  if (normalized.includes("artifact-invalid")) {
    return { failureKind: "artifact-invalid", retryable: false };
  }

  // After `artifact-*` (our own terminal markers) and before scraped vendor
  // errors; `processNextQueued` pauses disk-full instead of retrying.
  if (isDiskExhaustionMessage(normalized)) {
    return { failureKind: "disk-full", retryable: false };
  }
  if (
    normalized === "aborted" ||
    normalized.includes("download aborted") ||
    normalized.includes("operation was aborted")
  ) {
    return { failureKind: "aborted", retryable: false };
  }
  if (
    normalized.includes("invalid argument") ||
    normalized.includes("unrecognized option") ||
    normalized.includes("option not found") ||
    normalized.includes("no such option")
  ) {
    return { failureKind: "ytdlp-config", retryable: false };
  }
  if (normalized.includes("cannot be downloaded")) {
    return { failureKind: "unsupported", retryable: false };
  }
  if (
    normalized.includes("refusing to download unsafe stream url") ||
    normalized.includes("refusing to load unsafe stream url")
  ) {
    return { failureKind: "unsafe-url", retryable: false };
  }
  if (normalized.includes("unsupported url") || normalized.includes("protocol not found")) {
    return { failureKind: "protocol", retryable: false };
  }
  if (
    normalized.includes("http error 403") ||
    normalized.includes("http error 401") ||
    normalized.includes("forbidden") ||
    normalized.includes("unauthorized")
  ) {
    return { failureKind: "http-auth", retryable: false };
  }
  if (
    normalized.includes("http error 429") ||
    normalized.includes("http error 408") ||
    normalized.includes("too many requests")
  ) {
    return { failureKind: "http-client", retryable: true };
  }
  if (normalized.includes("http error 4")) {
    return { failureKind: "http-client", retryable: false };
  }
  if (normalized.includes("http error 5")) {
    return { failureKind: "http-server", retryable: true };
  }
  if (
    normalized.includes("timed out") ||
    normalized.includes("connection") ||
    normalized.includes("unable to download webpage") ||
    normalized.includes("network is unreachable") ||
    normalized.includes("name resolution") ||
    normalized.includes("name or service not known") ||
    normalized.includes("getaddrinfo failed")
  ) {
    return { failureKind: "network", retryable: true };
  }
  return { failureKind: "unknown", retryable: true };
}

/**
 * Every spelling of "the volume is full" that can reach us.
 *
 * Matched on phrases rather than the bare words "disk" or "space" so an
 * upstream message like `HTTP Error 500: disk backend unavailable` is not
 * claimed as a local storage failure.
 */
function isDiskExhaustionMessage(normalized: string): boolean {
  return (
    // POSIX ENOSPC as yt-dlp, ffmpeg and node:fs each render it.
    normalized.includes("no space left on device") ||
    normalized.includes("enospc") ||
    // Windows ERROR_DISK_FULL never uses the POSIX wording.
    normalized.includes("not enough space on the disk") ||
    // EDQUOT is a full disk from the writer's side: same cause and remedy.
    normalized.includes("disk quota exceeded")
  );
}
