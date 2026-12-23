/**
 * Miruro v1 catalog & playback API (`/api/v1/...`).
 *
 * Miruro retired `/api/secure/pipe` (HTTP 404) in favor of `/api/v1/anime...`,
 * returning either JSON or XOR(`"miruro/catalog"`) + gzip payloads with
 * `content-type: application/octet-stream`.
 *
 * Bun's TLS fingerprint receives a Cloudflare 403 HTML block on these routes,
 * whereas plain `curl --http2` with same-origin CORS headers receives HTTP 200
 * cleanly with no challenge or CAPTCHA.
 */
import { combineAbortSignals, setBoundedMapEntry } from "@kunai/core";
import type { ProviderRuntimeContext } from "@kunai/types";
import { ProviderHttpError, providerHttpErrorForStatus } from "@kunai/types";

import { scrubbedChildEnv } from "../shared/child-env";
import {
  curlArgvHead,
  curlTransportArgs,
  isCloudflareBlockBody,
  resolveCurlCandidate,
} from "../shared/curl-impersonate";
import { isJsonNumber, isJsonObject, isJsonString } from "../shared/json-value";
import { normalizeIsoLanguageCode } from "../shared/subtitle-helpers";
import { CHROME_137_USER_AGENT } from "../shared/user-agent";
import { MIRURO_PROVIDER_ID } from "./manifest";

const CATALOG_XOR_KEY = new TextEncoder().encode("miruro/catalog");
const V1_REQUEST_TIMEOUT_MS = 8_000;
const V1_CURL_CONNECT_SECONDS = 5;
const V1_CURL_MAX_SECONDS = 15;
const CURL_HTTP2_PROBE_MAX_ENTRIES = 16;
const curlHttp2Probes = new Map<string, Promise<boolean>>();

const MIRURO_V1_PROVIDER_PRIORITY = ["icarus", "anikoto", "kickassanime"] as const;

const TRUNCATED_SUBTITLE_CODE_MAP: Readonly<Record<string, string>> = {
  in: "id",
  ma: "ms",
  po: "pt",
  ge: "de",
  ch: "zh",
  sp: "es",
  jp: "ja",
  kr: "ko",
  en: "en",
  fr: "fr",
  it: "it",
  ar: "ar",
  ru: "ru",
  vi: "vi",
  th: "th",
  hi: "hi",
  ta: "ta",
  te: "te",
  fi: "tl",
};

export interface MiruroV1Title {
  readonly english?: string | null;
  readonly romaji?: string | null;
  readonly native?: string | null;
  readonly user_preferred?: string | null;
}

export interface MiruroV1SearchRow {
  readonly id: string;
  readonly external_ids?: {
    readonly anilist?: readonly string[];
    readonly mal?: readonly string[];
  };
  readonly title?: MiruroV1Title;
  readonly format?: string | null;
  readonly status?: string | null;
  readonly is_adult?: boolean | null;
  readonly episode_count?: number | null;
  readonly episode_duration_minutes?: number | null;
  readonly season_year?: number | null;
  readonly average_score?: number | null;
  readonly popularity?: number | null;
  readonly description?: string | null;
  readonly cover_url?: string | null;
  readonly banner_url?: string | null;
}

export interface MiruroV1EpisodeRow {
  readonly episode_number: number;
  readonly absolute_number?: number | null;
  readonly aired_season_number?: number | null;
  readonly kind?: string | null;
  readonly canon_type?: string | null;
  readonly title?: string | null;
  readonly synopsis?: string | null;
  readonly aired_on?: string | null;
  readonly air_at?: string | null;
  readonly thumbnail_url?: string | null;
  readonly image_url?: string | null;
}

export interface MiruroV1Subtitle {
  readonly language?: string | null;
  readonly label?: string | null;
  readonly file?: string | null;
  readonly url?: string | null;
  readonly format?: string | null;
  readonly default?: boolean | null;
}

