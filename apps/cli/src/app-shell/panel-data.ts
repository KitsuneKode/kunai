import type { CatalogEpisodeBounds } from "@/domain/continuation/catalog-episode-bounds";
import {
  type HistoryBucket,
  type HistoryReleaseSignal,
} from "@/domain/continuation/history-bucket";
import { type ContinueHistoryRelease } from "@/domain/continuation/history-reconciliation";
import { markCurrentLabel } from "@/domain/current-label";
import type { SessionState } from "@/domain/session/SessionState";
import type { ProviderMetadata } from "@/domain/types";
import {
  describeCatalogAnswers,
  type CatalogSourceAnswer,
} from "@/services/catalog/catalog-source-ledger";
import type { TmdbCredentialStatus } from "@/services/catalog/tmdb-proxy";
import type { ContinuationProjection } from "@/services/continuation/continuation-policy";
import { projectContinuationSurface } from "@/services/continuation/continuation-surface-policy";
import {
  buildDiagnosticsInsight,
  type BuildDiagnosticsInsightInput,
} from "@/services/diagnostics/diagnostics-insight";
import type { DiagnosticEvent } from "@/services/diagnostics/DiagnosticsStore";
import { buildRuntimeHealthSnapshot } from "@/services/diagnostics/runtime-health";
import type { RuntimeMemorySample } from "@/services/diagnostics/runtime-memory";
import { resolveDownloadFeatureState } from "@/services/download/DownloadFeature";
import type { KitsuneConfig } from "@/services/persistence/ConfigService";
import {
  formatProviderHealthBadge,
  resolveEffectiveProviderHealth,
} from "@/services/playback/provider-health-policy";
import { describePresenceConfiguration } from "@/services/presence/PresenceServiceImpl";
import type { HistoryProgress } from "@/services/storage/storage-read-models";
import type { YoutubeDiagnosticsProbe } from "@/services/youtube/youtube-diagnostics-probes";
import {
  extractYoutubeProbeFromEvents,
  formatYoutubeDiagnosticsDetail,
} from "@/services/youtube/youtube-diagnostics-probes";
import type { CapabilitySnapshot } from "@/ui";
import type { ProviderHealth, ProviderId } from "@kunai/types";

import packageJson from "../../package.json" with { type: "json" };
import { buildDiagnosticsPanelLinesFromInsight } from "./diagnostics-panel-lines";
import { providerPickerStatusFor, type ProviderPickerSources } from "./provider-picker-status";
import type { ShellPanelLine, ShellPickerOption } from "./types";

const MODE_NAMES = { series: "Series and films", anime: "Anime", youtube: "YouTube" } as const;

function modeName(mode: SessionState["mode"]): string {
  return MODE_NAMES[mode];
}

export function buildAboutPanelLines({
  config,
  state,
  capabilitySnapshot,
  sourceName = (id) => id,
}: {
  config: KitsuneConfig;
  state: SessionState;
  capabilitySnapshot?: CapabilitySnapshot | null;
  /** A source's name as shown everywhere else, from its id. */
  sourceName?: (id: string) => string;
}): readonly ShellPanelLine[] {
  const capabilityLine =
    capabilitySnapshot && capabilitySnapshot.issues.length > 0
      ? `${capabilitySnapshot.issues.length} ${capabilitySnapshot.issues.length === 1 ? "thing needs" : "things need"} attention. See /diagnostics`
      : "Everything Kunai needs is installed";
  const downloadFeature = resolveDownloadFeatureState({
    config,
    capabilities: capabilitySnapshot,
  });
  return [
    {
      label: "Version",
      // From package.json, not a literal — the hardcoded one said v0.1.0 long
      // after the package reached 0.3.0.
      detail: `v${packageJson.version}`,
    },
    {
      label: "Runs on",
      detail: `Bun ${Bun.version}`,
    },
    {
      // TMDB's terms require this notice wherever its data is shown.
      label: "Where details come from",
      detail:
        "This product uses the TMDB API but is not endorsed or certified by TMDB. Anime details come from AniList and Kitsu, backup search from Wikidata (CC0), and air dates from TVmaze.",
    },
    {
      label: "Now",
      detail: `${modeName(state.mode)}, from ${sourceName(state.provider)}`,
    },
    {
      label: "Starts on",
      detail: `${modeName(config.defaultMode)}. Series from ${sourceName(config.provider)}, anime from ${sourceName(config.animeProvider)}`,
    },
    {
      label: "Discord",
      detail: describePresenceConfiguration(config),
    },
    {
      label: "Downloads",
      detail: downloadFeature.downloadPath
        ? `${downloadFeature.detail}, ${downloadFeature.downloadPath}`
        : downloadFeature.detail,
      tone:
        downloadFeature.status === "ready"
          ? "success"
          : downloadFeature.status === "missing-yt-dlp"
            ? "warning"
            : "neutral",
    },
    {
      label: "This computer",
      detail: capabilityLine,
      tone: capabilitySnapshot?.issues.length ? "warning" : "success",
    },
    {
      label: "Privacy",
      detail: "Diagnostics stay on this computer unless you send them.",
    },
  ];
}

