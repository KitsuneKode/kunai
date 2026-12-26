import { isProviderEnabled } from "@/domain/provider/provider-switches";
import type { ProviderMetadata, ShellMode, TitleInfo } from "@/domain/types";
import {
  buildFirstSeenRank,
  resolveProviderCatalogIdentity,
  resolveProviderId,
  resolveProviderLaneFromModule,
  type CoreProviderManifest,
  type ProviderEngine,
} from "@kunai/core";
import type { MediaKind } from "@kunai/types";

import { createProviderFromModule, type Provider } from "./Provider";
import { providerLaneMatchesMode, shellModeToProviderLane } from "./provider-lane";
import { titleToCoreIdentity } from "./stream-request-adapter";

export interface ProviderRegistry {
  get(id: string): Provider | undefined;
  getManifest(id: string): CoreProviderManifest | undefined;
  getAll(): Provider[];
  /**
   * Every registered provider, including user-disabled ones. Settings and
   * diagnostics use this so a switched-off provider stays visible and
   * re-enableable; resolve/search/pickers use the filtered `getAll`.
   */
  getAllRegistered(): Provider[];
  getAllIds(): string[];
  getCompatible(title: TitleInfo, mode?: ShellMode): Provider[];
  getDefault(isAnime: boolean): Provider;
  getDefaultForMode(mode: ShellMode): Provider;
  getMetadata(id: string): ProviderMetadata | undefined;
  setPriority(options: ProviderRegistryOptions): void;
  /** Reconcile registered providers with live additions/removals on the engine. */
  syncModules(): void;
}

export interface ProviderRegistryOptions {
  readonly providerPriority?: readonly string[];
  readonly animeProviderPriority?: readonly string[];
  readonly youtubeProviderPriority?: readonly string[];
  /**
   * Provider ids the user switched off. Manual exclusions are never ignored,
   * including when no enabled provider remains in a lane.
   */
  readonly disabledProviderIds?: readonly string[];
}

export class ProviderRegistryImpl implements ProviderRegistry {
  private readonly providersById = new Map<string, Provider>();
  private seriesRank = new Map<string, number>();
  private animeRank = new Map<string, number>();
  private youtubeRank = new Map<string, number>();

  constructor(
    private readonly engine: ProviderEngine,
    private options: ProviderRegistryOptions = {},
    /**
     * Runtime admission for ids that can go live or dark without a restart —
     * installed Stremio addons while the experimental feature is off. Manual
     * `disabledProviderIds` switches are untouched by it.
     */
    private readonly isAvailable: (id: string) => boolean = () => true,
  ) {
    this.rebuildPriorityRanks();
    this.syncModules();
  }

  syncModules(): void {
    const liveIds = new Set(this.engine.modules.map((module) => module.manifest.id));
    for (const id of this.providersById.keys()) {
      if (!liveIds.has(id)) this.providersById.delete(id);
    }
    for (const module of this.engine.modules) {
      if (!this.providersById.has(module.manifest.id)) {
        this.registerModule(module);
      }
    }
  }

