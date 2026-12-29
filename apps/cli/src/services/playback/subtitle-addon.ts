import { createKeyedJoiner } from "@/infra/concurrency/keyed-joiner";
import { readBoundedBody } from "@/services/network/bounded-body";
import { langMatches, type SubtitleEntry } from "@/subtitle";

type Get = (url: string, init: RequestInit) => Promise<Response>;
const pending = createKeyedJoiner<Uint8Array | null>();
const BASE = "https://api.thesubtitledb.org/integrations/stremio";
const MAX_FILE = 512 * 1024;
const TTL = 10 * 60_000;
let waitUntil = 0;
const cache = new Map<string, { expires: number; bytes: Uint8Array }>();

export function addonFile(url: string): boolean {
  return (
    url.startsWith(BASE + "/s/") && /^[a-zA-Z0-9_-]{1,80}\.vtt$/.test(url.slice(BASE.length + 3))
  );
}

// Only the two fixed addon routes below. Never forward cookies, media headers or redirects.
async function read(url: string, limit: number, signal: AbortSignal, get: Get) {
  signal.throwIfAborted();
  const hit = cache.get(url);
  if (hit && hit.expires > Date.now()) return hit.bytes;
  if (Date.now() < waitUntil) return null;
  return pending.join(url, (upstream) => readOnce(url, limit, upstream, get), { signal });
}

async function readOnce(url: string, limit: number, signal: AbortSignal, get: Get) {
  const response = await get(url, { signal, redirect: "manual", credentials: "omit" });
  if ([429, 503].includes(response.status) || response.headers.get("ratelimit-remaining") === "0") {
    const retry = response.headers.get("retry-after") || "60";
    const until = /^\d+$/.test(retry) ? Date.now() + Number(retry) * 1000 : Date.parse(retry);
    waitUntil = Math.max(waitUntil, until || Date.now() + 60_000);
  }
  if (!response.ok || Number(response.headers.get("content-length")) > limit || !response.body) {
    await response.body?.cancel();
    return null;
  }
  let bytes = await readBoundedBody(response.body, limit, signal);
  if (bytes && addonFile(url)) {
    const charset = /charset=["']?([a-z0-9_-]+)/i
      .exec(response.headers.get("content-type") ?? "")?.[1]
      ?.toLowerCase();
    const encoding = legacyEncodings.find((label) => label === charset);
    const text = decodeCues(bytes, encoding);
    bytes = text ? new TextEncoder().encode(text) : null;
    if (bytes && bytes.length > limit) return null;
  }
  if (bytes && !/no-store|no-cache/i.test(response.headers.get("cache-control") ?? "")) {
    const seconds = /max-age=(\d+)/i.exec(response.headers.get("cache-control") ?? "")?.[1];
    if (cache.size >= 32) cache.delete(cache.keys().next().value ?? "");
    cache.set(url, { expires: Date.now() + Math.min(TTL, Number(seconds ?? 60) * 1000), bytes });
  }
  return bytes;
}

const legacyEncodings = [
  "windows-1250",
  "windows-1251",
  "windows-1252",
  "windows-1253",
  "windows-1254",
  "windows-1255",
  "windows-1256",
  "iso-8859-1",
  "shift_jis",
  "gbk",
  "big5",
  "euc-kr",
] as const;
// TSDB converts legacy files to UTF-8. Honour a BOM or an explicit legacy charset too.
export function decodeCues(
  bytes: Uint8Array,
  encoding: ConstructorParameters<typeof TextDecoder>[0] = "utf-8",
): string | null {
  const charset =
    bytes[0] === 255 && bytes[1] === 254
      ? "utf-16le"
      : bytes[0] === 254 && bytes[1] === 255
        ? "utf-16be"
        : encoding;
  let text: string;
  try {
    text = new TextDecoder(charset, { fatal: true }).decode(bytes).replace(/\r\n?/g, "\n");
  } catch {
    return null;
  }
  if (
    !/^WEBVTT[ \t]*\n/.test(text) ||
    text.includes("\0") ||
    /<(?:html|script|!doctype)\b/i.test(text)
  )
    return null;
  // Rebuild only timed plain text. Ignore STYLE, REGION, NOTE, cue settings and markup.
  const cues: string[] = [];
  for (const block of text.split(/\n{2,}/)) {
    const lines = block.split("\n");
    if (!lines[0]?.includes("-->")) lines.shift();
    const time = lines.shift();
    const match =
      /^((?:\d{2,3}:)?[0-5]\d:[0-5]\d\.\d{3})[ \t]+-->[ \t]+((?:\d{2,3}:)?[0-5]\d:[0-5]\d\.\d{3})(?:[ \t]|$)/.exec(
        time ?? "",
      );
    if (!match || !lines.length) continue;
    const body = lines
      .join("\n")
      .replace(/<[^<>\n]{0,256}>|\{\\[^{}\n]{0,256}\}/g, "")
      .replaceAll("<", "&lt;")
      .replaceAll("-->", "--&gt;")
      .trim();
    if (body) cues.push(match[1] + " --> " + match[2] + "\n" + body);
  }
  return cues.length ? "WEBVTT\n\n" + cues.join("\n\n") + "\n" : null;
}

export async function downloadAddonFile(url: string, signal?: AbortSignal, get: Get = fetch) {
  if (!addonFile(url)) return null;
  const timeout = AbortSignal.timeout(5000);
  const bytes = await read(
    url,
    MAX_FILE,
    signal ? AbortSignal.any([signal, timeout]) : timeout,
    get,
  );
  return bytes ? { bytes, extension: "vtt" as const } : null;
}

export async function addonTracks(
  input: {
    imdbId: string;
    type: "movie" | "series";
    season?: number;
    episode?: number;
    language: string;
    filename?: string;
    signal: AbortSignal;
  },
  get: Get = fetch,
): Promise<SubtitleEntry[]> {
  const { imdbId, type, season, episode, language, signal } = input;
  if (!/^tt\d{7,10}$/.test(imdbId) || !/^[a-z]{2}$/.test(language)) return [];
  if (type === "series" && ![season, episode].every((n) => n && Number.isSafeInteger(n) && n > 0))
    return [];
  const id = type === "movie" ? imdbId : [imdbId, season, episode].join(":");
  const config = btoa(JSON.stringify({ l: [language], h: "include", n: 50, p: 1 })).replace(
    /=+$/,
    "",
  );
  // Share only standard release tags, never a raw filename, user path, or signed URL.
  const tags = input.filename
    ?.match(
      /\b(?:2160p|1080p|720p|web[-.]?dl|webrip|bluray|bdrip|hdtv|x26[45]|hevc|av1|remux|extended|uncut)\b/gi,
    )
    ?.slice(0, 8);
  const extra = tags?.length ? "/filename=" + tags.join(".") + ".mkv" : "";
  const bytes = await read(
    BASE + "/" + config + "/subtitles/" + type + "/" + id + extra + ".json",
    64 * 1024,
    signal,
    get,
  );
  if (!bytes) return [];
  const data: unknown = JSON.parse(new TextDecoder().decode(bytes));
  if (!data || typeof data !== "object" || !("subtitles" in data) || !Array.isArray(data.subtitles))
    return [];
  for (const row of data.subtitles) {
    if (
      typeof row?.lang !== "string" ||
      !langMatches(row.lang, language) ||
      typeof row.url !== "string" ||
      !addonFile(row.url)
    )
      continue;
    return [{ url: row.url, language, sourceName: "TheSubtitleDB", sourceKind: "external" }];
  }
  return [];
}