export interface MiruroV1Stream {
  readonly url?: string | null;
  readonly format?: string | null;
  readonly quality?: string | null;
  readonly resolution?: { readonly width?: number; readonly height?: number } | string | null;
  readonly codec?: string | null;
  readonly embed?: boolean | null;
}

export interface MiruroV1Server {
  readonly server: string;
  readonly headers?: Readonly<Record<string, string>> | null;
  readonly embed?: boolean | null;
  readonly streams?: readonly MiruroV1Stream[];
}

export interface MiruroV1ProviderEntry {
  readonly provider: string;
  readonly subtitles?: readonly MiruroV1Subtitle[];
  readonly servers?: readonly MiruroV1Server[];
  readonly intro?: { readonly start?: number; readonly end?: number } | null;
  readonly outro?: { readonly start?: number; readonly end?: number } | null;
}

export interface MiruroV1Track {
  readonly track: string;
  readonly providers?: readonly MiruroV1ProviderEntry[];
}

export interface MiruroV1PlayPayload {
  readonly episode_number?: number;
  readonly requested_track?: string | null;
  readonly tracks?: readonly MiruroV1Track[];
}

export interface MiruroV1Candidate {
  readonly track: "ssub" | "sub" | "dub";
  readonly audioMode: "sub" | "dub";
  readonly subtitleDelivery: "external" | "hardcoded" | "unknown";
  readonly provider: string;
  readonly server: string;
  readonly streamUrl: string;
  readonly protocol: "hls" | "mp4";
  readonly headers: Readonly<Record<string, string>>;
  readonly subtitles: readonly MiruroV1Subtitle[];
  readonly quality?: string;
  readonly resolutionHeight?: number;
  readonly intro?: { readonly start: number; readonly end: number };
  readonly outro?: { readonly start: number; readonly end: number };
}

export function isValidMiruroV1Id(value: string | undefined): value is string {
  return Boolean(value && /^(?:h1_)?[A-Za-z0-9_-]{32}$/.test(value));
}

export function decodeMiruroCatalogBytes(bytes: Uint8Array): string {
  const copy = new Uint8Array(bytes.length);
  for (let i = 0; i < bytes.length; i += 1) {
    copy[i] = (bytes[i] ?? 0) ^ (CATALOG_XOR_KEY[i % CATALOG_XOR_KEY.length] ?? 0);
  }
  const data =
    copy[0] === 0x1f && copy[1] === 0x8b
      ? // SAFETY: copy.buffer belongs exclusively to this freshly allocated Uint8Array.
        Bun.gunzipSync(copy.buffer as ArrayBuffer)
      : copy;
  return new TextDecoder().decode(data);
}

/**
 * Split raw `curl -i` output into the final HTTP response header block and body
 * bytes so binary `application/octet-stream` payloads never pass through UTF-8 decoding.
 */
export function splitCurlHttpOutput(bytes: Uint8Array): {
  readonly status: number;
  readonly contentType: string;
  readonly body: Uint8Array;
} | null {
  const separator = new Uint8Array([0x0d, 0x0a, 0x0d, 0x0a]);
  const httpPrefix = new Uint8Array([0x48, 0x54, 0x54, 0x50, 0x2f]); // "HTTP/"
  const decoder = new TextDecoder();

  let pos = 0;
  let lastHeaderStart = -1;
  let lastHeaderEnd = -1;

  while (pos + httpPrefix.length <= bytes.length) {
    let matchesHttp = true;
    for (let i = 0; i < httpPrefix.length; i += 1) {
      if (bytes[pos + i] !== httpPrefix[i]) {
        matchesHttp = false;
        break;
      }
    }
    if (!matchesHttp) break;

    let sepIndex = -1;
    for (let i = pos; i + separator.length <= bytes.length; i += 1) {
      if (
        bytes[i] === separator[0] &&
        bytes[i + 1] === separator[1] &&
        bytes[i + 2] === separator[2] &&
        bytes[i + 3] === separator[3]
      ) {
        sepIndex = i;
        break;
      }
    }
    if (sepIndex < 0) break;

    lastHeaderStart = pos;
    lastHeaderEnd = sepIndex;
    pos = sepIndex + separator.length;
  }

  if (lastHeaderStart < 0 || lastHeaderEnd < 0) return null;
  const headerText = decoder.decode(bytes.subarray(lastHeaderStart, lastHeaderEnd));
  const statusLine = headerText.split("\r\n", 1)[0] ?? "";
  const statusMatch = /^HTTP\/\S+\s+(\d{3})/.exec(statusLine);
  const status = statusMatch?.[1] ? Number.parseInt(statusMatch[1], 10) : 0;
  if (!Number.isInteger(status) || status <= 0) return null;
  const ctMatch = /\r\ncontent-type:\s*([^\r\n]+)/i.exec(headerText);
  return {
    status,
    contentType: ctMatch?.[1]?.trim().toLowerCase() ?? "",
    body: bytes.subarray(lastHeaderEnd + separator.length),
  };
}

