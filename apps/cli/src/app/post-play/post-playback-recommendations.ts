import { buildDiscoverSections, shortTitle } from "@/app/discover/discover-sections";
import { loadDiscoveryList } from "@/app/discover/discovery-lists";
import { readSeenTitles } from "@/app/discover/seen-titles";
import type { Container } from "@/container";
import type { SearchResult, ShellMode, TitleInfo } from "@/domain/types";
import { loadAnimeRecommendationsForMedia } from "@/services/catalog/CatalogDiscoveryService";
import { loadYoutubeRecommendations } from "@/services/youtube/YoutubeRecommendationService";

export interface PostPlaybackRecommendationItem {
  readonly id: string;
  readonly type: SearchResult["type"];
  readonly sourceId?: string;
  readonly title: string;
  readonly titleAliases?: SearchResult["titleAliases"];
  readonly year?: string;
  readonly overview?: string;
  readonly posterPath?: string | null;
  readonly episodeCount?: number;
  /** What this came from, as a heading: "More like Severance". */
  readonly pickReason?: string;
  readonly externalIds?: SearchResult["externalIds"];
  readonly channelId?: string;
  readonly channelTitle?: string;
  readonly resultKind?: SearchResult["resultKind"];
}

/** Map post-play items into the shell rail shape (structurally compatible). */
export function postPlaybackRecommendationItemsToRailItems(
  items: readonly PostPlaybackRecommendationItem[],
): readonly PostPlaybackRecommendationItem[] {
  return items.map((item) => ({
    id: item.id,
    title: item.title,
    type: item.type,
    ...(item.sourceId ? { sourceId: item.sourceId } : {}),
    ...(item.titleAliases ? { titleAliases: item.titleAliases } : {}),
    ...(item.year ? { year: item.year } : {}),
    ...(item.overview ? { overview: item.overview } : {}),
    ...(item.posterPath !== undefined ? { posterPath: item.posterPath } : {}),
    ...(item.episodeCount ? { episodeCount: item.episodeCount } : {}),
    ...(item.pickReason ? { pickReason: item.pickReason } : {}),
    ...(item.externalIds ? { externalIds: item.externalIds } : {}),
    ...(item.channelId ? { channelId: item.channelId } : {}),
    ...(item.channelTitle ? { channelTitle: item.channelTitle } : {}),
    ...(item.resultKind ? { resultKind: item.resultKind } : {}),
  }));
}

export function seedPostPlaybackRecommendationItems({
  enabled,
  currentTitle,
  prefetchedItems,
}: {
  readonly enabled: boolean;
  readonly currentTitle: string;
  readonly prefetchedItems: readonly SearchResult[] | null;
}): readonly PostPlaybackRecommendationItem[] {
  if (!enabled || !prefetchedItems?.length) return [];
  return dedupeRecommendationItems(prefetchedItems, currentTitle);
}

/**
 * How the post-play loop should load recommendations when the synchronous seed
 * is empty (e.g. starting from history, where nothing was prefetched):
 *
 * - `skip`     — seed already has items, the rail is disabled, or we already
 *                attempted a load this session. Nothing to do.
 * - `block`    — we might immediately auto-continue into the top recommendation
 *                (end of series, autoplay-recommendations on), so we briefly
 *                await a load to make that decision.
 * - `background` — the menu just needs the cosmetic rail; never block first
 *                paint. Load asynchronously and pick the items up on a later
 *                loop iteration. This is what makes from-history episode
 *                completion paint instantly instead of waiting on a fresh fetch.
 */
export type PostPlaybackRecommendationLoadMode = "skip" | "block" | "background";

export function resolvePostPlaybackRecommendationLoadMode(input: {
  readonly seedCount: number;
  readonly railEnabled: boolean;
  readonly alreadyAttempted: boolean;
  readonly autoContinueIntoRecommendationPossible: boolean;
}): PostPlaybackRecommendationLoadMode {
  if (input.seedCount > 0 || !input.railEnabled || input.alreadyAttempted) return "skip";
  return input.autoContinueIntoRecommendationPossible ? "block" : "background";
}

type RecommendationRailContainer = Pick<
  Container,
  | "recommendationService"
  | "historyRepository"
  | "stateManager"
  | "providerRegistry"
  | "config"
  | "diagnosticsService"
>;

/**
 * Orchestrates the post-play recommendation rail across post-play menu
 * iterations. Owns the cross-iteration cache (`loaded`) and the single
 * background-load guard (`inFlight`) that previously lived as loose `let`
 * bindings inside PlaybackPhase.execute, so the menu loop can just ask for the
 * rail items each pass without re-implementing the seed/block/background policy.
 *
 * `now`, `sleep`, and `load` are injectable so the block-vs-background timing
 * policy can be unit-tested without real timers or a live recommendation fetch.
 */
export class PostPlaybackRecommendationRail {
  private loaded: readonly PostPlaybackRecommendationItem[] | null = null;
  private inFlight = false;
  /** True after any block/background load is started (including timed-out block). */
  private loadStarted = false;
  private readonly listeners = new Set<() => void>();

