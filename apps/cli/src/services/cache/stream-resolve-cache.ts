// Stream resolve cache keys
//
// Single place for SQLite stream cache preimages used by playback and browser
// scrape paths so providers do not duplicate keying policy.

import type { TitleInfo, EpisodeInfo, ShellMode } from "@/domain/types";
import type { CoreProviderManifest } from "@kunai/core";
import { getYoutubeProviderConfig, YOUTUBE_PROVIDER_ID } from "@kunai/providers";
import { encodeProviderEpisodeIdentity, type StartupPriority } from "@kunai/types";

/** Preimage for API-style resolves (hashed by CacheStore implementation). */
export function buildApiStreamResolveCacheKey(input: {
  readonly providerId: string;
  readonly providerManifest?: CoreProviderManifest;
  readonly title: TitleInfo;
  readonly episode: EpisodeInfo;
  readonly mode: ShellMode;
  readonly audioPreference: string;
  readonly subtitlePreference: string;
  readonly qualityPreference?: string;
  readonly startupPriority?: StartupPriority;
  readonly selectedSourceId?: string;
  readonly selectedStreamId?: string;
}): string {
  const parts = buildManifestDrivenPolicyParts(input);
  return `api-resolve:${parts.join(":")}${resolveVariant(input.providerId)}`;
}

/** YouTube with sound only saves streams a video play must not reuse, and the other way round. */
export function resolveVariant(providerId: string): string {
  return providerId === YOUTUBE_PROVIDER_ID && getYoutubeProviderConfig().audioOnly === true
    ? ":sound-only"
    : "";
}

/** Keys are lowercased and YouTube ids tell `a` from `A`, so the id is written in hex. */
function videoKey(episode: Pick<EpisodeInfo, "externalIds">): string | undefined {
  const id = episode.externalIds?.youtubeId;
  return id ? Buffer.from(id).toString("hex") : undefined;
}

/**
 * The title a saved source list belongs to. A channel's rows move down with
 * every upload, so a row that knows its video is saved under that video.
 */
export function rowTitleId(
  title: Pick<TitleInfo, "id">,
  episode: Pick<EpisodeInfo, "externalIds">,
): string {
  const video = videoKey(episode);
  return video ? `${title.id}#${video}` : title.id;
}

function buildManifestDrivenPolicyParts(input: {
  readonly providerId: string;
  readonly providerManifest?: CoreProviderManifest;
  readonly title: TitleInfo;
  readonly episode: EpisodeInfo;
  readonly mode: ShellMode;
  readonly audioPreference: string;
  readonly subtitlePreference: string;
  readonly qualityPreference?: string;
  readonly startupPriority?: StartupPriority;
  readonly selectedSourceId?: string;
  readonly selectedStreamId?: string;
}): readonly string[] {
  const baseTokens = input.providerManifest?.cachePolicy?.keyParts ?? [
    "provider",
    input.providerId,
    "media-kind",
    "title",
    "season",
    "episode",
    "audio",
    "subtitle",
    "quality",
    "startup",
    "source",
    "stream",
  ];

  return baseTokens.map((token) => resolveToken(token, input));
}

function resolveToken(
  token: string,
  input: {
    readonly providerId: string;
    readonly title: TitleInfo;
    readonly episode: EpisodeInfo;
    readonly mode: ShellMode;
    readonly audioPreference: string;
    readonly subtitlePreference: string;
    readonly qualityPreference?: string;
    readonly startupPriority?: StartupPriority;
    readonly selectedSourceId?: string;
    readonly selectedStreamId?: string;
  },
): string {
  switch (token) {
    case "provider":
      return "provider";
    case "media-kind":
    case "anime":
      return normalizePart(
        input.mode === "youtube" ? "video" : input.mode === "anime" ? "anime" : input.title.type,
      );
    case "title":
      return normalizePart(input.title.id);
    case "season":
      return normalizePart(input.episode.season);
    case "episode":
      return input.episode.providerEpisodeIdentity
        ? [
            normalizePart(input.episode.episode),
            encodeProviderEpisodeIdentity(input.episode.providerEpisodeIdentity),
          ].join("-")
        : // A channel's rows move with every upload; the video does not.
          normalizePart(videoKey(input.episode) ?? input.episode.episode);
    case "audio":
      return normalizePart(input.audioPreference);
    case "subtitle":
      return normalizePart(input.subtitlePreference);
    case "quality":
      return normalizePart(input.qualityPreference);
    case "startup":
      return normalizePart(input.startupPriority ?? "balanced");
    case "source":
      return normalizePart(input.selectedSourceId);
    case "stream":
      return normalizePart(input.selectedStreamId);
    default:
      return normalizePart(token);
  }
}

function normalizePart(value: string | number | undefined): string {
  if (value === undefined || value === "") {
    return "none";
  }
  return String(value).trim().toLowerCase().replaceAll(/\s+/g, "-");
}
