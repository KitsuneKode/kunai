import { blockedLiteralTargetReason, filterCrossOriginStreamHeaders } from "@kunai/core";

import { MAX_PROBE_BODY_BYTES } from "./bounded-text-body";
import { HLS_SEGMENT_PROBE_MIN_BYTES, resolveHlsSegmentUrl } from "./hls-manifest";
import { readIsoBox } from "./segment-evidence";

/** Capture a bounded prefix; stop early once positive media evidence is sufficient. */
export async function readPrefixBytes(
  body: ReadableStream<Uint8Array> | null,
  maxBytes: number,
  acceptPrefix?: (prefix: Uint8Array) => boolean,
  signal?: AbortSignal,
): Promise<Uint8Array> {
  if (!body) return new Uint8Array(0);
  const reader = body.getReader();
  const cancel = () => {
    void reader.cancel("probe-aborted").catch(() => {});
  };
  signal?.addEventListener("abort", cancel, { once: true });
  const prefix = new Uint8Array(Math.min(maxBytes, MAX_PROBE_BODY_BYTES));
  let seen = 0;
  let nextCheck = HLS_SEGMENT_PROBE_MIN_BYTES;
  try {
    while (seen < prefix.byteLength) {
      signal?.throwIfAborted();
      const { done, value } = await reader.read();
      signal?.throwIfAborted();
      if (done) break;
      if (value) {
        const count = Math.min(value.byteLength, prefix.byteLength - seen);
        prefix.set(value.subarray(0, count), seen);
        seen += count;
        if (acceptPrefix && seen >= nextCheck) {
          if (acceptPrefix(prefix.subarray(0, seen))) break;
          nextCheck = seen + HLS_SEGMENT_PROBE_MIN_BYTES;
        }
      }
    }
    await reader.cancel("probe-satisfied").catch(() => {});
    return prefix.subarray(0, seen);
  } catch (error) {
    await reader.cancel("probe-failed").catch(() => {});
    throw error;
  } finally {
    signal?.removeEventListener("abort", cancel);
    reader.releaseLock();
  }
}

/** Strict addon probes read this many bytes of evidence and nothing more. */
export const DIRECT_MEDIA_PROBE_PREFIX_BYTES = 4096;
/** DASH manifests stay refused for addons until an equivalent byte-level proof exists. */
export const DASH_MANIFEST_URL_DENY = /\.mpd$/i;
export const DASH_UNSUPPORTED_REASON = "DASH streams are not supported for addons";

export function originOfUrl(url: string): string | null {
  try {
    return new URL(url).origin;
  } catch {
    return null;
  }
}

export function headersForTargetOrigin(
  targetUrl: string,
  credentialOrigin: string | null,
  headers: Record<string, string>,
) {
  if (!credentialOrigin || originOfUrl(targetUrl) === credentialOrigin) return headers;
  return Object.fromEntries(filterCrossOriginStreamHeaders(headers).entries());
}

export function looksLikeHlsPlaylistText(text: string): boolean {
  const unbombed = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  return unbombed.trimStart().startsWith("#EXTM3U");
}

export function looksLikeDashPrefix(bytes: Uint8Array): boolean {
  const text = new TextDecoder("utf-8", { ignoreBOM: true })
    .decode(bytes.subarray(0, 512))
    .trimStart();
  return (
    /^<(?:[A-Za-z_][\w.-]*:)?MPD(?=[\s/>])/.test(text) ||
    /^<\?xml[\s\S]*?<(?:\w+:)?MPD(?=[\s/>])/.test(text)
  );
}

export function blockedHlsTagUri(
  playlistText: string,
  baseUrl: string,
): { readonly url: string; readonly reason: string } | null {
  for (const line of playlistText.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed.startsWith("#EXT-X-KEY:") && !trimmed.startsWith("#EXT-X-MAP:")) continue;
    const match = /URI="([^"]+)"/i.exec(trimmed);
    if (!match?.[1]) continue;
    const resolved = resolveHlsSegmentUrl(baseUrl, match[1]);
    const reason = blockedLiteralTargetReason(resolved);
    if (reason) return { url: resolved, reason };
  }
  return null;
}

interface EbmlVint {
  readonly value: number;
  readonly end: number;
}

/**
 * One EBML variable-length integer at `offset`. With `keepMarker` the leading
 * marker bit stays in the value (element IDs); without it the marker is
 * stripped (element sizes) and the all-ones "unknown length" form is refused.
 */