  constructor(
    private readonly deps: {
      readonly container: RecommendationRailContainer;
      readonly title: TitleInfo;
      readonly budgetMs: number;
      readonly now?: () => number;
      readonly sleep?: (ms: number) => Promise<void>;
      readonly load?: (mode: ShellMode) => Promise<readonly PostPlaybackRecommendationItem[]>;
    },
  ) {}

  /** True once a live load has been attempted this post-play session. */
  get attempted(): boolean {
    return this.loadStarted;
  }

  /** Cached background/block load result, if any. */
  get loadedItems(): readonly PostPlaybackRecommendationItem[] | null {
    return this.loaded;
  }

  /** Notified when a background load finishes and cached items are ready. */
  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private notifyLoaded(): void {
    for (const listener of this.listeners) listener();
  }

  /**
   * Returns the rail items to render this iteration: the synchronous seed,
   * upgraded to a blocking load only when an auto-continue decision needs it,
   * otherwise filled in the background and picked up on a later iteration.
   */
  async resolveRailItems(input: {
    readonly mode: ShellMode;
    readonly prefetchedItems: readonly SearchResult[] | null;
    readonly autoContinueIntoRecommendationPossible: boolean;
  }): Promise<readonly PostPlaybackRecommendationItem[]> {
    const { container, title, budgetMs } = this.deps;
    const now = this.deps.now ?? Date.now;
    const sleep = this.deps.sleep ?? ((ms: number) => Bun.sleep(ms));
    const load =
      this.deps.load ??
      ((mode: ShellMode) => loadPostPlaybackRecommendationItems(container, title, mode, null));

    const seedStartedAtMs = now();
    let railItems = seedPostPlaybackRecommendationItems({
      enabled: container.config.recommendationRailEnabled,
      currentTitle: title.name,
      prefetchedItems: input.prefetchedItems,
    });
    container.diagnosticsService.record({
      category: "playback",
      operation: "post-playback.recommendations.seed",
      message: "Post-playback recommendations seeded for first paint",
      context: {
        titleId: title.id,
        mode: input.mode,
        itemCount: railItems.length,
        elapsedMs: now() - seedStartedAtMs,
        prefetched: Boolean(input.prefetchedItems?.length),
      },
    });

    if (container.config.offlineMode || title.launchSource === "offline-library") {
      return railItems;
    }

    const loadMode = resolvePostPlaybackRecommendationLoadMode({
      seedCount: railItems.length,
      railEnabled: container.config.recommendationRailEnabled,
      alreadyAttempted: this.loadStarted,
      autoContinueIntoRecommendationPossible: input.autoContinueIntoRecommendationPossible,
    });

    if (loadMode === "block") {
      this.loadStarted = true;
      const loadStartedAtMs = now();
      let timedOut = false;
      const loadPromise = load(input.mode).catch(
        () => [] as readonly PostPlaybackRecommendationItem[],
      );
      const raced = await Promise.race([
        loadPromise.then((items) => ({ timedOut: false as const, items })),
        sleep(budgetMs).then(() => ({
          timedOut: true as const,
          items: [] as readonly PostPlaybackRecommendationItem[],
        })),
      ]);
      timedOut = raced.timedOut;
      if (timedOut) {
        // Do not lock loaded=[] — keep the in-flight load and upgrade in background
        // so multi-hop YouTube Invidious fetches can still fill the rail.
        if (!this.inFlight) {
          this.inFlight = true;
          void loadPromise.then((items) => {
            this.loaded = items;
            this.inFlight = false;
            this.notifyLoaded();
            container.diagnosticsService.record({
              category: "playback",
              operation: "post-playback.recommendations.background",
              message: "Post-playback recommendations finished after block timeout",
              context: {
                titleId: title.id,
                mode: input.mode,
                itemCount: items.length,
                elapsedMs: now() - loadStartedAtMs,
              },
            });
            return items;
          });
        }
      } else {
        this.loaded = raced.items;
      }
      container.diagnosticsService.record({
        category: "playback",
        operation: "post-playback.recommendations.load",
        message: "Post-playback recommendations loaded before auto-continue decision",
        context: {
          titleId: title.id,
          mode: input.mode,
          itemCount: this.loaded?.length ?? 0,
          elapsedMs: now() - loadStartedAtMs,
          timedOut,
        },
      });
    } else if (loadMode === "background" && !this.inFlight) {
      this.loadStarted = true;
      this.inFlight = true;
      const loadStartedAtMs = now();
      void load(input.mode)
        .catch(() => [] as readonly PostPlaybackRecommendationItem[])
        .then((items) => {
          this.loaded = items;
          this.inFlight = false;
          this.notifyLoaded();
          container.diagnosticsService.record({
            category: "playback",
            operation: "post-playback.recommendations.background",
            message: "Post-playback recommendations loaded in the background",
            context: {
              titleId: title.id,
              mode: input.mode,
              itemCount: items.length,
              elapsedMs: now() - loadStartedAtMs,
            },
          });
          return items;
        });
    }

    if (this.loaded && this.loaded.length > 0) {
      railItems = this.loaded;
    }
    return railItems;
  }
}

