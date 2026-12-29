import type { Container } from "@/container";
import { providerMetadataMatchesLane } from "@/domain/provider-lane";
import { isProviderEnabled, setProviderEnabled } from "@/domain/provider/provider-switches";
import { isStremioAddonProviderId } from "@/domain/provider/stremio-addons";
import type { StreamInfo } from "@/domain/types";
import type { PlaybackResolveOutput } from "@/services/playback/PlaybackResolveService";
import { resolveEffectiveProviderHealth } from "@/services/playback/provider-health-policy";
import {
  independentPlayersFirst,
  orderAfterFailedStart,
  orderProviderCandidates,
} from "@/services/playback/provider-ordering";
import { justFailed } from "@/services/playback/ProviderCandidatePlanner";
import { isJsonString, type JsonObject } from "@kunai/types";

import type { PhoneContainer, PhoneRequest } from "./phone-playback";
import type {
  PhoneAsked,
  PhoneAudio,
  PhoneLane,
  PhoneSourceItem,
  PhoneSources,
  PhoneSourcesLane,
} from "./phone-types";

// Only TV adapters checked with mapped anime episodes. A compatible movie
// endpoint alone is no guarantee that the site serves the episode requested.
const ANIME_BACKUPS = new Set(["punkflix", "movy", "modiplay", "cineruv", "vidrock"]);

export function isAnimeBackup(request: PhoneRequest, provider: string): boolean {
  return request.known.lane === "anime" && ANIME_BACKUPS.has(provider);
}

/** The resolve adapter maps the season once. Keep the anime coordinates in history. */
export function linkedSeason(
  { known, title, episode }: PhoneRequest,
  catalog: PhoneContainer["catalogIdentityService"],
): number | undefined {
  if (
    known.lane !== "anime" ||
    title.type !== "series" ||
    episode.season !== 1 ||
    !Number.isSafeInteger(episode.episode) ||
    episode.episode < 1
  )
    return undefined;
  const { anilistId, tmdbId } = title.externalIds ?? {};
  if (!anilistId || !tmdbId) return undefined;
  if (known.title.externalIds?.anilistId && known.title.externalIds.anilistId !== anilistId)
    return undefined;
  if (known.title.externalIds?.tmdbId && known.title.externalIds.tmdbId !== tmdbId)
    return undefined;
  const map = catalog?.cachedAnime(anilistId);
  if (
    map?.confidence !== "high" ||
    map.anilistId !== anilistId ||
    map.tmdbId !== tmdbId ||
    map.tmdbMedia === "movie" ||
    !map.tmdbSeason ||
    !Number.isSafeInteger(map.tmdbSeason) ||
    map.tmdbSeason < 1
  )
    return undefined;
  return map.tmdbSeason;
}

/** Give dedicated anime providers the first slots, then alternate independent catalogs. */
export function withBackups(own: readonly string[], backups: readonly string[]): string[] {
  const ids = own.slice(0, 3);
  for (let i = 0; i < Math.max(own.length - 3, backups.length); i++) {
    const next = backups[i];
    const native = own[i + 3];
    if (next) ids.push(next);
    if (native) ids.push(native);
  }
  return ids;
}

export function matchesAudio(stream: StreamInfo, requested: string): boolean {
  const languages = stream.audioLanguages ?? [];
  const english = requested === "dub" || requested === "en";
  return languages.some((language) =>
    english ? /^(en|eng)(-|$)/i.test(language) : /^(ja|jpn)(-|$)/i.test(language),
  );
}

const NOT_REACHED = new Set(["network-error", "timeout", "provider-unavailable"]);

/** Why a source had nothing: its site could not be reached, or it does not have this title. */
export function whyNothing(
  attempts: PlaybackResolveOutput["attempts"] | undefined,
): PhoneAsked["state"] {
  const codes = (attempts ?? []).flatMap(({ failure }) => (failure ? [failure.code] : []));
  if (codes.length && codes.every((code) => code === "blocked")) return "blocked";
  if (codes.length && codes.every((code) => code === "rate-limited")) return "busy";
  if (codes.length && codes.every((code) => code === "timeout")) return "timeout";
  return codes.length > 0 && codes.every((code) => NOT_REACHED.has(code))
    ? "unreachable"
    : "nothing";
}