export type DiagnosticsPanelLineInput = Omit<BuildDiagnosticsInsightInput, "memorySnapshot"> & {
  capabilitySnapshot?: CapabilitySnapshot | null;
  providers?: readonly ProviderMetadata[];
  youtubeProbe?: YoutubeDiagnosticsProbe | null;
  developerMode?: boolean;
  /** Override span expand/collapse; null/undefined uses newest-expanded defaults. */
  expandedSpanIds?: ReadonlySet<string> | null;
  /** Which source last answered each catalog capability (search, trending, …). */
  catalogAnswers?: readonly CatalogSourceAnswer[];
  /** Clock for answer ages; defaults to `Date.now()`. */
  now?: number;
  /** Which credentials catalog and subtitle requests use. */
  serviceKeys?: ServiceKeysStatus;
  /**
   * Effective Stremio-addon opt-in, read fresh when the panel opens so a
   * standalone `kunai addons disable` is already reflected. Boolean only —
   * the acknowledgement date is not diagnostics data.
   */
  stremioAddonsEnabled?: boolean;
};

/** What /diagnostics says about keys, without ever showing one. */
export interface ServiceKeysStatus {
  readonly tmdb: TmdbCredentialStatus;
  readonly wyzieConfigured: boolean;
  readonly subtitleAddon?: boolean;
}

export function describeServiceKeys(status: ServiceKeysStatus): ShellPanelLine {
  const { active, userKeyRejected } = status.tmdb;
  const tmdb = userKeyRejected
    ? "TMDB refused your key, so search works without it. Check it in Settings, Accounts."
    : active.source === "user"
      ? `TMDB: your ${active.kind === "bearer" ? "read token" : "key"} (${active.origin === "env" ? "KUNAI_TMDB_API_KEY" : "settings"}), direct to TMDB`
      : "TMDB: no key. Add one in Settings, Accounts for faster search";
  const subtitles = status.wyzieConfigured
    ? status.subtitleAddon
      ? "Subtitles use your Wyzie key first, then TheSubtitleDB"
      : "Manual subtitle searches use your Wyzie key first"
    : status.subtitleAddon
      ? "Subtitles use TheSubtitleDB"
      : "No Wyzie key. Use Find subtitles to search once";
  return {
    label: "Your keys",
    detail: `${tmdb.replace(/\.$/, "")}. ${subtitles}`,
    tone: userKeyRejected ? "warning" : "info",
  };
}

