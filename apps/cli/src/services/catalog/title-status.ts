import type { TitleStatus } from "@/domain/catalog/title-detail";

export function mapTmdbStatus(raw: string, nextEpisodeDated: boolean): TitleStatus | undefined {
  if (raw === "released") return "released";
  if (/^(?:planned|announced|rumored|pilot|in production|post production)$/u.test(raw)) {
    return "upcoming";
  }
  // TMDB keeps "returning" from the first season to the last, on air or not.
  if (raw === "returning series") return nextEpisodeDated ? "airing" : "between-seasons";
  if (raw === "ended" || raw === "canceled" || raw === "cancelled") return "released";
  return undefined;
}

export function mapAniListStatus(raw: string): TitleStatus | undefined {
  if (raw === "finished") return "released";
  if (raw === "releasing") return "airing";
  if (raw === "not_yet_released") return "upcoming";
  if (raw === "cancelled") return "released";
  return undefined;
}