/**
 * The order to ask in, from what this phone found out before: sources that keep failing go
 * last, because a network that blocks a site does so every time. Among the ones its own
 * player opens, those that have worked come first, the quickest at the top.
 */
export function bestFirst(
  ids: readonly string[],
  opensAlone: readonly string[],
  health: Pick<Container["providerHealth"], "get"> | undefined,
  now: Date = new Date(),
): readonly string[] {
  const known = ids.map((id) => {
    const stored = health?.get(id);
    const effective = resolveEffectiveProviderHealth(stored, now);
    const found =
      effective?.effectiveStatus === "healthy" && justFailed(stored, now)
        ? { ...effective, effectiveStatus: "degraded" as const }
        : effective;
    // A quick source that plays only through Kunai must not get ahead of these.
    return [
      id,
      found && !opensAlone.includes(id) ? { ...found, stored: undefined } : found,
    ] as const;
  });
  return independentPlayersFirst(orderProviderCandidates(ids, Object.fromEntries(known)));
}

/**
 * Where to ask, in order. A stream that would not start is often a slow site,
 * and its next file is as slow, so what was asked before comes after the others.
 */
export function browserSources(
  compatible: readonly string[],
  request: { providerId: string; source?: string; avoid?: string },
  asked: ReadonlySet<string>,
  failed: ReadonlySet<string>,
): string[] {
  const { providerId, source } = request;
  if (source) return compatible.includes(source) ? [source] : [];
  if (asked.size === 0) return [providerId];
  const others = compatible.filter((id) => id !== providerId && !asked.has(id));
  const ids =
    request.avoid && request.avoid !== providerId
      ? [providerId, ...others]
      : [...others, providerId];
  orderAfterFailedStart(ids, failed);
  return ids;
}

/** What the chosen stream speaks. A source without a dub answers with the original. */
export function spoken(stream: StreamInfo, requested = "original"): PhoneAudio | undefined {
  const result = stream.providerResolveResult;
  const chosen = result?.streams.find(({ id }) => id === result.selectedStreamId);
  const english = matchesAudio(stream, "dub");
  const japanese = matchesAudio(stream, "original");
  if (english && japanese) return requested === "dub" || requested === "en" ? "dub" : "original";
  if (english || japanese) return english ? "dub" : "original";
  if (chosen?.presentation === "dub") return "dub";
  if (chosen?.presentation === "sub") return "original";
  return undefined;
}

function dedupeIds(ids: readonly string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const id of ids) {
    const trimmed = id.trim();
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    out.push(trimmed);
  }
  return out;
}

export type PhoneSourceProvider = {
  readonly metadata: {
    readonly id: string;
    readonly name: string;
    readonly isAnimeProvider: boolean;
    readonly isYoutubeProvider: boolean;
  };
};

export type PhoneSourcesContainer = {
  readonly config: Pick<Container["config"], "getRaw"> &
    Partial<Pick<Container["config"], "update" | "save">>;
  readonly providerRegistry: {
    readonly getCompatible: (
      ...args: Parameters<Container["providerRegistry"]["getCompatible"]>
    ) => readonly PhoneSourceProvider[];
    readonly getAllRegistered?: () => readonly PhoneSourceProvider[];
    readonly setPriority?: Container["providerRegistry"]["setPriority"];
  };
  readonly providerHealth?: Pick<Container["providerHealth"], "get"> &
    Partial<Pick<Container["providerHealth"], "delete" | "deleteMany">>;
  readonly endpointHealth?: Partial<Pick<Container["endpointHealth"], "deleteByProvider">>;
};

