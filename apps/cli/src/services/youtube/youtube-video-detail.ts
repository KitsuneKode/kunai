// What a video's page says beyond its row: the description, and where it lives.

import type { TitleDetail } from "@/domain/catalog/title-detail";
import type { ContentType } from "@/domain/types";
import {
  getYoutubeProviderConfig,
  invidiousGetVideo,
  parseYoutubeCatalogId,
} from "@kunai/providers/youtube";

/** A description is worth a short wait, not a page that never settles. */
const WAIT_MS = 6_000;

/**
 * Never throws: with no answer the page still has the row's facts and a link.
 * Kept out of `fetchTitleDetail`, which playback waits on before it starts.
 */
export async function fetchVideoDetail(
  id: string,
  type: ContentType,
  signal?: AbortSignal,
): Promise<TitleDetail> {
  const { kind, nativeId } = parseYoutubeCatalogId(id);
  const base: TitleDetail = {
    id,
    type,
    title: "",
    externalLinks: [{ label: "YouTube", url: youtubePage(kind, nativeId) }],
  };
  if (kind !== "video") return base;
  const video = await invidiousGetVideo(nativeId, {
    preferredInstanceUrl: getYoutubeProviderConfig().invidiousInstanceUrl,
    signal: AbortSignal.any([AbortSignal.timeout(WAIT_MS), ...(signal ? [signal] : [])]),
  }).catch(() => undefined);
  const synopsis = video?.description?.trim();
  return synopsis ? { ...base, synopsis } : base;
}

function youtubePage(kind: string, nativeId: string): string {
  const native = encodeURIComponent(nativeId);
  if (kind === "playlist") return `https://www.youtube.com/playlist?list=${native}`;
  if (kind === "channel") return `https://www.youtube.com/channel/${native}`;
  return `https://www.youtube.com/watch?v=${native}`;
}
