import type { SearchResult } from "@/domain/types";
import { withTimeoutSignal } from "@/infra/abort/timeout-signal";
import { isJsonObject, isJsonString, type JsonValue } from "@kunai/types";

const OEMBED_TIMEOUT_MS = 4_000;

/**
 * The video, playlist, or channel behind a YouTube link. Videos and playlists
 * are named by YouTube's oEmbed endpoint (empty when private or gone); channels
 * open straight into their upload listing.
 */
export async function lookupYoutubeLink(
  link: {
    readonly of: "video" | "playlist" | "channel";
    readonly id: string;
    readonly startSeconds?: number;
  },
  signal?: AbortSignal,
  fetchImpl: (url: string, init: RequestInit) => Promise<Response> = fetch,
): Promise<SearchResult[]> {
  if (link.of === "channel") {
    const title = link.id.startsWith("@") ? link.id : "YouTube channel";
    return [
      {
        id: `youtube-channel:${link.id}`,
        type: "series",
        title,
        year: "",
        overview: "",
        posterPath: null,
        channelTitle: title,
        channelId: link.id,
        resultKind: "channel",
        resolvedLane: "youtube",
        metadataSource: "YouTube",
        externalIds: { youtubeChannelId: link.id },
      },
    ];
  }
  const target =
    link.of === "video"
      ? `https://www.youtube.com/watch?v=${link.id}`
      : `https://www.youtube.com/playlist?list=${link.id}`;
  const response = await fetchImpl(
    `https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(target)}`,
    { signal: withTimeoutSignal(signal, OEMBED_TIMEOUT_MS) },
  );
  if (!response.ok) {
    await response.body?.cancel().catch(() => undefined);
    // 401 is "not embeddable", which still plays; only 400 and 404 mean gone.
    if (response.status === 400 || response.status === 404) return [];
  }
  const payload: JsonValue = response.ok ? JSON.parse(await response.text()) : null;
  const read = (key: string): string | undefined => {
    const value = isJsonObject(payload) ? payload[key] : undefined;
    return isJsonString(value) ? value : undefined;
  };
  return [
    {
      id: link.of === "video" ? `youtube:${link.id}` : `youtube-playlist:${link.id}`,
      type: link.of === "video" ? "movie" : "series",
      title: read("title") ?? (link.of === "video" ? "YouTube video" : "YouTube playlist"),
      year: "",
      overview: "",
      posterPath:
        read("thumbnail_url") ??
        (link.of === "video" ? `https://i.ytimg.com/vi/${link.id}/hqdefault.jpg` : null),
      channelTitle: read("author_name"),
      resultKind: link.of,
      ...(link.startSeconds === undefined ? undefined : { startSeconds: link.startSeconds }),
      resolvedLane: "youtube",
      metadataSource: "YouTube",
      externalIds: link.of === "video" ? { youtubeId: link.id } : { youtubePlaylistId: link.id },
    },
  ];
}