const LANES = [
  { lane: "screen", providerLane: "series", label: "Series and films" },
  { lane: "anime", providerLane: "anime", label: "Anime" },
] as const;

function laneProviders(container: PhoneSourcesContainer, lane: PhoneLane) {
  const target = lane === "anime" ? "anime" : "series";
  const all = container.providerRegistry.getAllRegistered?.() ?? [];
  return all.filter(
    ({ metadata }) =>
      providerMetadataMatchesLane(metadata, target) && !isStremioAddonProviderId(metadata.id),
  );
}

function configuredOrder(container: PhoneSourcesContainer, lane: PhoneLane): string[] {
  const raw = container.config.getRaw();
  const base =
    lane === "anime"
      ? [raw.animeProvider, ...raw.animeProviderPriority]
      : [raw.provider, ...raw.providerPriority];
  const registered = laneProviders(container, lane).map(({ metadata }) => metadata.id);
  const valid = new Set(registered);
  return dedupeIds([...base.filter((id) => valid.has(id)), ...registered]);
}

function applyPriority(container: PhoneSourcesContainer): void {
  const raw = container.config.getRaw();
  container.providerRegistry.setPriority?.({
    providerPriority: dedupeIds([raw.provider, ...raw.providerPriority]),
    animeProviderPriority: dedupeIds([raw.animeProvider, ...raw.animeProviderPriority]),
    youtubeProviderPriority: dedupeIds([raw.youtubeProvider, ...raw.youtubeProviderPriority]),
    disabledProviderIds: raw.disabledProviders,
  });
}

type SourceHealthSummary = Pick<PhoneSourceItem, "failing" | "status">;

function sourceStatus(container: PhoneSourcesContainer, id: string): SourceHealthSummary {
  const effective = resolveEffectiveProviderHealth(container.providerHealth?.get(id));
  if (!effective) return { failing: false };
  const status = effective.stored?.status;
  if (status === "down" || status === "degraded") {
    return { failing: true, status: status === "down" ? "Down lately" : "Failed lately" };
  }
  return { failing: false };
}

/** Reads every source in both lanes, using the terminal's config and failure memory. */
export function readSources(container: PhoneSourcesContainer): PhoneSources {
  const raw = container.config.getRaw();
  const lanes: PhoneSourcesLane[] = LANES.map(({ lane, label }) => {
    const byId = new Map(laneProviders(container, lane).map((p) => [p.metadata.id, p]));
    const order = configuredOrder(container, lane);
    const defaultId = lane === "anime" ? raw.animeProvider : raw.provider;
    const items: PhoneSourceItem[] = order.flatMap((id) => {
      const provider = byId.get(id);
      if (!provider) return [];
      const health = sourceStatus(container, id);
      return [
        {
          id,
          name: provider.metadata.name,
          enabled: isProviderEnabled(raw.disabledProviders, id),
          default: id === defaultId,
          ...health,
        },
      ];
    });
    return { lane, label, items };
  });
  return { lanes };
}

export type SourceChangeResult =
  | { readonly ok: true; readonly sources: PhoneSources }
  | { readonly ok: false; readonly status: 400; readonly error: string };

