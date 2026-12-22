// Which picture stands for a title: the season being watched, else the series

import type { TitleDetail } from "@/domain/catalog/title-detail";

/**
 * Season-aware key art: prefer the season poster, then the series poster, then a
 * caller fallback (e.g. the title's own posterUrl), then the backdrop.
 */
export function resolveSeasonAwarePosterUrl(input: {
  readonly titleDetail?: TitleDetail;
  readonly season?: number;
  readonly fallbackPosterUrl?: string;
}): string | undefined {
  const art = input.titleDetail?.artwork;
  if (input.season !== undefined && art?.seasonPosters?.[input.season]) {
    return art.seasonPosters[input.season];
  }
  return art?.poster ?? input.fallbackPosterUrl ?? art?.backdrop;
}