function buildMiruroV1Headers(baseUrl: string, referer?: string): Record<string, string> {
  const origin = baseUrl.replace(/\/+$/, "");
  return {
    "User-Agent": CHROME_137_USER_AGENT,
    Accept: "application/json",
    "Accept-Language": "en-US,en;q=0.9",
    Referer: referer?.trim() || `${origin}/`,
    Origin: origin,
    "sec-fetch-dest": "empty",
    "sec-fetch-mode": "cors",
    "sec-fetch-site": "same-origin",
  };
}

function detectCurlHttp2(curlPath: string): Promise<boolean> {
  let probe = curlHttp2Probes.get(curlPath);
  if (probe === undefined) {
    probe = (async () => {
      try {
        const proc = Bun.spawn([curlPath, "--version"], {
          stdout: "pipe",
          stderr: "ignore",
          env: scrubbedChildEnv(),
        });
        const [out, code] = await Promise.all([new Response(proc.stdout).text(), proc.exited]);
        return code === 0 && /\bHTTP2\b/i.test(out);
      } catch {
        return false;
      }
    })();
    setBoundedMapEntry(curlHttp2Probes, curlPath, probe, CURL_HTTP2_PROBE_MAX_ENTRIES);
  }
  return probe;
}

function decodeBodyForContentType(body: Uint8Array, contentType: string): string {
  const bare = contentType.split(";", 1)[0]?.trim().toLowerCase() ?? "";
  if (bare === "application/octet-stream") {
    return decodeMiruroCatalogBytes(body);
  }
  return new TextDecoder().decode(body);
}

/**
 * Fetch one `/api/v1/...` resource via `context.fetch`, falling back to
 * `curl --http2` when Bun receives a Cloudflare 403 HTML block.
 */