export function buildDiagnosticsPanelLines({
  state,
  recentEvents,
  capabilitySnapshot,
  downloadSummary,
  releaseSummary,
  releaseDiagnostics,
  presenceSnapshot,
  networkAvailable,
  memorySamples,
  providers,
  getProviderHealth,
  youtubeProbe,
  developerMode = false,
  expandedSpanIds,
  catalogAnswers,
  now,
  serviceKeys,
  stremioAddonsEnabled,
}: DiagnosticsPanelLineInput): readonly ShellPanelLine[] {
  const insight = buildDiagnosticsInsight({
    state,
    recentEvents,
    downloadSummary,
    releaseSummary,
    releaseDiagnostics,
    presenceSnapshot,
    networkAvailable,
    memorySamples,
    getProviderHealth,
  });

  const baseLines = buildDiagnosticsPanelLinesFromInsight({
    insight,
    developerMode,
    expandedSpanIds,
  });
  const supplemental = buildDiagnosticsSupplementalLines({
    state,
    recentEvents,
    capabilitySnapshot,
    providers,
    getProviderHealth,
    youtubeProbe,
    memorySamples,
  });
  if (stremioAddonsEnabled !== undefined) {
    supplemental.push({
      label: "Experimental: Stremio addons",
      detail: stremioAddonsEnabled ? "On" : "Off",
      tone: stremioAddonsEnabled ? "info" : "neutral",
    });
  }
  const catalogLine = catalogAnswers
    ? describeCatalogAnswers(catalogAnswers, now ?? Date.now())
    : null;
  if (serviceKeys) supplemental.unshift(describeServiceKeys(serviceKeys));
  if (catalogLine) {
    supplemental.unshift({
      label: "Search and details",
      detail: catalogLine.detail,
      tone: catalogLine.degraded ? "warning" : "info",
    });
  }

  if (supplemental.length === 0) return baseLines;

  const healthEnd = baseLines.findIndex((line) => line.label === "─── What is playing");
  if (healthEnd < 0) return [...baseLines, ...supplemental];
  // The continue trail explains Kunai to its developers, not to whoever is watching.
  const trail = supplemental.filter((line) => line.label === CONTINUE_TRAIL);
  const lines = [
    ...baseLines.slice(0, healthEnd),
    ...supplemental.filter((line) => line.label !== CONTINUE_TRAIL),
    ...baseLines.slice(healthEnd),
  ];
  const developer = lines.findIndex((line) => line.label === "─── For developers");
  return developer < 0
    ? [...lines, ...trail]
    : [...lines.slice(0, developer + 1), ...trail, ...lines.slice(developer + 1)];
}

const CONTINUE_TRAIL = "Continue decision";

function buildDiagnosticsSupplementalLines({
  state,
  recentEvents,
  capabilitySnapshot,
  providers,
  getProviderHealth,
  youtubeProbe,
  memorySamples,
}: {
  state: SessionState;
  recentEvents: readonly DiagnosticEvent[];
  capabilitySnapshot?: CapabilitySnapshot | null;
  providers?: readonly ProviderMetadata[];
  getProviderHealth?: (providerId: ProviderId) => ProviderHealth | undefined;
  youtubeProbe?: YoutubeDiagnosticsProbe | null;
  memorySamples?: readonly RuntimeMemorySample[];
}): ShellPanelLine[] {
  const lines: ShellPanelLine[] = [];
  const providerMemoryLines =
    providers && getProviderHealth
      ? buildProviderMemoryPanelLines({
          providers,
          getProviderHealth,
          mode: state.mode,
        })
      : [];
  lines.push(...providerMemoryLines);

  const runtimeHealth = buildRuntimeHealthSnapshot({
    recentEvents,
    currentProvider: state.provider,
    memorySamples,
  });
  if (memorySamples && memorySamples.length > 0) {
    lines.push(runtimeHealth.memoryTrend);
  }

  const resolvedYoutubeProbe = youtubeProbe ?? extractYoutubeProbeFromEvents(recentEvents);
  const youtubeDiagnostics = resolvedYoutubeProbe
    ? formatYoutubeDiagnosticsDetail(resolvedYoutubeProbe)
    : null;
  if (youtubeDiagnostics) {
    lines.push(
      {
        label: "YouTube playback",
        detail: youtubeDiagnostics.tooling,
        tone: youtubeDiagnostics.toolingTone,
      },
      {
        label: "YouTube search",
        detail: youtubeDiagnostics.invidious,
        tone: youtubeDiagnostics.invidiousTone,
      },
    );
  }

  if (capabilitySnapshot?.issues.length) {
    lines.push({
      label: "Capabilities",
      detail: capabilitySnapshot.issues.map((issue) => issue.id).join(", "),
      tone: "warning",
    });
  }

  const continuationEvents = recentEvents.filter(
    (event) =>
      event.operation === "continuation.project" || event.operation === "continuation.source",
  );
  if (continuationEvents.length > 0) {
    lines.push({
      label: CONTINUE_TRAIL,
      detail: formatContinuationDecisionTimeline(continuationEvents),
      tone: "info",
    });
  }

  return lines;
}

