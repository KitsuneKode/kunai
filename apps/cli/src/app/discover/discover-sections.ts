import { loadDiscoverySection } from "@/app/discover/discovery-lists";
import type { Container } from "@/container";
import { formatRelativeAge } from "@/domain/relative-age";
import type { SearchResult } from "@/domain/types";
import { loadAnimeRecommendationsForMedia } from "@/services/catalog/CatalogDiscoveryService";
import { historyContentType, isFinished } from "@/services/continuation/history-progress";
import type { RecommendationSection } from "@/services/recommendations/RecommendationService";
import type { HistoryProgress } from "@kunai/storage";

import { readSeenTitles } from "./seen-titles";

export type DiscoverSectionsOptions = {
  /** Only what is popular, for surfaces that do not need the personal picks. */
  readonly light?: boolean;
  /** Picks change once a day, by this clock. */
  readonly now?: number;
  readonly isHidden?: (keys: readonly string[]) => boolean;
  /** Network seams, defaulting to the live catalog loaders. */
  readonly loaders?: {
    readonly trending?: typeof loadDiscoverySection;
    readonly animeSimilar?: typeof loadAnimeRecommendationsForMedia;
  };
};

/**
 * What to put in front of someone who has not decided: picks that follow from
 * what they watched lately, then what is popular. Nothing they already started
 * and nothing they said no to. A missing source just leaves its section out.
 */
export async function buildDiscoverSections(
  container: Pick<
    Container,
    "historyRepository" | "recommendationService" | "stateManager" | "providerRegistry"
  >,
  options: DiscoverSectionsOptions = {},
): Promise<readonly RecommendationSection[]> {
  const mode = container.stateManager.getState().mode;
  const lane = mode === "anime" ? "anime" : "series";
  const day = Math.floor((options.now ?? Date.now()) / DAY_MS);
  const { watched, isNew } = readSeenTitles(container, options.isHidden);

  const seeds = options.light
    ? []
    : seedsForDay(
        watched.filter((entry) => catalogId(entry, lane) !== undefined && saidSomething(entry)),
        day,
      );
  const similar = options.loaders?.animeSimilar ?? loadAnimeRecommendationsForMedia;
  const loadSimilar = async (entry: HistoryProgress): Promise<readonly SearchResult[]> => {
    const id = catalogId(entry, lane);
    if (!id) return [];
    if (lane === "anime") return similar(id);
    return (await container.recommendationService.getForTitle(id, historyContentType(entry))).items;
  };

  let outage: Error | undefined;
  const [trending, ...because] = await Promise.all([
    (options.loaders?.trending ?? loadDiscoverySection)(mode)
      .catch((error: Error) => {
        outage = error;
        return { results: [], staleSince: undefined };
      })
      .then((section): RecommendationSection => {
        const popular: RecommendationSection = {
          label: "Popular this week",
          reason: "trending",
          items: section.results.filter(isNew),
        };
        return section.staleSince === undefined
          ? popular
          : { ...popular, staleSince: section.staleSince };
      }),
    ...seeds.map(async (entry): Promise<RecommendationSection> => {
      const items = await loadSimilar(entry).catch((): readonly SearchResult[] => []);
      return {
        label: `Because you ${isFinished(entry) && historyContentType(entry) === "movie" ? "finished" : "watched"} ${shortTitle(entry.title)}`,
        reason: "similar",
        items: rotate(items.filter(isNew), day * PICKS_PER_SEED).slice(0, PICKS_PER_SEED),
      };
    }),
  ]);

  const personal = because.filter((section) => section.items.length > 0);
  // Nothing at all because the catalog is down is a failure to say, not an empty taste.
  if (outage && personal.length === 0) throw outage;
  return [...personal, trending].map((section) => withFreshnessLabel(section));
}

const DAY_MS = 24 * 60 * 60 * 1000;
const SEEDS = 3;
const PICKS_PER_SEED = 5;
/** Older than this and "because you watched" reads as a surprise. */
const RECENT_TITLES = 9;

/** The newest title always leads; the other seeds take turns, so each day differs. */
function seedsForDay(watched: readonly HistoryProgress[], day: number): readonly HistoryProgress[] {
  const [newest, ...older] = watched.slice(0, RECENT_TITLES);
  if (!newest) return [];
  return [newest, ...rotate(older, day * (SEEDS - 1)).slice(0, SEEDS - 1)];
}

function rotate<T>(items: readonly T[], by: number): readonly T[] {
  if (items.length === 0) return items;
  const start = by % items.length;
  return [...items.slice(start), ...items.slice(0, start)];
}

/** A few minutes of a first episode is not a taste. */
function saidSomething(entry: HistoryProgress): boolean {
  return isFinished(entry) || (entry.episode ?? 1) > 1 || entry.positionSeconds >= TASTE_SECONDS;
}
const TASTE_SECONDS = 10 * 60;

/** The number this lane's catalog knows the title by, if it has one. */
function catalogId(entry: HistoryProgress, lane: "anime" | "series"): string | undefined {
  const known = lane === "anime" ? entry.externalIds?.anilistId : entry.externalIds?.tmdbId;
  if (known) return known;
  return new RegExp(`^(?:${lane === "anime" ? "anilist" : "tmdb"}:)?(\\d+)$`).exec(
    entry.titleId,
  )?.[1];
}

/**
 * A list served from the last good answer says so: "Popular this week ·
 * updated 3h ago". Without it a stale list during an outage passes for live.
 */
export function withFreshnessLabel(
  section: RecommendationSection,
  now: number = Date.now(),
): RecommendationSection {
  if (section.staleSince === undefined) return section;
  const age = formatRelativeAge(section.staleSince, now);
  return age ? { ...section, label: `${section.label} · updated ${age}` } : section;
}

/** "Frieren: Beyond Journey's End" is Frieren to anyone who watched it. */
export function shortTitle(title: string): string {
  const [name = title] = title.split(/: | - /);
  return name.length >= 4 ? name : title;
}