function readEbmlVint(
  view: DataView,
  offset: number,
  limit: number,
  keepMarker: boolean,
): EbmlVint | null {
  if (offset >= limit) return null;
  const first = view.getUint8(offset);
  if (first === 0) return null;
  let marker = 0x80;
  let width = 1;
  while ((first & marker) === 0) {
    marker >>= 1;
    width += 1;
  }
  const end = offset + width;
  if (end > limit || (keepMarker && width > 4)) return null;
  let value = keepMarker ? first : first & (marker - 1);
  let allOnes = value === marker - 1;
  for (let index = offset + 1; index < end; index += 1) {
    const byte = view.getUint8(index);
    value = value * 256 + byte;
    allOnes = allOnes && byte === 0xff;
  }
  return Number.isSafeInteger(value) && (keepMarker || !allOnes) ? { value, end } : null;
}

/** Where the EBML header ends when it names a webm/matroska DocType, else null. */
function matroskaHeaderEnd(view: DataView): number | null {
  const header = readEbmlVint(view, 4, view.byteLength, false);
  if (!header) return null;
  const end = header.end + header.value;
  if (end > view.byteLength) return null;
  let docType: string | undefined;
  for (let offset = header.end; offset < end;) {
    const id = readEbmlVint(view, offset, end, true);
    if (!id) return null;
    const size = readEbmlVint(view, id.end, end, false);
    if (!size || size.value > end - size.end) return null;
    offset = size.end + size.value;
    if (id.value !== 0x4282) continue;
    if (docType !== undefined) return null;
    const bytes = new Uint8Array(view.buffer, view.byteOffset + size.end, size.value);
    let decoded = new TextDecoder("utf-8", { ignoreBOM: true }).decode(bytes);
    while (decoded.endsWith("\0")) decoded = decoded.slice(0, -1);
    docType = decoded;
  }
  return docType === "webm" || docType === "matroska" ? end : null;
}

const MATROSKA_SEGMENT_ID = 0x18538067;

function hasMatroskaSegment(view: DataView, headerEnd: number): boolean {
  const id = readEbmlVint(view, headerEnd, view.byteLength, true);
  if (!id || id.value !== MATROSKA_SEGMENT_ID || id.end >= view.byteLength) return false;
  const first = view.getUint8(id.end);
  if (first === 0) return false;
  let width = 1;
  for (let marker = 0x80; (first & marker) === 0; marker >>= 1) width += 1;
  return id.end + width < view.byteLength;
}

export interface DirectMediaRange {
  readonly length: number;
  readonly complete: boolean;
}

/**
 * The only partial answer with evidentiary value is `bytes 0-N` — the same
 * leading span the probe asked for.
 */
export function parseDirectMediaRange(value: string | null): DirectMediaRange | null {
  const match = /^bytes 0-([0-9]+)\/([0-9]+|\*)$/i.exec(value ?? "");
  if (!match) return null;
  const last = Number(match[1]);
  if (!Number.isSafeInteger(last) || last >= DIRECT_MEDIA_PROBE_PREFIX_BYTES) return null;
  const length = last + 1;
  if (match[2] === "*") return { length, complete: false };
  const total = Number(match[2]);
  return Number.isSafeInteger(total) && total >= length
    ? { length, complete: total === length }
    : null;
}

/** Top-level ISO boxes that count as media evidence after `ftyp`. */
const MP4_TOP_LEVEL_BOXES = new Set([
  "moov",
  "mdat",
  "moof",
  "free",
  "skip",
  "wide",
  "sidx",
  "styp",
  "pdin",
  "meta",
  "mfra",
]);

function hasCompleteMp4Boxes(view: DataView, offset: number): boolean {
  let known = false;
  while (offset < view.byteLength) {
    const next = readIsoBox(view, offset);
    if (!next) return false;
    const end = next.end === Number.POSITIVE_INFINITY ? view.byteLength : next.end;
    if (end > view.byteLength || (next.type === "uuid" && end - next.payload < 16)) return false;
    known ||= MP4_TOP_LEVEL_BOXES.has(next.type);
    offset = end;
  }
  return known;
}

/** Positive identification of a self-contained MP4-family or Matroska/WebM media file prefix. */
export function isDirectMediaPrefix(prefix: Uint8Array, complete: boolean): boolean {
  if (prefix.byteLength < 8) return false;
  const view = new DataView(prefix.buffer, prefix.byteOffset, prefix.byteLength);
  if (view.getUint32(0) === 0x1a45dfa3) {
    const headerEnd = matroskaHeaderEnd(view);
    if (headerEnd === null) return false;
    return !complete || hasMatroskaSegment(view, headerEnd);
  }
  const box = readIsoBox(view, 0);
  if (!box || box.type !== "ftyp" || box.end - box.payload < 8 || box.end > view.byteLength) {
    return false;
  }
  return !complete || hasCompleteMp4Boxes(view, box.end);
}