export async function loadPostPlaybackRecommendationNames(
  container: Pick<
    Container,
    "recommendationService" | "historyRepository" | "stateManager" | "providerRegistry"
  >,
  title: TitleInfo,
  mode: ShellMode,
  prefetchedItems: readonly SearchResult[] | null,
): Promise<readonly string[]> {
  const items = await loadPostPlaybackRecommendationItems(container, title, mode, prefetchedItems);
  return items.map((item) => item.title);
}

export async function loadPostPlaybackRecommendationItems(
  container: Pick<
    Container,
    "recommendationService" | "historyRepository" | "stateManager" | "providerRegistry"
  >,
  title: TitleInfo,
  mode: ShellMode,
  prefetchedItems: readonly SearchResult[] | null,
): Promise<readonly PostPlaybackRecommendationItem[]> {
  if (prefetchedItems && prefetchedItems.length > 0) {
    return dedupeRecommendationItems(prefetchedItems, title.name);
  }

  if (mode === "youtube") {
    const historySeeds = container.historyRepository.listLatestByTitle(40).slice(0, 20);
    return loadYoutubeRecommendations({ title, historySeeds })
      .then((items) => dedupeRecommendationItems(items, title.name))
      .catch(() => []);
  }

  // Similar titles first: what just ended is the best guess at what is next.
  const alike = dedupeRecommendationItems(
    await loadPicksLike(container, title, mode).catch(() => []),
    title.name,
  );
  if (alike.length > 0) return alike;

  if (mode === "anime") {
    const { isNew } = readSeenTitles(container);
    return loadDiscoveryList("anime")
      .then((items) => dedupeRecommendationItems(items.filter(isNew), title.name))
      .then((items) => items.map((item) => ({ ...item, pickReason: POPULAR })))
      .catch(() => []);
  }
  return buildDiscoverSections(container, { light: true })
    .then((sections) =>
      sections.flatMap((section) =>
        section.items.map((item) => ({ ...item, pickReason: section.label })),
      ),
    )
    .then((items) => dedupeRecommendationItems(items, title.name))
    .catch(() => []);
}

const POPULAR = "Popular this week";

/** Titles like this one that are not in the history and were not turned down. */
export async function loadPicksLike(
  container: Parameters<typeof readSeenTitles>[0] & Pick<Container, "recommendationService">,
  title: TitleInfo,
  mode: ShellMode,
): Promise<readonly SearchResult[]> {
  const similar = await loadSimilarTitles(container, title, mode);
  const { isNew } = readSeenTitles(container);
  const pickReason = `More like ${shortTitle(title.name)}`;
  return similar.filter(isNew).map((item) => ({ ...item, pickReason }));
}

async function loadSimilarTitles(
  container: Pick<Container, "recommendationService">,
  title: TitleInfo,
  mode: ShellMode,
): Promise<readonly SearchResult[]> {
  if (mode === "anime") {
    return loadAnimeRecommendationsForMedia(title.externalIds?.anilistId ?? title.id);
  }
  const tmdbId = title.externalIds?.tmdbId ?? /^(?:tmdb:)?(\d+)$/u.exec(title.id)?.[1];
  if (!tmdbId) return [];
  return (await container.recommendationService.getForTitle(tmdbId, title.type)).items;
}

function dedupeRecommendationItems(
  items: readonly SearchResult[],
  currentTitle: string,
): readonly PostPlaybackRecommendationItem[] {
  const current = normalizeRecommendationName(currentTitle);
  const seen = new Set<string>();
  const out: PostPlaybackRecommendationItem[] = [];
  for (const item of items) {
    const trimmed = item.title.trim();
    const normalized = normalizeRecommendationName(trimmed);
    if (!item.id.trim() || !trimmed || normalized === current || seen.has(normalized)) continue;
    seen.add(normalized);
    out.push({
      id: item.id,
      type: item.type,
      ...(item.metadataSource ? { sourceId: item.metadataSource } : {}),
      title: trimmed,
      ...(item.titleAliases ? { titleAliases: item.titleAliases } : {}),
      year: item.year,
      overview: item.overview,
      posterPath: item.posterPath,
      ...(item.episodeCount ? { episodeCount: item.episodeCount } : {}),
      ...(item.pickReason ? { pickReason: item.pickReason } : {}),
      ...(item.externalIds ? { externalIds: item.externalIds } : {}),
      ...(item.channelId ? { channelId: item.channelId } : {}),
      ...(item.channelTitle ? { channelTitle: item.channelTitle } : {}),
      ...(item.resultKind ? { resultKind: item.resultKind } : {}),
    });
    if (out.length >= 8) break;
  }
  return out;
}

function normalizeRecommendationName(name: string): string {
  return name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ");
}
