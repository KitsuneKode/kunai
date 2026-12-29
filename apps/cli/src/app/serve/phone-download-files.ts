import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { mkdir, statfs, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { fetchGuardedStreamTarget, type StreamReachabilityFetch } from "@kunai/core";

export type DownloadMeta = {
  readonly format: "mp4" | "hls";
  readonly subtitleUrl?: string;
  readonly subtitleFile?: string;
  readonly subtitleLabel?: string;
  readonly subtitleLanguage?: string;
  readonly hlsSegments?: readonly {
    readonly uri: string;
    readonly duration: number;
    readonly file: string;
  }[];
  readonly hlsInitUri?: string;
  readonly hlsTargetDuration?: number;
};

export function loadDownloadPrefs(path: string): boolean {
  try {
    const parsed = JSON.parse(readFileSync(path, "utf8")) as { wifiOnly?: unknown };
    return typeof parsed.wifiOnly === "boolean" ? parsed.wifiOnly : true;
  } catch {
    return true;
  }
}

export async function saveDownloadPrefs(path: string, wifiOnly: boolean): Promise<void> {
  await mkdir(join(path, ".."), { recursive: true });
  await writeFile(path, JSON.stringify({ wifiOnly }, null, 2));
}

export function readDownloadMeta(path: string): DownloadMeta | null {
  try {
    return JSON.parse(readFileSync(path, "utf8")) as DownloadMeta;
  } catch {
    return null;
  }
}

export async function writeDownloadMeta(path: string, meta: DownloadMeta): Promise<void> {
  await mkdir(join(path, ".."), { recursive: true });
  await writeFile(path, JSON.stringify(meta));
}

export async function availableDiskBytes(dir: string): Promise<number> {
  try {
    await mkdir(dir, { recursive: true });
    const stats = await statfs(dir);
    return Number(stats.bavail) * Number(stats.bsize);
  } catch {
    return 0;
  }
}

const SAFE_SEGMENT_NAME = /^[a-zA-Z0-9._-]{1,120}$/;
const SAFE_JOB_ID = /^[0-9a-f-]{36}$/i;

export function mimeForDownloadFile(name: string): string {
  if (name.endsWith(".m3u8")) return "application/vnd.apple.mpegurl";
  if (name.endsWith(".ts")) return "video/mp2t";
  if (name.endsWith(".vtt")) return "text/vtt; charset=utf-8";
  if (name.endsWith(".webm")) return "video/webm";
  return "video/mp4";
}

export function directoryBytes(dir: string): number {
  if (!existsSync(dir)) return 0;
  let total = 0;
  try {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) total += directoryBytes(full);
      else if (entry.isFile()) total += statSync(full).size;
    }
  } catch {
    return total;
  }
  return total;
}

export function isLowSpaceError(error: unknown): boolean {
  if (error instanceof Error && "code" in error && error.code === "ENOSPC") return true;
  const text = error instanceof Error ? error.message : String(error);
  return /ENOSPC|no space left/i.test(text);
}

export function sanitizeDownloadHeaders(
  headers: Readonly<Record<string, string>> | undefined,
): Record<string, string> {
  if (!headers) return {};
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(headers)) {
    if (typeof v === "string" && v.length > 0 && k.toLowerCase() !== "host") out[k] = v;
  }
  return out;
}

export function isInvalidProgressiveHead(contentType: string, head: Uint8Array): boolean {
  const lower = contentType.toLowerCase();
  if (/mpegurl|^(text\/html|application\/json|text\/plain)\b/.test(lower)) return true;
  const text = new TextDecoder().decode(head.slice(0, 64)).trimStart().toLowerCase();
  return text.startsWith("#extm3u") || text.startsWith("<!doctype") || text.startsWith("<html");
}

/** Detects whether a stream URL is HLS (even without `.m3u8`), MP4, or a non-video page. */
export async function detectStreamFormat(input: {
  readonly fetchImpl: StreamReachabilityFetch;
  readonly url: string;
  readonly headers: Record<string, string>;
  readonly signal: AbortSignal;
  readonly resolvesLocally?: (url: string) => boolean;
}): Promise<"hls" | "mp4" | "invalid"> {
  if (/\.m3u8(?:$|\?)/i.test(input.url)) return "hls";
  const outcome = await fetchGuardedStreamTarget({
    fetchImpl: input.fetchImpl,
    url: input.url,
    init: { method: "GET", headers: { ...input.headers, Range: "bytes=0-63" } },
    signal: input.signal,
    ...(input.resolvesLocally ? { resolvesLocally: input.resolvesLocally } : {}),
  });
  if (outcome.kind !== "response" || !outcome.response.ok) return "mp4";
  const ct = (outcome.response.headers.get("content-type") ?? "").toLowerCase();
  if (/mpegurl/.test(ct)) {
    void outcome.response.body?.cancel().catch(() => {});
    return "hls";
  }
  const reader = outcome.response.body?.getReader();
  const first = reader ? (await reader.read()).value : undefined;
  void reader?.cancel().catch(() => {});
  if (first) {
    const text = new TextDecoder().decode(first.slice(0, 64)).trimStart().toLowerCase();
    if (text.startsWith("#extm3u")) return "hls";
    if (text.startsWith("<!doctype") || text.startsWith("<html")) return "invalid";
  }
  if (/^(text\/html|application\/json|text\/plain)\b/.test(ct)) return "invalid";
  return "mp4";
}

/** Serves a downloaded local file with Range support for offline playback. */
export function serveDownloadedFile(
  rootDir: string,
  jobId: string,
  fileName: string,
  request: Request,
): Response {
  if (!SAFE_JOB_ID.test(jobId) || !SAFE_SEGMENT_NAME.test(fileName)) {
    return new Response("Not found", { status: 404 });
  }
  const fullPath = join(rootDir, jobId, fileName);
  if (!existsSync(fullPath)) return new Response("Not found", { status: 404 });
  const file = Bun.file(fullPath);
  const size = file.size;
  const type = mimeForDownloadFile(fileName);
  const range = request.headers.get("range");
  if (range) {
    const match = /^bytes=(\d*)-(\d*)$/.exec(range.trim());
    if (match) {
      const start = match[1] ? Number(match[1]) : 0;
      const end = match[2] ? Math.min(size - 1, Number(match[2])) : size - 1;
      if (Number.isFinite(start) && Number.isFinite(end) && start <= end && start < size) {
        return new Response(file.slice(start, end + 1), {
          status: 206,
          headers: {
            "content-type": type,
            "content-length": String(end - start + 1),
            "content-range": `bytes ${start}-${end}/${size}`,
            "accept-ranges": "bytes",
            "cache-control": "no-store",
          },
        });
      }
    }
  }
  return new Response(file, {
    status: 200,
    headers: {
      "content-type": type,
      "content-length": String(size),
      "accept-ranges": "bytes",
      "cache-control": "no-store",
    },
  });
}
