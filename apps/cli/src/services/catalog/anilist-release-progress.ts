import type { JsonValue, ReleaseNewSeason } from "@kunai/types";

import type { CatalogSeriesReleaseProgress } from "./release-progress";

type PostAniList = <T>(
  body: { readonly query: string; readonly variables?: Readonly<Record<string, JsonValue>> },
  signal?: AbortSignal,
) => Promise<T | null>;

type AniListReleaseMedia = {
  readonly id?: number;
  readonly episodes?: number | null;
  readonly status?: string | null;
  readonly nextAiringEpisode?: {
    readonly airingAt?: number | null;
    readonly episode?: number | null;
  } | null;
  readonly relations?: { readonly edges?: readonly AniListRelationEdge[] | null } | null;
};

type AniListAiredEpisode = {
  readonly mediaId?: number | null;
  readonly episode?: number | null;
  readonly airingAt?: number | null;
};

/** The newest and next episode of each anime, and the season after it. */
export async function loadAniListReleaseProgressBatch(
  post: PostAniList,
  titleIds: readonly string[],
  signal?: AbortSignal,
): Promise<ReadonlyMap<string, CatalogSeriesReleaseProgress | null>> {
  const ids = titleIds.map(Number).filter(Number.isFinite);
  if (ids.length === 0) return new Map();
  // `aired` is the newest episodes across every title. A title's own
  // `airingSchedule` lists the oldest first and cannot be sorted.
  const query = `query($ids:[Int]){Page(perPage:50){media(id_in:$ids,type:ANIME){id episodes status nextAiringEpisode{airingAt episode} relations{edges{relationType node{id type status episodes title{romaji english} startDate{year month day} nextAiringEpisode{episode airingAt}}}}}} aired:Page(perPage:50){airingSchedules(mediaId_in:$ids,notYetAired:false,sort:TIME_DESC){mediaId episode airingAt}}}`;
  const data = await post<{
    readonly data?: {
      readonly Page?: { readonly media?: readonly AniListReleaseMedia[] } | null;
      readonly aired?: { readonly airingSchedules?: readonly AniListAiredEpisode[] } | null;
    };
  }>({ query, variables: { ids } }, signal);

  const newestAired = new Map<number, AniListAiredEpisode>();
  for (const entry of data?.data?.aired?.airingSchedules ?? []) {
    if (entry.mediaId && !newestAired.has(entry.mediaId)) newestAired.set(entry.mediaId, entry);
  }
  const progress = new Map<string, CatalogSeriesReleaseProgress | null>();
  for (const media of data?.data?.Page?.media ?? []) {
    if (!media?.id) continue;
    progress.set(String(media.id), aniListReleaseProgress(media, newestAired.get(media.id)));
  }
  return progress;
}

function aniListReleaseProgress(
  media: AniListReleaseMedia,
  newest: AniListAiredEpisode | undefined,
): CatalogSeriesReleaseProgress | null {
  const next = media.nextAiringEpisode;
  const nextEpisode = next?.episode && next.episode > 0 ? next.episode : undefined;
  const latestAiredEpisode =
    nextEpisode !== undefined
      ? nextEpisode - 1
      : media.status === "FINISHED" && media.episodes
        ? media.episodes
        : (newest?.episode ?? undefined);
  if (latestAiredEpisode === undefined) return null;

  const latestKnownReleaseAt =
    newest?.airingAt && newest.episode === latestAiredEpisode
      ? isoFromSeconds(newest.airingAt)
      : undefined;
  const newSeason = extractAniListSequelSignal(media.relations?.edges);
  const state =
    nextEpisode === undefined
      ? `${media.status === "FINISHED" ? "finished" : "waiting"}:${latestAiredEpisode}`
      : `ongoing:${nextEpisode}:${next?.airingAt ?? "-"}`;
  const sequel = newSeason
    ? `:seq${newSeason.mediaId}:${newSeason.latestAiredEpisode ?? newSeason.nextAiringEpisode ?? "-"}`
    : "";
  return {
    latestAiredEpisode,
    nextAiringEpisode: nextEpisode,
    nextAiringAt: nextEpisode && next?.airingAt ? isoFromSeconds(next.airingAt) : undefined,
    latestKnownReleaseAt,
    newSeason,
    sourceFingerprint: `anilist:${media.id}:${state}:${latestKnownReleaseAt ?? "-"}${sequel}`,
  };
}

function isoFromSeconds(seconds: number): string {
  return new Date(seconds * 1000).toISOString();
}

type AniListRelationEdge = {
  readonly relationType?: string | null;
  readonly node?: {
    readonly id?: number | null;
    readonly type?: string | null;
    readonly status?: string | null;
    readonly episodes?: number | null;
    readonly title?: { readonly romaji?: string | null; readonly english?: string | null } | null;
    readonly startDate?: {
      readonly year?: number | null;
      readonly month?: number | null;
      readonly day?: number | null;
    } | null;
    readonly nextAiringEpisode?: {
      readonly episode?: number | null;
      readonly airingAt?: number | null;
    } | null;
  } | null;
};

/**
 * Pick the immediate sequel cour from AniList relation edges: the first SEQUEL edge
 * to an ANIME node that is releasing, has aired episodes, or has a known next airing.
 * Pure — unit-tested without the network.
 */
export function extractAniListSequelSignal(
  edges: readonly AniListRelationEdge[] | null | undefined,
): ReleaseNewSeason | undefined {
  for (const edge of edges ?? []) {
    if (edge?.relationType !== "SEQUEL") continue;
    const node = edge.node;
    if (!node || typeof node.id !== "number" || node.type !== "ANIME") continue;
    const airing = node.nextAiringEpisode;
    const nextEpisode =
      typeof airing?.episode === "number" && airing.episode > 0 ? airing.episode : undefined;
    const latestAiredEpisode =
      nextEpisode !== undefined
        ? Math.max(0, nextEpisode - 1)
        : node.status === "FINISHED" && typeof node.episodes === "number" && node.episodes > 0
          ? node.episodes
          : undefined;
    const isReleasing = node.status === "RELEASING";
    if (!isReleasing && nextEpisode === undefined && (latestAiredEpisode ?? 0) <= 0) continue;
    const { year, month, day } = node.startDate ?? {};
    return {
      mediaId: node.id,
      title: node.title?.english ?? node.title?.romaji ?? undefined,
      startedAt:
        year && month && day
          ? [year, month, day].map((part) => String(part).padStart(2, "0")).join("-")
          : undefined,
      latestAiredEpisode,
      nextAiringEpisode: nextEpisode,
      nextAiringAt: airing?.airingAt ? isoFromSeconds(airing.airingAt) : undefined,
    };
  }
  return undefined;
}