export async function fetchMiruroV1Text(input: {
  readonly url: string;
  readonly baseUrl: string;
  readonly referer?: string;
  readonly context: ProviderRuntimeContext;
  readonly signal?: AbortSignal;
}): Promise<{
  readonly status: number;
  readonly text: string;
  readonly cloudflareHtml: boolean;
}> {
  const headers = buildMiruroV1Headers(input.baseUrl, input.referer);
  const timeout = AbortSignal.timeout(V1_REQUEST_TIMEOUT_MS);
  const signal = input.signal ? combineAbortSignals([input.signal, timeout]) : timeout;
  const requester = input.context.fetch?.fetch.bind(input.context.fetch) ?? fetch;

  const response = await requester(input.url, { headers, signal });
  const contentType = response.headers.get("content-type") ?? "";
  const rawBytes = new Uint8Array(await response.arrayBuffer());
  if (response.ok) {
    const text = decodeBodyForContentType(rawBytes, contentType);
    const cf = isCloudflareBlockBody(text);
    if (!cf) return { status: response.status, text, cloudflareHtml: false };
  }

  const fetchText = new TextDecoder().decode(rawBytes);
  const fetchWasCloudflare = response.status === 403 || isCloudflareBlockBody(fetchText);
  if (!fetchWasCloudflare) {
    return { status: response.status, text: fetchText, cloudflareHtml: false };
  }

  const curl = resolveCurlCandidate();
  if (!curl) {
    return {
      status: response.status,
      text: fetchText,
      cloudflareHtml: isCloudflareBlockBody(fetchText),
    };
  }

  const hasHttp2 = await detectCurlHttp2(curl.path);
  const args = [
    ...curlArgvHead(curl),
    ...(await curlTransportArgs(curl, input.url, input.signal)),
    "-sS",
    "-i",
    ...(hasHttp2 ? ["--http2"] : []),
    "-A",
    headers["User-Agent"] ?? CHROME_137_USER_AGENT,
    "-H",
    `Accept: ${headers.Accept}`,
    "-H",
    `Accept-Language: ${headers["Accept-Language"]}`,
    "-H",
    `Referer: ${headers.Referer}`,
    "-H",
    `Origin: ${headers.Origin}`,
    "-H",
    "sec-fetch-dest: empty",
    "-H",
    "sec-fetch-mode: cors",
    "-H",
    "sec-fetch-site: same-origin",
    "--connect-timeout",
    String(V1_CURL_CONNECT_SECONDS),
    "--max-time",
    String(V1_CURL_MAX_SECONDS),
    "--",
    input.url,
  ];
  const proc = Bun.spawn(args, {
    stdout: "pipe",
    stderr: "pipe",
    signal: input.signal,
    env: scrubbedChildEnv(),
  });
  try {
    const [rawStdout, stderr, exitCode] = await Promise.all([
      new Response(proc.stdout).arrayBuffer(),
      new Response(proc.stderr).text(),
      proc.exited,
    ]);
    if (input.signal?.aborted) {
      throw input.signal.reason instanceof Error
        ? input.signal.reason
        : new DOMException("Aborted", "AbortError");
    }
    if (exitCode !== 0) {
      throw new Error(stderr.trim() || `curl exit ${exitCode}`);
    }
    const parsed = splitCurlHttpOutput(new Uint8Array(rawStdout));
    if (!parsed) {
      throw new Error(stderr.trim() || "curl returned without an HTTP response");
    }
    if (parsed.status >= 200 && parsed.status < 300) {
      const text = decodeBodyForContentType(parsed.body, parsed.contentType);
      return { status: parsed.status, text, cloudflareHtml: isCloudflareBlockBody(text) };
    }
    const errText = new TextDecoder().decode(parsed.body);
    return { status: parsed.status, text: errText, cloudflareHtml: isCloudflareBlockBody(errText) };
  } catch (error) {
    try {
      proc.kill();
    } catch {
      // Already exited.
    }
    throw error;
  }
}

