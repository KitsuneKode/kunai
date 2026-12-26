import type { DirectMediaAddress } from "@/domain/types";
import { isJsonNumber, isJsonObject, isJsonString, type StreamCandidate } from "@kunai/types";

export function extractDirectMediaFromCandidate(
  candidate: StreamCandidate,
): DirectMediaAddress | undefined {
  const raw = candidate.metadata?.directMedia;
  if (!isJsonObject(raw)) return undefined;
  if (!isJsonString(raw.url) || !/^https:\/\//i.test(raw.url.trim())) return undefined;
  const audioUrl =
    isJsonString(raw.audioUrl) && /^https:\/\//i.test(raw.audioUrl.trim())
      ? raw.audioUrl.trim()
      : undefined;
  const headers: Record<string, string> = {};
  if (isJsonObject(raw.headers)) {
    for (const [key, value] of Object.entries(raw.headers)) {
      if (key.trim() && isJsonString(value) && value.trim()) {
        headers[key] = value;
      }
    }
  }
  const expiresAt =
    isJsonNumber(raw.expiresAt) && Number.isFinite(raw.expiresAt) && raw.expiresAt > 0
      ? raw.expiresAt
      : undefined;
  return {
    url: raw.url.trim(),
    ...(audioUrl ? { audioUrl } : undefined),
    headers,
    ...(expiresAt !== undefined ? { expiresAt } : undefined),
  };
}
