import type { BrowseShellOption } from "@/app-shell/types";
import type { MediaItemIdentity } from "@/domain/media/media-item-identity";
import { seasonEpisodeCode } from "@/domain/media/spoken-episode";
import type { SearchResult } from "@/domain/types";

export function browseOptionFromMediaItem(
  item: MediaItemIdentity,
): BrowseShellOption<SearchResult> {
  const type = item.mediaKind === "movie" ? "movie" : "series";
  const episode = item.episode ?? item.absoluteEpisode;
  const episodeCode =
    item.season !== undefined && episode !== undefined
      ? seasonEpisodeCode(item.season, episode)
      : undefined;
  return {
    value: {
      id: item.titleId,
      type,
      title: item.title,
    } as SearchResult,
    label: item.title,
    detail: episodeCode,
  };
}