export async function requestMiruroV1Json<T>(input: {
  readonly path: string;
  readonly baseUrls: readonly string[];
  readonly refererPath?: string;
  readonly context: ProviderRuntimeContext;
  readonly signal?: AbortSignal;
  readonly onMirrorSuccess?: (baseUrl: string) => void;
}): Promise<T> {
  let lastError: Error | undefined;
  let wafHits = 0;

  for (const baseUrl of input.baseUrls) {
    const cleanBase = baseUrl.replace(/\/+$/, "");
    const url = `${cleanBase}${input.path}`;
    const referer = input.refererPath ? `${cleanBase}${input.refererPath}` : `${cleanBase}/`;
    try {
      const res = await fetchMiruroV1Text({
        url,
        baseUrl: cleanBase,
        referer,
        context: input.context,
        signal: input.signal,
      });
      if (res.status >= 200 && res.status < 300 && !res.cloudflareHtml) {
        let parsed: unknown;
        try {
          parsed = JSON.parse(res.text);
        } catch {
          throw new ProviderHttpError({
            providerId: MIRURO_PROVIDER_ID,
            stage: "v1-parse",
            message: "Miruro v1 returned invalid JSON",
            code: "parse-failed",
            retryable: false,
          });
        }
        input.onMirrorSuccess?.(cleanBase);
        // SAFETY: callers validate the exact payload shape before reading fields.
        return parsed as T;
      }
      if (res.cloudflareHtml) {
        wafHits += 1;
        lastError = providerHttpErrorForStatus({
          status: res.status || 403,
          message: `HTTP ${res.status || 403} (cloudflare html)`,
          providerId: MIRURO_PROVIDER_ID,
          stage: "v1-fetch",
        });
        if (wafHits >= 2) {
          throw new ProviderHttpError({
            providerId: MIRURO_PROVIDER_ID,
            stage: "v1-fetch",
            status: res.status || 403,
            code: "blocked",
            message:
              "Miruro API blocked by Cloudflare on multiple mirrors (HTTP 403 HTML). Choose another anime provider.",
            retryable: true,
          });
        }
        continue;
      }
      const err = providerHttpErrorForStatus({
        status: res.status,
        message: `Miruro v1 returned HTTP ${res.status}`,
        providerId: MIRURO_PROVIDER_ID,
        stage: "v1-fetch",
      });
      if (res.status === 400 || res.status === 404 || res.status === 410) {
        throw err;
      }
      lastError = err;
    } catch (error) {
      if (input.signal?.aborted) throw error;
      if (
        error instanceof ProviderHttpError &&
        (error.code === "blocked" ||
          error.code === "parse-failed" ||
          error.status === 400 ||
          error.status === 404 ||
          error.status === 410)
      ) {
        throw error;
      }
      lastError = error instanceof Error ? error : new Error(String(error));
    }
  }

  throw (
    lastError ??
    new ProviderHttpError({
      providerId: MIRURO_PROVIDER_ID,
      stage: "v1-fetch",
      code: "network-error",
      message: "Miruro v1 request failed on all mirrors",
      retryable: true,
    })
  );
}

/**
 * Normalize Miruro v1 subtitle language codes accurately.
 * `icarus` emits truncated 2-char prefixes (`"in"`=Indonesian, `"fi"`=Filipino,
 * `"po"`=Portuguese, `"ge"`=German, `"ch"`=Chinese, `"ma"`=Malay), so parse the
 * leading language name from `label` FIRST before falling back to `rawLanguage`.
 */
export function normalizeMiruroV1SubtitleLanguage(
  rawLanguage?: string | null,
  label?: string | null,
): string | undefined {
  if (label?.trim()) {
    const leading = label.split("(", 1)[0]?.trim();
    const fromLabel = normalizeIsoLanguageCode(leading);
    if (fromLabel) return fromLabel;
  }
  const code = rawLanguage?.trim().toLowerCase();
  if (!code) return undefined;
  const mapped = TRUNCATED_SUBTITLE_CODE_MAP[code];
  if (mapped) return mapped;
  return normalizeIsoLanguageCode(code);
}

export function parseMiruroV1SearchResponse<T>(payload: T): MiruroV1SearchRow[] {
  if (!isJsonObject(payload) || !Array.isArray(payload.data)) return [];
  const rows: MiruroV1SearchRow[] = [];
  for (const raw of payload.data) {
    if (!isJsonObject(raw) || !isJsonString(raw.id) || !isValidMiruroV1Id(raw.id)) continue;
    // SAFETY: runtime guard above pins `id`; remaining fields are optional and guarded by consumers.
    rows.push(raw as unknown as MiruroV1SearchRow);
  }
  return rows;
}