  private registerModule(module: ProviderEngine["modules"][number]): void {
    const lane = resolveProviderLaneFromModule(module);
    const shellMode: ShellMode =
      lane === "youtube" ? "youtube" : lane === "anime" ? "anime" : "series";
    const provider = createProviderFromModule(module, {
      mode: shellMode,
      search: module.search
        ? async (query, opts, signal?) => {
            if (!isProviderEnabled(this.options.disabledProviderIds, module.providerId))
              return null;
            const results = await module.search?.(
              {
                query,
                preferredAudioLanguage: opts.audioPreference,
                preferredSubtitleLanguage: opts.subtitlePreference,
                preferredResultKind: opts.resultKind,
              },
              this.engine.createRuntimeContext(module.providerId, signal),
            );
            if (!results) return null;
            return results.map((r): import("@/domain/types").SearchResult => ({
              id: r.id,
              type: r.type,
              title: r.title,
              titleAliases: [
                ...(r.englishTitle ? [{ kind: "english" as const, value: r.englishTitle }] : []),
                ...(r.nativeTitle ? [{ kind: "native" as const, value: r.nativeTitle }] : []),
                ...(r.altNames ?? [])
                  .slice(0, 3)
                  .map((v) => ({ kind: "synonym" as const, value: v })),
              ],
              year: r.year ?? "",
              overview: r.overview ?? "",
              posterPath: r.posterPath ?? null,
              posterSource: r.posterPath ? ("provider" as const) : undefined,
              metadataSource: r.metadataSource,
              rating: r.rating ?? null,
              popularity: r.popularity ?? null,
              episodeCount: r.episodeCount,
              availableAudioModes: r.availableAudioModes,
              subtitleAvailability: r.subtitleAvailability,
              externalIds: r.externalIds,
              release: r.release,
              artwork: r.artwork,
              languageEvidence: r.languageEvidence,
              durationSeconds: r.durationSeconds,
              channelTitle: r.channelTitle,
              channelId: r.channelId,
              viewCount: r.viewCount,
              publishedAt: r.publishedAt,
              liveStatus: r.liveStatus,
              premium: r.premium,
              paid: r.paid,
              resultKind: r.resultKind,
            }));
          }
        : undefined,
      listEpisodes: module.listEpisodes
        ? async (request, signal?) => {
            if (!isProviderEnabled(this.options.disabledProviderIds, module.providerId))
              return null;
            // Build the title exactly as `resolve` does. Hand-rolling
            // `{id, kind, title}` here dropped externalIds/anilistId/tmdbId, so
            // AllAnime's AniList->native bridge and Miruro's numeric-id lookup
            // had nothing to read and episode listing only worked when the raw
            // session id happened to already be native.
            const kindOverride: MediaKind = module.manifest.mediaKinds.includes("anime")
              ? "anime"
              : module.manifest.mediaKinds.includes("video")
                ? "video"
                : request.title.type;
            const episodes = await module.listEpisodes?.(
              {
                title: titleToCoreIdentity(
                  request.title,
                  shellMode,
                  resolveProviderCatalogIdentity(module.manifest),
                  module.providerId,
                  kindOverride,
                ),
                ...(request.audioPreference !== undefined
                  ? { preferredAudioLanguage: request.audioPreference }
                  : {}),
                ...(request.subtitlePreference !== undefined
                  ? { preferredSubtitleLanguage: request.subtitlePreference }
                  : {}),
              },
              this.engine.createRuntimeContext(module.providerId, signal),
            );
            if (!episodes) return null;
            return episodes.map((ep) => ({
              index: ep.index,
              number: ep.number,
              label: ep.label,
              providerEpisodeIdentity: ep.providerEpisodeIdentity,
              name: ep.name,
              mark: ep.mark,
              detail: ep.detail,
              previewImageUrl: ep.artwork?.thumbnailUrl,
              airDate: ep.release?.airDate,
              overview: ep.detail,
              externalIds: ep.externalIds,
              release: ep.release,
              artwork: ep.artwork,
              totalEpisodeCount: ep.totalEpisodeCount,
            }));
          }
        : undefined,
    });
    this.providersById.set(module.manifest.id, provider);
  }

  get(id: string): Provider | undefined {
    const resolved = resolveProviderId(id);
    if (!this.isAvailable(resolved)) return undefined;
    return this.providersById.get(resolved);
  }

  getManifest(id: string): CoreProviderManifest | undefined {
    if (!this.isAvailable(id)) return undefined;
    return this.engine.getManifest(id);
  }

  getAll(): Provider[] {
    const sorted = this.sortByPriority(this.registered());
    const disabled = this.options.disabledProviderIds;
    if (!disabled || disabled.length === 0) return sorted;
    return this.enabledInLane(sorted);
  }

  getAllRegistered(): Provider[] {
    return this.sortByPriority(this.registered());
  }

  getAllIds(): string[] {
    return this.engine.getProviderIds().filter((id) => this.isAvailable(id));
  }

  /** Registered providers the runtime may actually use right now. */
  private registered(): Provider[] {
    return [...this.providersById.values()].filter((provider) =>
      this.isAvailable(provider.metadata.id),
    );
  }

