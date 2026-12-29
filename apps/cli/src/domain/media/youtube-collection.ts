import type { EpisodePickerOption, SearchResult } from "@/domain/types";

import type { MediaItemIdentity } from "./media-item-identity";

export function youtubeCollection(row: SearchResult) {
  if (row.id.startsWith("youtube-channel:"))
    return { kind: "channel" as const, id: row.id, title: row.title };
  if (row.id.startsWith("youtube-playlist:"))
    return { kind: "playlist" as const, id: row.id, title: row.title };
  const author = row.channelId?.trim() || row.externalIds?.youtubeChannelId?.trim();
  if (!author) return;
  return {
    kind: "author" as const,
    id: "youtube-channel:" + author,
    title: row.channelTitle || "Channel",
  };
}

// Position changes whenever a creator uploads. Save only a playable, stable video.
export function collectionVideos(id: string, rows: readonly EpisodePickerOption[]) {
  const channel = id.startsWith("youtube-channel:")
    ? id.slice("youtube-channel:".length)
    : undefined;
  const seen = new Set<string>();
  return rows.flatMap((row) => {
    const video = row.externalIds?.youtubeId?.trim();
    if (!video || !/^[A-Za-z0-9_-]{11}$/.test(video) || seen.has(video)) return [];
    seen.add(video);
    const item: MediaItemIdentity = {
      mediaKind: "video",
      contentType: "movie",
      titleId: "youtube:" + video,
      title: row.name?.trim() || row.detail?.trim() || row.label,
      externalIds: { youtubeId: video, ...(channel && { youtubeChannelId: channel }) },
    };
    return [{ item, label: row.label }];
  });
}
