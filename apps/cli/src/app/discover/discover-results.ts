import type { Container } from "@/container";
import { titleKeys } from "@/domain/catalog/title-keys";
import type { SearchResult, TitleInfo } from "@/domain/types";
import {
  resultEnrichmentKey,
  type ResultEnrichment,
} from "@/services/catalog/ResultEnrichmentService";
import { hiddenTitles } from "@/services/persistence/hidden-titles";
import { loadYoutubeRecommendations } from "@/services/youtube/YoutubeRecommendationService";

import { buildDiscoverSections } from "./discover-sections";
import { clearDiscoveryListCache, loadDiscoverySection } from "./discovery-lists";

export type DiscoverResultBundle = {
  readonly results: readonly SearchResult[];
  readonly subtitle: string;
  readonly emptyMessage: string;
  readonly errorMessage?: string;
};

export async function loadDiscoverResults(
  container: Pick<
    Container,
    | "recommendationService"
    | "stateManager"
    | "historyRepository"
    | "providerRegistry"
    | "config"
    | "resultEnrichmentService"
  >,
  options?: { refresh?: boolean; light?: boolean },
): Promise<DiscoverResultBundle> {
  if (options?.refresh) {
    await container.recommendationService.clearCache();
    clearDiscoveryListCache();
  }
  const mode = container.stateManager.getState().mode;
  if (mode === "youtube") {
    return loadYoutubeDiscoverResults(container, options);
  }

  const sections = await buildDiscoverSections(container, { light: options?.light });
  const discoverMode = container.config.discoverMode;
  const itemLimit = Math.max(6, Math.min(80, container.config.discoverItemLimit || 24));
  const lanes = sections.map((section) =>
    section.items
      .filter((item) => shouldIncludeDiscoverItem(discoverMode, mode, item))
      .map((item): SearchResult => ({ ...item, pickReason: section.label })),
  );
  // Picks from each title take turns, so the first screen shows the range.
  // What is popular comes after them.
  const personal = lanes.slice(0, -1);
  const longest = Math.max(0, ...personal.map((lane) => lane.length));
  const ordered = [
    ...Array.from({ length: longest }, (_, turn) =>
      personal.flatMap((lane) => lane[turn] ?? []),
    ).flat(),
    ...(lanes.at(-1) ?? []),
  ];
  const seen = new Set<string>();
  const picks = ordered
    .filter((item) => {
      const key = `${item.type}:${item.id}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .slice(0, itemLimit);

  return finalizeDiscoverResults(container, picks, mode);
}

async function loadYoutubeDiscoverResults(
  container: Pick<
    Container,
    "historyRepository" | "config" | "resultEnrichmentService" | "stateManager"
  >,
  options?: { light?: boolean },
): Promise<DiscoverResultBundle> {
  const itemLimit = Math.max(6, Math.min(80, container.config.discoverItemLimit || 24));
  const historySeeds = container.historyRepository.listLatestByTitle(40).slice(0, 20);
  const seedRow = historySeeds.find(
    (row) =>
      row.mediaKind === "video" ||
      row.providerId === "youtube" ||
      Boolean(row.externalIds?.youtubeId || row.externalIds?.youtubeChannelId),
  );

  let items: readonly SearchResult[] = [];
  if (seedRow && !options?.light) {
    const title = {
      id: seedRow.titleId,
      name: seedRow.title,
      type: "movie",
      externalIds: seedRow.externalIds,
    } as TitleInfo;
    items = await loadYoutubeRecommendations({ title, historySeeds }).catch(() => []);
  }
  if (items.length === 0) {
    // Through the shared trending chain, not the raw loader: it keeps the
    // durable last-known-good list, so an Invidious outage still shows picks.
    items = await loadDiscoverySection("youtube")
      .then((section) => section.results)
      .catch((): readonly SearchResult[] => []);
  }

  const picks = items
    .filter((item) => !hiddenTitles.has(titleKeys(item, "series")))
    .slice(0, itemLimit);
  return finalizeDiscoverResults(container, picks, "youtube");
}

async function finalizeDiscoverResults(
  container: Pick<Container, "resultEnrichmentService">,
  flatten: readonly SearchResult[],
  mode: import("@/domain/types").ShellMode,
): Promise<DiscoverResultBundle> {
  const enrichments = await container.resultEnrichmentService
    .enrichResults(flatten)
    .catch(() => new Map<string, ResultEnrichment>());
  const enriched = flatten.map((result) => applyResultEnrichment(result, enrichments));
  return {
    results: enriched,
    subtitle: mode === "youtube" ? "Videos for you" : "For you",
    emptyMessage: "Nothing to suggest yet. Watch something and picks follow from it.",
  };
}

function applyResultEnrichment(
  result: SearchResult,
  enrichments: ReadonlyMap<string, ResultEnrichment>,
): SearchResult {
  const enrichment = enrichments.get(resultEnrichmentKey(result));
  if (!enrichment || enrichment.badges.length === 0) return result;
  return {
    ...result,
    metadataSource: [
      result.metadataSource,
      enrichment.badges.map((badge) => badge.label).join(" · "),
    ]
      .filter(Boolean)
      .join(" · "),
  };
}

/**
 * Anime mode's sections are AniList anime, films included: filtering them to
 * `type === "series"` dropped every anime film from /discover, /random and
 * /surprise. Outside anime mode, "anime only" keeps series plus anything
 * classified as anime.
 */
export function shouldIncludeDiscoverItem(
  discoverMode: "auto" | "unified" | "anime-only" | "series-only",
  shellMode: import("@/domain/types").ShellMode,
  item: SearchResult,
): boolean {
  // YouTube discover uses a dedicated loader; this filter is for TMDB/AniList sections.
  if (shellMode === "youtube") return false;
  if (discoverMode === "unified") return true;
  if (discoverMode === "anime-only") {
    return shellMode === "anime" || item.type === "series" || item.isAnime === true;
  }
  if (discoverMode === "series-only") return item.type === "movie" || item.type === "series";
  return true;
}