  getCompatible(title: TitleInfo, mode?: ShellMode): Provider[] {
    return this.getAll().filter((provider) => {
      if (mode && !providerLaneMatchesMode(provider.metadata.providerLane, mode)) {
        return false;
      }
      return provider.canHandle(title);
    });
  }

  getDefault(isAnime: boolean): Provider {
    return this.getDefaultForMode(isAnime ? "anime" : "series");
  }

  getDefaultForMode(mode: ShellMode): Provider {
    const lane = shellModeToProviderLane(mode);
    const registeredInLane = this.sortByPriority(
      this.registered().filter((provider) => provider.metadata.providerLane === lane),
    );
    const laneProviders = this.enabledInLane(registeredInLane);
    const laneProviderSet = new Set(laneProviders);
    const preferred = this.getPriorityForLane(lane)
      .map((providerId) => this.providersById.get(resolveProviderId(providerId)))
      .find(
        (provider) =>
          provider && provider.metadata.providerLane === lane && laneProviderSet.has(provider),
      );

    if (preferred) return preferred;

    // A lane the user switched off entirely still needs an identity for
    // session labels, search routing and prefetch callers — they run on the
    // render path and must not throw. The handle is inert: search/listEpisodes
    // return null and resolve admission excludes it, so nothing is re-enabled.
    const fallback = laneProviders[0] ?? registeredInLane[0];
    if (!fallback) {
      throw new Error(`No providers available for mode: ${mode}`);
    }
    return fallback;
  }

  getMetadata(id: string): ProviderMetadata | undefined {
    const resolved = resolveProviderId(id);
    if (!this.isAvailable(resolved)) return undefined;
    return this.providersById.get(resolved)?.metadata;
  }

  setPriority(options: ProviderRegistryOptions): void {
    this.options = {
      providerPriority: options.providerPriority ?? this.options.providerPriority,
      animeProviderPriority: options.animeProviderPriority ?? this.options.animeProviderPriority,
      youtubeProviderPriority:
        options.youtubeProviderPriority ?? this.options.youtubeProviderPriority,
      disabledProviderIds: options.disabledProviderIds ?? this.options.disabledProviderIds,
    };
    this.rebuildPriorityRanks();
  }

  /** Manual switches remain authoritative even when a lane becomes empty. */
  private enabledInLane(providers: readonly Provider[]): Provider[] {
    const disabled = this.options.disabledProviderIds;
    if (!disabled || disabled.length === 0) return [...providers];
    const kept = providers.filter((provider) => isProviderEnabled(disabled, provider.metadata.id));
    return kept;
  }

  private sortByPriority(providers: readonly Provider[]): Provider[] {
    return [...providers].sort((a, b) => {
      const aRank = this.rankForProvider(a);
      const bRank = this.rankForProvider(b);
      return (aRank ?? Number.MAX_SAFE_INTEGER) - (bRank ?? Number.MAX_SAFE_INTEGER);
    });
  }

  private rankForProvider(provider: Provider): number | undefined {
    const lane = provider.metadata.providerLane;
    if (lane === "anime") return this.animeRank.get(provider.metadata.id);
    if (lane === "youtube") return this.youtubeRank.get(provider.metadata.id);
    return this.seriesRank.get(provider.metadata.id);
  }

  private getPriorityForLane(lane: ReturnType<typeof shellModeToProviderLane>): readonly string[] {
    if (lane === "anime") return this.options.animeProviderPriority ?? [];
    if (lane === "youtube") return this.options.youtubeProviderPriority ?? [];
    return this.options.providerPriority ?? [];
  }

  private rebuildPriorityRanks(): void {
    this.seriesRank = buildFirstSeenRank(this.options.providerPriority);
    this.animeRank = buildFirstSeenRank(this.options.animeProviderPriority);
    this.youtubeRank = buildFirstSeenRank(this.options.youtubeProviderPriority);
  }
}

export function createProviderRegistry(
  engine: ProviderEngine,
  options?: ProviderRegistryOptions,
  isAvailable?: (id: string) => boolean,
): ProviderRegistry {
  return new ProviderRegistryImpl(engine, options, isAvailable);
}