/** Validates and persists source order, toggles, or lane default in the shared terminal config. */
export async function changeSources(
  container: PhoneSourcesContainer,
  body: JsonObject,
): Promise<SourceChangeResult> {
  const lane: PhoneLane | null = body.lane === "screen" || body.lane === "anime" ? body.lane : null;
  if (!lane) return { ok: false, status: 400, error: "Choose Series and films or Anime." };
  if (!container.config.update || !container.config.save) {
    return { ok: false, status: 400, error: "Sources cannot be changed here." };
  }
  const raw = container.config.getRaw();
  const registered = laneProviders(container, lane).map(({ metadata }) => metadata.id);
  const valid = new Set(registered);
  if (valid.size === 0) return { ok: false, status: 400, error: "No sources available." };

  const patch: Parameters<Container["config"]["update"]>[0] = {};

  if (body.order !== undefined) {
    if (!Array.isArray(body.order) || !body.order.every(isJsonString)) {
      return { ok: false, status: 400, error: "The source order was not valid." };
    }
    const filtered = dedupeIds(body.order.filter((id) => valid.has(id)));
    if (filtered.length !== body.order.length) {
      return { ok: false, status: 400, error: "Unknown source in order." };
    }
    const full = dedupeIds([...filtered, ...registered]);
    const first = full[0];
    if (!first) return { ok: false, status: 400, error: "Keep at least one source in the order." };
    if (lane === "anime") {
      patch.animeProvider = first;
      patch.animeProviderPriority = full.slice(1);
    } else {
      patch.provider = first;
      patch.providerPriority = full.slice(1);
    }
  }

  if (body.defaultId !== undefined) {
    if (!isJsonString(body.defaultId) || !valid.has(body.defaultId)) {
      return { ok: false, status: 400, error: "Unknown default source." };
    }
    if (!isProviderEnabled(raw.disabledProviders, body.defaultId)) {
      return { ok: false, status: 400, error: "Turn that source on before making it the default." };
    }
    const current = configuredOrder(container, lane);
    const nextOrder = dedupeIds([body.defaultId, ...current]);
    if (lane === "anime") {
      patch.animeProvider = body.defaultId;
      patch.animeProviderPriority = nextOrder.slice(1);
    } else {
      patch.provider = body.defaultId;
      patch.providerPriority = nextOrder.slice(1);
    }
  }

  if (body.id !== undefined || body.enabled !== undefined) {
    if (
      !isJsonString(body.id) ||
      !valid.has(body.id) ||
      (body.enabled !== true && body.enabled !== false)
    ) {
      return { ok: false, status: 400, error: "Choose a valid source and on/off setting." };
    }
    const nextDisabled = setProviderEnabled(raw.disabledProviders, body.id, body.enabled);
    const remaining = registered.filter((id) => isProviderEnabled(nextDisabled, id));
    if (remaining.length === 0) {
      return { ok: false, status: 400, error: "Keep at least one source turned on." };
    }
    patch.disabledProviders = [...nextDisabled];
    const currentDefault = lane === "anime" ? raw.animeProvider : raw.provider;
    if (!body.enabled && currentDefault === body.id) {
      const order = configuredOrder(container, lane);
      const replacement = order.find((id) => isProviderEnabled(nextDisabled, id)) ?? remaining[0];
      if (replacement) {
        if (lane === "anime") patch.animeProvider = replacement;
        else patch.provider = replacement;
      }
    }
  }

  if (Object.keys(patch).length === 0) {
    return { ok: false, status: 400, error: "Nothing to change." };
  }

  await container.config.update(patch);
  await container.config.save();
  applyPriority(container);
  return { ok: true, sources: readSources(container) };
}

/** Forgets recent failure memory for one source, one lane, or all sources. */
export function resetSourceHealth(
  container: PhoneSourcesContainer,
  body: JsonObject,
): PhoneSources | null {
  let ids: string[];
  if (body.id !== undefined) {
    if (!isJsonString(body.id)) return null;
    const all = (container.providerRegistry.getAllRegistered?.() ?? []).map(
      ({ metadata }) => metadata.id,
    );
    if (!all.includes(body.id)) return null;
    ids = [body.id];
  } else if (body.lane !== undefined) {
    if (body.lane !== "screen" && body.lane !== "anime") return null;
    ids = laneProviders(container, body.lane).map(({ metadata }) => metadata.id);
  } else {
    ids = [
      ...laneProviders(container, "screen").map(({ metadata }) => metadata.id),
      ...laneProviders(container, "anime").map(({ metadata }) => metadata.id),
    ];
  }
  const unique = dedupeIds(ids);
  if (unique.length > 0) {
    container.providerHealth?.deleteMany?.(unique);
    for (const id of unique) container.endpointHealth?.deleteByProvider?.(id);
  }
  return readSources(container);
}