function formatContinuationDecisionTimeline(events: readonly DiagnosticEvent[]): string {
  if (events.length === 0) {
    return "No continuation project/source events yet, startup --continue, History Continue, or Calendar continue-ready";
  }
  const latestProject = [...events]
    .reverse()
    .find((event) => event.operation === "continuation.project");
  const latestSource = [...events]
    .reverse()
    .find((event) => event.operation === "continuation.source");
  const parts = [
    latestProject
      ? `project ${String(latestProject.context?.surface ?? "unknown")}, ${String(latestProject.context?.kind ?? latestProject.message)}`
      : null,
    latestSource
      ? `source ${String(latestSource.context?.resolved ?? "?")} via ${String(latestSource.context?.preference ?? "auto")}`
      : null,
    `${events.length} event${events.length === 1 ? "" : "s"}`,
  ].filter(Boolean);
  return parts.join(", ");
}

export type HistoryPickerOptionsContext = {
  readonly nextReleases?: ReadonlyMap<string, ContinueHistoryRelease>;
  readonly projections?: ReadonlyMap<string, ContinuationProjection>;
  // Authoritative release status per title (status + newEpisodeCount + releaseAt),
  // sourced directly from the ReleaseProgressProjection cache — NOT the lossy
  // ContinueHistoryRelease — so the `caught-up` signal survives for bucketing.
  readonly releaseSignals?: ReadonlyMap<string, HistoryReleaseSignal>;
  readonly catalogBounds?: ReadonlyMap<string, CatalogEpisodeBounds>;
  /** Clock for relative ages and recency buckets; defaults to the real one. */
  readonly now?: number;
};

/**
 * Shared Continue/History surface input from a history picker context row.
 */
export function continuationSurfaceInputForHistoryRow(
  id: string,
  entry: HistoryProgress,
  context: HistoryPickerOptionsContext = {},
): Parameters<typeof projectContinuationSurface>[0] {
  const projection = context.projections?.get(id);
  const nextRelease = context.nextReleases?.get(id) ?? null;
  return {
    titleId: id,
    entry,
    nextRelease:
      nextRelease &&
      typeof nextRelease.season === "number" &&
      typeof nextRelease.episode === "number"
        ? {
            season: nextRelease.season,
            episode: nextRelease.episode,
            released: nextRelease.status === "released",
            availableAt: nextRelease.releaseAt ?? undefined,
          }
        : projection?.kind === "next-released"
          ? {
              season: projection.season,
              episode: projection.episode,
              released: true,
            }
          : projection?.kind === "new-episodes" &&
              projection.primaryAction &&
              "season" in projection.primaryAction
            ? {
                season: projection.primaryAction.season,
                episode: projection.primaryAction.episode,
                released: true,
              }
            : null,
    releaseProgress: projection?.kind === "new-episodes" ? { newEpisodeCount: 1 } : null,
    offline:
      projection?.kind === "offline-ready"
        ? {
            enrolled: true,
            readyNextEpisodes: [
              {
                season: projection.season,
                episode: projection.episode,
                jobId:
                  projection.primaryAction?.kind === "play-local"
                    ? projection.primaryAction.jobId
                    : undefined,
              },
            ],
          }
        : null,
    releaseSignal: context.releaseSignals?.get(id) ?? null,
    catalogBounds: context.catalogBounds?.get(id) ?? null,
  };
}

/**
 * Single authority for which /history tab a title belongs in. Routes through
 * {@link projectContinuationSurface} so Continue and History never disagree.
 */
export function historyBucketFor(
  id: string,
  entry: HistoryProgress,
  context: HistoryPickerOptionsContext = {},
): HistoryBucket {
  return projectContinuationSurface(continuationSurfaceInputForHistoryRow(id, entry, context))
    .historyBucket;
}

