import { isJsonObject, isJsonString, type JsonValue } from "@kunai/types";

import { readPublishedFile, type ManifestFetch } from "../providers/manifest-fetch";
import { publishedUrl } from "../providers/provider-manifest-pin";

const TIMEOUT_MS = 8_000;
const MAX_BYTES = 256 * 1024;
/** Older than this it says nothing about today. */
const MAX_AGE_MS = 3 * 24 * 60 * 60 * 1_000;

/** What Kunai's own daily check found, by source id. */
export type PublishedCheck = ReadonlyMap<string, boolean>;

function readCheck(value: JsonValue, nowMs: number): PublishedCheck | null {
  if (!isJsonObject(value) || !isJsonString(value.generatedAt)) return null;
  const age = nowMs - Date.parse(value.generatedAt);
  if (!(age < MAX_AGE_MS) || !Array.isArray(value.providers)) return null;
  const found = new Map<string, boolean>();
  for (const row of value.providers) {
    // A site that turned our server away says nothing about this connection.
    if (!isJsonObject(row) || !isJsonString(row.id) || row.effectiveStatus === "blocked") continue;
    found.set(row.id, row.effectiveStatus === "healthy");
  }
  return found;
}

let last: { readonly at: number; readonly check: Promise<PublishedCheck | null> } | null = null;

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
    return readCheck(value, nowMs);
  })().catch(() => {
    last = null;
    return null;
  });
  last = { at: nowMs, check };
  return check;
}

export function forgetPublishedCheckForTest(): void {
  last = null;
}
