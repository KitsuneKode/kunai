import { isJsonNumber, isJsonObject, type JsonObject } from "@kunai/types";

import type { MiruroEpisodesResponse, MiruroSourcesResponse } from "./direct";

export function base64urlToBytes(s: string): Uint8Array {
  const pad = (4 - (s.length % 4)) % 4;
  const b64 = s.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat(pad);
  return Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
}

export function bytesToBase64url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function xorDecrypt(encrypted: Uint8Array, key: Uint8Array): Uint8Array {
  const result = new Uint8Array(encrypted.length);
  for (let i = 0; i < encrypted.length; i++) {
    result[i] = (encrypted[i] ?? 0) ^ (key[i % key.length] ?? 0);
  }
  return result;
}

/** Which endpoint contract a pipe body is expected to satisfy. */
export type MiruroPipeExpectedKind = "episodes" | "sources" | "search";

/**
 * One row of the pipe's `search` endpoint. Miruro relays AniList's catalog, so
 * this is AniList's Media shape — which is what lets the search keep working
 * when AniList's own API is down, while still yielding AniList ids.
 */
export type MiruroSearchMedia = {
  readonly id?: number;
  readonly idMal?: number | null;
  readonly type?: string | null;
  readonly format?: string | null;
  readonly status?: string | null;
  readonly isAdult?: boolean | null;
  readonly episodes?: number | null;
  readonly duration?: number | null;
  readonly averageScore?: number | null;
  readonly popularity?: number | null;
  readonly seasonYear?: number | null;
  readonly startDate?: { readonly year?: number | null } | null;
  readonly description?: string | null;
  readonly title?: {
    readonly english?: string | null;
    readonly romaji?: string | null;
    readonly native?: string | null;
    readonly userPreferred?: string | null;
  } | null;
  readonly coverImage?: {
    readonly extraLarge?: string | null;
    readonly large?: string | null;
  } | null;
  readonly bannerImage?: string | null;
};

/**
 * One code per decode stage. A rotated key, a bumped obfuscation version, and a
 * reshaped endpoint payload all look like "provider returned nothing" without
 * these, which is exactly the silent exhaustion this provider used to produce.
 */
export type MiruroPipeDecodeFailureCode =
  | "pipe-key-missing"
  | "pipe-version-mismatch"
  | "pipe-base64-invalid"
  | "pipe-xor-gunzip-failed"
  | "pipe-json-syntax-invalid"
  | "pipe-json-shape-invalid";

/**
 * The message is the stage code and nothing else. Key hex, the encrypted body,
 * decrypted plaintext, and native parser messages (which quote body bytes) must
 * never reach a log line or a provider failure.
 */
export class MiruroPipeDecodeError extends Error {
  readonly code: MiruroPipeDecodeFailureCode;

  constructor(code: MiruroPipeDecodeFailureCode) {
    super(code);
    this.name = "MiruroPipeDecodeError";
    this.code = code;
  }
}

/** The only obfuscation version this decoder understands. */
const MIRURO_PIPE_OBFUSCATION_VERSION = "2";

/**
 * `base64url(xor(gzipHeader, PIPE_KEY))` — present only on gzipped bodies, which
 * is why the `x-obfuscated` header is still required for plain ones.
 */
const MIRURO_PIPE_GZIP_BODY_PREFIX = "bh4YNPj7";

function parsePipeKey(keyHex: string | undefined): Uint8Array | null {
  if (!keyHex || !/^(?:[0-9a-fA-F]{2})+$/.test(keyHex)) return null;
  return new Uint8Array((keyHex.match(/.{2}/g) ?? []).map((byte) => parseInt(byte, 16)));
}

function isRecord<T>(value: T): value is T & JsonObject {
  return isJsonObject(value);
}

const MIRURO_EPISODES_KEYS = ["providers", "mappings"] as const;
const MIRURO_SOURCES_KEYS = [
  "streams",
  "subtitles",
  "thumbnails",
  "intro",
  "outro",
  "download",
] as const;

function isMiruroEpisodesResponse<T>(value: T): value is T & MiruroEpisodesResponse {
  if (!isRecord(value)) return false;
  if (MIRURO_SOURCES_KEYS.some((key) => key in value)) return false;
  if (!MIRURO_EPISODES_KEYS.some((key) => key in value)) return false;
  if ("providers" in value && !isRecord(value.providers)) return false;
  if ("mappings" in value && !isRecord(value.mappings)) return false;
  return true;
}

function isMiruroSearchResponse<T>(value: T): value is T & readonly MiruroSearchMedia[] {
  // An empty list is a legitimate "no matches", not a shape failure.
  return Array.isArray(value) && value.every((row) => isRecord(row) && isJsonNumber(row.id));
}

function isMiruroSourcesResponse<T>(value: T): value is T & MiruroSourcesResponse {
  if (!isRecord(value)) return false;
  if (MIRURO_EPISODES_KEYS.some((key) => key in value)) return false;
  if (!MIRURO_SOURCES_KEYS.some((key) => key in value)) return false;
  if ("streams" in value && !Array.isArray(value.streams)) return false;
  if ("subtitles" in value && !Array.isArray(value.subtitles)) return false;
  return true;
}

/**
 * Decode one obfuscated pipe body. Every stage that can fail — key, version,
 * base64, XOR/gunzip, JSON syntax, endpoint schema — raises its own code, so a
 * key rotation is never mistaken for a Cloudflare block or an empty catalog.
 */
export function decodeMiruroPipePayload(input: {
  readonly body: string;
  readonly obfuscationVersion: string | null;
  readonly expectedKind: MiruroPipeExpectedKind;
  readonly keyHex?: string;
}): MiruroEpisodesResponse | MiruroSourcesResponse | readonly MiruroSearchMedia[] {
  const key = parsePipeKey(input.keyHex);
  if (!key) throw new MiruroPipeDecodeError("pipe-key-missing");

  const versionMatches =
    input.obfuscationVersion === MIRURO_PIPE_OBFUSCATION_VERSION ||
    (input.obfuscationVersion === null && input.body.startsWith(MIRURO_PIPE_GZIP_BODY_PREFIX));
  if (!versionMatches) throw new MiruroPipeDecodeError("pipe-version-mismatch");

  let encrypted: Uint8Array;
  try {
    encrypted = base64urlToBytes(input.body);
  } catch {
    throw new MiruroPipeDecodeError("pipe-base64-invalid");
  }

  let json: string;
  try {
    const decrypted = xorDecrypt(encrypted, key);
    // SAFETY: decrypted.buffer is the Uint8Array's own backing buffer, which
    // gunzipSync requires as an ArrayBuffer.
    json =
      decrypted[0] === 31 && decrypted[1] === 139
        ? new TextDecoder().decode(Bun.gunzipSync(decrypted.buffer as ArrayBuffer))
        : new TextDecoder().decode(decrypted);
  } catch {
    throw new MiruroPipeDecodeError("pipe-xor-gunzip-failed");
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch {
    throw new MiruroPipeDecodeError("pipe-json-syntax-invalid");
  }

  if (input.expectedKind === "episodes") {
    if (!isMiruroEpisodesResponse(parsed)) {
      throw new MiruroPipeDecodeError("pipe-json-shape-invalid");
    }
    return parsed;
  }

  if (input.expectedKind === "search") {
    if (!isMiruroSearchResponse(parsed)) {
      throw new MiruroPipeDecodeError("pipe-json-shape-invalid");
    }
    return parsed;
  }

  if (!isMiruroSourcesResponse(parsed)) {
    throw new MiruroPipeDecodeError("pipe-json-shape-invalid");
  }
  return parsed;
}