export function sortProvidersByConfigPriority({
  providers,
  priority,
}: {
  providers: readonly ProviderMetadata[];
  priority: readonly string[];
}): ProviderMetadata[] {
  const rank = new Map<string, number>();
  priority.forEach((providerId, index) => {
    if (!rank.has(providerId)) rank.set(providerId, index);
  });
  return [...providers].sort(
    (left, right) =>
      (rank.get(left.id) ?? Number.MAX_SAFE_INTEGER) -
      (rank.get(right.id) ?? Number.MAX_SAFE_INTEGER),
  );
}

export function buildProviderMemoryPanelLines(input: {
  readonly providers: readonly ProviderMetadata[];
  readonly getProviderHealth: (providerId: ProviderId) => ProviderHealth | undefined;
  readonly mode: SessionState["mode"];
}): readonly ShellPanelLine[] {
  const laneProviders = input.providers.filter((provider) => {
    if (input.mode === "youtube") return provider.isYoutubeProvider;
    if (input.mode === "anime") return provider.isAnimeProvider;
    return !provider.isAnimeProvider && !provider.isYoutubeProvider;
  });
  if (laneProviders.length === 0) {
    return [{ label: "Sources", detail: "None for this tab" }];
  }

  const lines: ShellPanelLine[] = [
    {
      label: "Sources",
      detail: "How each one has been doing here. /reset-provider-health forgets the failures",
      tone: "info",
    },
  ];

  for (const provider of laneProviders) {
    const effective = resolveEffectiveProviderHealth(input.getProviderHealth(provider.id));
    const badge = formatProviderHealthBadge(effective ?? undefined);
    lines.push({
      label: provider.name,
      detail: badge ? badge.charAt(0).toUpperCase() + badge.slice(1) : "No failures",
      tone:
        effective?.effectiveStatus === "down"
          ? "error"
          : effective?.effectiveStatus === "degraded"
            ? "warning"
            : "neutral",
    });
  }

  lines.push({
    label: "Trying again",
    detail: "One that failed is tried again within 8 hours, or right now if you pick it",
    tone: "neutral",
  });

  return lines;
}

export type SourceOption = ShellPickerOption<string> & {
  /** The state in a word or two, for a lantern. */
  readonly shortBadge?: string;
  readonly resolveMs?: number;
  /** What it has, without how it has been doing. */
  readonly about?: string;
};

/**
 * Rows for the provider picker. The trailing badge is the provider's state in
 * words, read from the health stores and the manifest, so it survives both
 * truncation and NO_COLOR; `previewBody` is the full sentence the footer shows
 * for the highlighted row. Order is the caller's: this never re-sorts by health.
 */
export function buildProviderPickerOptions({
  providers,
  currentProvider,
  previewImageUrl,
  isCrossLane,
  compact,
  now,
  ...sources
}: ProviderPickerSources & {
  providers: readonly ProviderMetadata[];
  currentProvider: string;
  previewImageUrl?: string;
  /** Provider comes from the other lane, unlocked by the title's linked catalog ids. */
  isCrossLane?: (metadata: ProviderMetadata) => boolean;
  /** Narrow terminal: the trailing state shrinks to one or two words. */
  compact?: boolean;
  now?: Date;
}): readonly SourceOption[] {
  return providers.map((provider) => {
    const isCurrentProvider = provider.id === currentProvider;
    const status = providerPickerStatusFor(provider, isCurrentProvider, sources, now);
    const aliases = provider.aliases?.length ? `also called ${provider.aliases.join(", ")}` : null;
    const crossLane = isCrossLane?.(provider) ? "via linked catalog id" : null;
    const label = markCurrentLabel(provider.name, isCurrentProvider);
    const about = [provider.description, aliases, crossLane].filter(Boolean).join(", ");
    return {
      value: provider.id,
      label,
      about,
      // The reason leads, so it is the last part of the detail to be truncated.
      detail: [status.reason, about].filter(Boolean).join(", "),
      badge: compact ? status.compactBadge : status.badge,
      shortBadge: status.compactBadge,
      resolveMs: status.resolveMs,
      tone: status.tone,
      previewBody: `${status.explanation}.`,
      previewImageUrl,
    };
  });
}