export function parseMiruroV1EpisodesResponse<T>(payload: T): MiruroV1EpisodeRow[] {
  if (!isJsonObject(payload) || !Array.isArray(payload.data)) return [];
  const rows: MiruroV1EpisodeRow[] = [];
  for (const raw of payload.data) {
    if (
      !isJsonObject(raw) ||
      !isJsonNumber(raw.episode_number) ||
      !Number.isInteger(raw.episode_number) ||
      raw.episode_number <= 0
    ) {
      continue;
    }
    // SAFETY: `episode_number` is validated as a positive integer above.
    rows.push(raw as unknown as MiruroV1EpisodeRow);
  }
  return rows;
}

function parseSafeHttpsUrl(value: string | null | undefined): string | null {
  if (!value) return null;
  try {
    const parsed = new URL(value.trim());
    if (parsed.protocol !== "https:" || parsed.username || parsed.password) return null;
    return parsed.href;
  } catch {
    return null;
  }
}

function parseResolutionHeight(resolution: MiruroV1Stream["resolution"]): number | undefined {
  if (!resolution) return undefined;
  if (typeof resolution === "object" && isJsonNumber(resolution.height) && resolution.height > 0) {
    return resolution.height;
  }
  if (typeof resolution === "string") {
    const match = /(\d{3,4})p?$/i.exec(resolution.trim());
    if (match?.[1]) return Number.parseInt(match[1], 10);
  }
  return undefined;
}

function providerRank(name: string): number {
  const index = MIRURO_V1_PROVIDER_PRIORITY.indexOf(
    name.toLowerCase() as (typeof MIRURO_V1_PROVIDER_PRIORITY)[number],
  );
  return index >= 0 ? index : MIRURO_V1_PROVIDER_PRIORITY.length;
}

function sanitizeHeaders(
  headers: Readonly<Record<string, string>> | null | undefined,
  baseUrl: string,
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(headers ?? {})) {
    if (typeof value === "string" && value.trim()) out[key] = value.trim();
  }
  if (!Object.keys(out).some((key) => key.toLowerCase() === "referer")) {
    out.Referer = `${baseUrl}/`;
  }
  if (!Object.keys(out).some((key) => key.toLowerCase() === "user-agent")) {
    out["User-Agent"] = CHROME_137_USER_AGENT;
  }
  return out;
}

function normalizeTimingSegment(
  segment: { readonly start?: number; readonly end?: number } | null | undefined,
): { readonly start: number; readonly end: number } | undefined {
  if (!segment || !isJsonNumber(segment.start) || !isJsonNumber(segment.end)) return undefined;
  if (segment.end <= segment.start) return undefined;
  return { start: segment.start, end: segment.end };
}

/**
 * Flatten and rank Miruro v1 playback candidates for the requested audio mode.
 *
 * Track order:
 * - sub intent: `ssub` (soft subtitles) -> `sub` (hard subtitles) -> `dub` (fallback)
 * - dub intent: `dub` -> `ssub` (fallback) -> `sub` (fallback)
 *
 * Within each track, `icarus` leads (independent CDN, 30+ subtitle languages,
 * multi-audio master), then `anikoto`, then `kickassanime`.
 */
