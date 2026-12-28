import { isJsonObject, isJsonString, type JsonValue } from "@kunai/types";

import { readPublishedFile, type ManifestFetch } from "../providers/manifest-fetch";
import { publishedUrl } from "../providers/provider-manifest-pin";

const TIMEOUT_MS = 8_000;
const MAX_BYTES = 256 * 1024;
/** Older than this it says nothing about today. */
const MAX_AGE_MS = 3 * 24 * 60 * 60 * 1_000;

/** What Kunai's own daily check found, by source id. */
export type PublishedCheck = ReadonlyMap<string, boolean>;

export type CachedPublishedCheck = {
  readonly check: PublishedCheck;
  readonly generatedAtMs: number;
};

function readCheck(value: JsonValue, nowMs: number): CachedPublishedCheck | null {
  if (!isJsonObject(value) || !isJsonString(value.generatedAt)) return null;
  const generatedAtMs = Date.parse(value.generatedAt);
  const age = nowMs - generatedAtMs;
  if (!(age < MAX_AGE_MS) || !Array.isArray(value.providers)) return null;
  const found = new Map<string, boolean>();
  for (const row of value.providers) {
    // A site that turned our server away says nothing about this connection.
    if (!isJsonObject(row) || !isJsonString(row.id) || row.effectiveStatus === "blocked") continue;
    found.set(row.id, row.effectiveStatus === "healthy");
  }
  return { check: found, generatedAtMs };
}

let last: { readonly at: number; readonly check: Promise<PublishedCheck | null> } | null = null;
let settled: CachedPublishedCheck | null = null;

let wanted: () => boolean = () => true;

/** Whether the check may decide which source goes first: the "Fix sources automatically" setting. */
export function usePublishedCheckWhen(enabled: () => boolean): void {
  wanted = enabled;
}

/** Today's cached daily check without blocking or fetching, or null when absent/expired. */
export function peekPublishedCheck(nowMs = Date.now()): CachedPublishedCheck | null {
  if (!settled || !wanted()) return null;
  return nowMs - settled.generatedAtMs < MAX_AGE_MS ? settled : null;
}

/** Today's published check, or null when there is none or it can't be read. */
export function loadPublishedCheck(
  fetchImpl: ManifestFetch = fetch,
  nowMs = Date.now(),
): Promise<PublishedCheck | null> {
  if (last && nowMs - last.at < 60 * 60 * 1_000) return last.check;
  const check = (async () => {
    const file = await readPublishedFile(
      fetchImpl,
      publishedUrl("provider-status.json"),
      AbortSignal.timeout(TIMEOUT_MS),
      MAX_BYTES,
    );
    if (!file.ok) return null;
    const value: JsonValue = JSON.parse(new TextDecoder().decode(file.bytes));
    const parsed = readCheck(value, nowMs);
    settled = parsed;
    return parsed?.check ?? null;
  })().catch(() => {
    last = null;
    return null;
  });
  last = { at: nowMs, check };
  return check;
}

export function forgetPublishedCheckForTest(): void {
  wanted = () => true;
  last = null;
  settled = null;
}
