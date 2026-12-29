import { existsSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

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