export function buildMiruroV1Candidates<T>(
  payload: T,
  wantedAudio: "sub" | "dub",
  baseUrl: string,
  preferredSourceId?: string,
): MiruroV1Candidate[] {
  if (!isJsonObject(payload) || !Array.isArray(payload.tracks)) return [];

  const trackOrder: readonly ("ssub" | "sub" | "dub")[] =
    wantedAudio === "dub" ? ["dub", "ssub", "sub"] : ["ssub", "sub", "dub"];

  const candidates: MiruroV1Candidate[] = [];
  for (const trackName of trackOrder) {
    const track = payload.tracks.find(
      (entry): entry is Record<string, unknown> => isJsonObject(entry) && entry.track === trackName,
    );
    if (!track || !Array.isArray(track.providers)) continue;

    const providers = [...track.providers]
      .filter(
        (entry): entry is MiruroV1ProviderEntry =>
          isJsonObject(entry) && isJsonString(entry.provider) && Array.isArray(entry.servers),
      )
      .sort((a, b) => providerRank(a.provider) - providerRank(b.provider));

    const audioMode: "sub" | "dub" = trackName === "dub" ? "dub" : "sub";
    for (const providerEntry of providers) {
      const subtitles: MiruroV1Subtitle[] = Array.isArray(providerEntry.subtitles)
        ? providerEntry.subtitles.filter(
            (sub): sub is MiruroV1Subtitle =>
              isJsonObject(sub) &&
              Boolean(
                parseSafeHttpsUrl(
                  isJsonString(sub.file) ? sub.file : isJsonString(sub.url) ? sub.url : null,
                ),
              ),
          )
        : [];
      const subtitleDelivery: MiruroV1Candidate["subtitleDelivery"] =
        subtitles.length > 0 ? "external" : trackName === "sub" ? "hardcoded" : "unknown";
      const intro = normalizeTimingSegment(providerEntry.intro);
      const outro = normalizeTimingSegment(providerEntry.outro);

      for (const server of providerEntry.servers ?? []) {
        if (
          !isJsonObject(server) ||
          !isJsonString(server.server) ||
          !Array.isArray(server.streams)
        ) {
          continue;
        }
        const headers = sanitizeHeaders(server.headers, baseUrl);
        for (const stream of server.streams) {
          if (!isJsonObject(stream) || stream.embed === true) continue;
          const url = parseSafeHttpsUrl(isJsonString(stream.url) ? stream.url : null);
          if (!url) continue;
          const format = isJsonString(stream.format) ? stream.format.toLowerCase() : "";
          const protocol: "hls" | "mp4" =
            format === "mp4" || /\.mp4(?:[?#]|$)/i.test(url) ? "mp4" : "hls";
          candidates.push({
            track: trackName,
            audioMode,
            subtitleDelivery,
            provider: providerEntry.provider,
            server: server.server,
            streamUrl: url,
            protocol,
            headers,
            subtitles,
            quality: isJsonString(stream.quality) ? stream.quality : undefined,
            resolutionHeight: parseResolutionHeight(stream.resolution),
            intro,
            outro,
          });
        }
      }
    }
  }

  if (preferredSourceId) {
    const pinned: MiruroV1Candidate[] = [];
    const rest: MiruroV1Candidate[] = [];
    for (const candidate of candidates) {
      const id = `source:${MIRURO_PROVIDER_ID}:v1:${candidate.provider}:${candidate.audioMode}`;
      const serverId = `source:${MIRURO_PROVIDER_ID}:v1:${candidate.provider}:${candidate.server}:${candidate.audioMode}`;
      if (id === preferredSourceId || serverId === preferredSourceId) pinned.push(candidate);
      else rest.push(candidate);
    }
    return [...pinned, ...rest];
  }

  return candidates;
}

export function miruroV1AvailableAudioModes<T>(payload: T): ("sub" | "dub")[] {
  if (!isJsonObject(payload) || !Array.isArray(payload.tracks)) return [];
  const modes = new Set<"sub" | "dub">();
  for (const track of payload.tracks) {
    if (!isJsonObject(track) || !Array.isArray(track.providers)) continue;
    const hasPlayable = track.providers.some(
      (provider: unknown) =>
        isJsonObject(provider) &&
        Array.isArray(provider.servers) &&
        provider.servers.some(
          (server: unknown) =>
            isJsonObject(server) &&
            Array.isArray(server.streams) &&
            server.streams.some(
              (stream: unknown) =>
                isJsonObject(stream) &&
                stream.embed !== true &&
                Boolean(parseSafeHttpsUrl(isJsonString(stream.url) ? stream.url : null)),
            ),
        ),
    );
    if (!hasPlayable) continue;
    if (track.track === "dub") modes.add("dub");
    if (track.track === "sub" || track.track === "ssub") modes.add("sub");
  }
  return (["sub", "dub"] as const).filter((mode) => modes.has(mode));
}
