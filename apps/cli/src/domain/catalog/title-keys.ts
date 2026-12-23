import { foldTitle } from "@/domain/search/title-closeness";
import type { ContentType } from "@/domain/types";
import type { ProviderExternalIds } from "@kunai/types";

/**
 * Every name one title goes by, so "have I seen this" survives the ways a
 * title is stored: a history row says `tmdb:95396`, a catalog row `95396`, and
 * a row from an anime source an id nobody else knows.
 *
 * Shows and films number separately on TMDB, and a bare number in the anime
 * lane is an AniList id, so the kind and the lane are part of the key.
 */
export function titleKeys(
  title: {
    readonly id: string;
    readonly type: ContentType;
    readonly title: string;
    readonly externalIds?: ProviderExternalIds;
  },
  lane: "anime" | "series",
): readonly string[] {
  const keys = new Set<string>();
  const { externalIds } = title;
  const [, scheme, bare] = /^(tmdb|anilist):(\d+)$/.exec(title.id) ?? [];
  const number = bare ?? (/^\d+$/.test(title.id) ? title.id : undefined);
  const catalog = scheme ?? (lane === "anime" ? "anilist" : "tmdb");
  const tmdb = externalIds?.tmdbId ?? (catalog === "tmdb" ? number : undefined);
  const anilist = externalIds?.anilistId ?? (catalog === "anilist" ? number : undefined);
  if (tmdb) keys.add(`tmdb:${title.type}:${tmdb}`);
  if (anilist) keys.add(`anilist:${anilist}`);
  if (externalIds?.imdbId) keys.add(`imdb:${externalIds.imdbId}`);
  if (!number) keys.add(title.id);
  const name = foldTitle(title.title);
  if (name) keys.add(`name:${title.type}:${name}`);
  return [...keys];
}
