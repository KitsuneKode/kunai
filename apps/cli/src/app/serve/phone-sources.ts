import {
  playbackAudioPreference,
  playbackSubtitlePreference,
  playbackQualityPreference,
} from "@/app/playback/playback-profile-context";
import type { Container } from "@/container";
import type { StreamInfo } from "@/domain/types";
import type { PlaybackResolveOutput } from "@/services/playback/PlaybackResolveService";
import { resolveEffectiveProviderHealth } from "@/services/playback/provider-health-policy";
import {
  independentPlayersFirst,
  orderAfterFailedStart,
  orderProviderCandidates,
} from "@/services/playback/provider-ordering";
import { isStremioAddonProviderId } from "@kunai/providers";

import { modeOf } from "./phone-library";
import type { PhoneContainer, PhoneRequest } from "./phone-playback";
import type { PhoneAsked, PhoneAudio } from "./phone-types";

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
function withBackups(own: readonly string[], backups: readonly string[]): string[] {
  const ids = own.slice(0, 3);
  for (let i = 0; i < Math.max(own.length - 3, backups.length); i++) {
    const next = backups[i];
    const native = own[i + 3];
    if (next) ids.push(next);
    if (native) ids.push(native);
  }
  return ids;
}

function matchesAudio(stream: StreamInfo, requested: string): boolean {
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
): readonly string[] {
  const known = ids.map((id) => {
    const found = resolveEffectiveProviderHealth(health?.get(id));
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

/** Every source that may have a title. */
export function sourcesOf(container: PhoneContainer, request: PhoneRequest): readonly string[] {
  const { title, known } = request;
  const registry = container.providerRegistry;
  const own = registry
    .getCompatible(title, modeOf(known.lane))
    .map(({ metadata }) => metadata.id)
    .filter((id) => !isStremioAddonProviderId(id));
  if (!linkedSeason(request, container.catalogIdentityService)) return own;
  const backups = registry
    .getCompatible(title, "series")
    .filter(
      ({ metadata }) => metadata.catalogIdentity === "tmdb" && isAnimeBackup(request, metadata.id),
    )
    .map(({ metadata }) => metadata.id);
  return withBackups(own, backups);
}

export function raceOrder(
  container: PhoneContainer,
  request: PhoneRequest,
  first: readonly string[],
): readonly string[] {
  const { providerId, source } = request;
  const compatible = new Set(sourcesOf(container, request));
  const ids = [...new Set(source ? [source] : [...first, providerId, ...compatible])];
  const ranked = bestFirst(
    ids.filter((id) => compatible.has(id)),
    first,
    container.providerHealth,
  );
  const backups = ranked.filter((id) => isAnimeBackup(request, id));
  if (!backups.length) return ranked;
  // A film source's success on films says little about its Japanese audio.
  // Keep the dedicated providers first and start with the TV sources that
  // actually advertised the requested language in the mapped episode checks.
  const audio = request.audio ?? container.config.animeLanguageProfile.audio;
  if (audio !== "dub" && audio !== "en")
    backups.sort((a, b) => Number(a === "vidrock") - Number(b === "vidrock"));
  return withBackups(
    ranked.filter((id) => !isAnimeBackup(request, id)),
    backups,
  );
}

export async function resolvePhoneSource(
  container: PhoneContainer,
  request: PhoneRequest,
  blocked: readonly string[],
  { alone = false, early = false, failed = new Set<string>() } = {},
) {
  const { title, episode, known, providerId, source, audio, signal } = request;
  const { config } = container;
  const mode = modeOf(known.lane);
  const profile = { mode, title, config } as const;
  const audioPreference = audio ?? playbackAudioPreference(profile);
  const answer = await container.playbackResolveWork.resolve(
    {
      title,
      episode,
      mode,
      providerId,
      audioPreference,
      subtitlePreference: playbackSubtitlePreference(profile),
      qualityPreference: playbackQualityPreference(profile),
      startupPriority: config.startupPriority,
      favoriteSourceNames: config.favoriteSources,
      // In a race the others are already being asked, and a picked source stands alone.
      recoveryMode: alone || source ? "manual" : config.recoveryMode,
      preferFreshStream: blocked.length > 0,
      blockedStreamUrls: blocked,
      failedStartupProviders: source ? undefined : [...failed],
      excludeStremioAddons: true,
      signal,
    },
    early
      ? { intentKind: "prefetch", budgetLane: "background" }
      : { intentKind: "playback", budgetLane: "user-blocking" },
  );
  // Never silently substitute a different soundtrack for an anime request.
  if (
    answer.stream &&
    isAnimeBackup(request, providerId) &&
    !matchesAudio(answer.stream, audioPreference) &&
    (!source || audio)
  )
    return { ...answer, stream: null, miss: "audio" as const };
  return { ...answer, miss: whyNothing(answer.attempts) };
}
