// Reads the title a stored notice is about

import type { MediaItemIdentity } from "@/domain/media/media-item-identity";
import { normalizeMediaKind } from "@/domain/media/media-presentation";
import type { NotificationRecord } from "@kunai/storage";

export function parseNotificationMediaItem(
  notification: Pick<NotificationRecord, "itemJson">,
): MediaItemIdentity | null {
  const parsed = parseJson(notification.itemJson);
  if (!isRecord(parsed)) return null;
  if (
    typeof parsed.mediaKind !== "string" ||
    typeof parsed.titleId !== "string" ||
    typeof parsed.title !== "string"
  ) {
    return null;
  }
  return {
    mediaKind: normalizeMediaKind(parsed.mediaKind),
    contentType:
      parsed.contentType === "movie" || parsed.contentType === "series"
        ? parsed.contentType
        : undefined,
    sourceId: typeof parsed.sourceId === "string" ? parsed.sourceId : undefined,
    titleId: parsed.titleId,
    title: parsed.title,
    season: numberOf(parsed.season),
    episode: numberOf(parsed.episode),
    absoluteEpisode: numberOf(parsed.absoluteEpisode),
    providerHints: Array.isArray(parsed.providerHints)
      ? (parsed.providerHints as MediaItemIdentity["providerHints"])
      : undefined,
    externalIds: isRecord(parsed.externalIds)
      ? // SAFETY: persisted item_json stores the identity's externalIds bag
        // verbatim; the isRecord guard confirms an object shape and the value
        // contract is MediaItemIdentity's own id map.
        (parsed.externalIds as MediaItemIdentity["externalIds"])
      : undefined,
  };
}

/** The failed job a download notice is about. Missing on notices from old versions. */
export function parseNotificationJobId(
  notification: Pick<NotificationRecord, "itemJson">,
): string | null {
  const parsed = parseJson(notification.itemJson);
  if (!isRecord(parsed)) return null;
  return typeof parsed.downloadJobId === "string" && parsed.downloadJobId
    ? parsed.downloadJobId
    : null;
}

/** The version an update notice names. It lives in the key: `app-update:<version>`. */
export function parseAppUpdateVersion(
  notification: Pick<NotificationRecord, "dedupKey">,
): string | null {
  const prefix = "app-update:";
  if (!notification.dedupKey.startsWith(prefix)) return null;
  return notification.dedupKey.slice(prefix.length).trim() || null;
}

function numberOf(value: unknown): number | undefined {
  return typeof value === "number" ? value : undefined;
}

function parseJson(value: string | undefined): unknown {
  if (!value) return null;
  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
