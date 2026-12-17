import type { CachePolicy, SubtitleCandidate } from "@kunai/types";

import { miruroCharacterLabel, miruroTechnicalServerLabel } from "../catalogs/miruro";
import { inferSubtitleFormat, normalizeIsoLanguageCode } from "../shared/subtitle-helpers";
import type {
  MiruroAudioCategory,
  MiruroPipeSubtitle,
  MiruroPipeThumbnail,
  MiruroServerProfile,
  MiruroSourcesResponse,
  MiruroSubtitleDelivery,
} from "./direct";
import { MIRURO_PROVIDER_ID } from "./manifest";
import { MIRURO_REFERER } from "./pipe-transport";

export function createMiruroSubtitles(
  subtitles: readonly MiruroPipeSubtitle[] | undefined,
  sourceId: string,
  cachePolicy: CachePolicy,
): SubtitleCandidate[] {
  return (subtitles ?? []).flatMap((subtitle) => {
    const url = subtitle.url ?? subtitle.file;
    if (!url) return [];
    const rawLanguage = subtitle.lang ?? subtitle.language ?? subtitle.label ?? "unknown";
    return [
      {
        id: `subtitle:${MIRURO_PROVIDER_ID}:${Bun.hash(url).toString(36)}`,
        providerId: MIRURO_PROVIDER_ID,
        sourceId,
        url,
        language: normalizeIsoLanguageCode(rawLanguage),
        label: subtitle.label ?? rawLanguage,
        format: inferSubtitleFormat(url),
        source: "provider" as const,
        confidence: 0.9,
        cachePolicy: { ...cachePolicy, ttlClass: "subtitle-list" as const },
      },
    ];
  });
}

export function firstMiruroThumbnailUrl(
  thumbnails: readonly MiruroPipeThumbnail[] | undefined,
): string | undefined {
  const thumbnail = thumbnails?.find((entry) => entry.url || entry.file);
  return thumbnail?.url ?? thumbnail?.file;
}

export type MiruroTimingSegment = { readonly start: number; readonly end: number };

export type MiruroTimingMetadata = {
  intro?: MiruroTimingSegment;
  outro?: MiruroTimingSegment;
};

export function createMiruroTimingMetadata(
  sourceData: MiruroSourcesResponse,
): MiruroTimingMetadata | null {
  const metadata: MiruroTimingMetadata = {};
  const intro = normalizeMiruroTimingSegment(sourceData.intro);
  const outro = normalizeMiruroTimingSegment(sourceData.outro);
  if (intro) metadata.intro = intro;
  if (outro) metadata.outro = outro;
  return Object.keys(metadata).length > 0 ? metadata : null;
}

export function normalizeMiruroTimingSegment(
  segment: MiruroTimingSegment | undefined,
): MiruroTimingSegment | null {
  if (!segment) return null;
  if (!Number.isFinite(segment.start) || !Number.isFinite(segment.end)) return null;
  if (segment.end <= segment.start) return null;
  return { start: segment.start, end: segment.end };
}
export function hostOf(url: string | undefined): string {
  if (!url) return "unknown-host";
  try {
    return new URL(url).host;
  } catch {
    return "unknown-host";
  }
}

export function displayMiruroSourceLabel(
  serverProfile: MiruroServerProfile,
  audioCategory: MiruroAudioCategory,
): string {
  return miruroCharacterLabel(serverProfile.id, audioCategory);
}

export function createMiruroServerProfile(
  providerKey: string,
  audioCategory: MiruroAudioCategory = "sub",
): MiruroServerProfile {
  return {
    id: providerKey,
    label: miruroTechnicalServerLabel(providerKey),
    // Align with catalog defaults: sub assumes hardsub until pipe proves soft.
    subtitleDelivery: audioCategory === "sub" ? "hardcoded" : "unknown",
    hardSubLanguage: audioCategory === "sub" ? "en" : undefined,
  };
}

type MiruroSubtitlePresentation = {
  readonly subtitleDelivery: MiruroSubtitleDelivery;
  readonly hardSubLanguage?: string;
  readonly subtitleLanguages?: readonly string[];
  readonly includeExternalSubtitles: boolean;
};

export function resolveMiruroSubtitlePresentation(
  audioCategory: MiruroAudioCategory,
  sourceData: MiruroSourcesResponse,
  preferredSubtitleLanguage?: string,
): MiruroSubtitlePresentation {
  const pipeSubtitles = (sourceData.subtitles ?? []).filter(
    (subtitle) => subtitle.url || subtitle.file,
  );
  if (pipeSubtitles.length > 0) {
    const subtitleLanguages = [
      ...new Set(
        pipeSubtitles
          .map((subtitle) =>
            normalizeIsoLanguageCode(
              subtitle.lang ?? subtitle.language ?? subtitle.label ?? "unknown",
            ),
          )
          .filter((language): language is string => Boolean(language)),
      ),
    ];
    return {
      subtitleDelivery: "embedded",
      subtitleLanguages,
      includeExternalSubtitles: true,
    };
  }

  if (audioCategory === "sub") {
    return {
      subtitleDelivery: "hardcoded",
      hardSubLanguage: normalizeIsoLanguageCode(preferredSubtitleLanguage ?? "en") ?? "en",
      includeExternalSubtitles: false,
    };
  }

  return {
    subtitleDelivery: "unknown",
    includeExternalSubtitles: false,
  };
}

export function resolveMiruroPlaybackHost(streamUrl: string | undefined): string {
  if (!streamUrl) return miruroInventoryHost();
  try {
    return new URL(streamUrl).hostname;
  } catch {
    return miruroInventoryHost();
  }
}
/** Canonical inventory host — matches MIRURO_REFERER / browser origin. */
export function miruroInventoryHost(): string {
  try {
    return new URL(MIRURO_REFERER).hostname;
  } catch {
    return "www.miruro.bz";
  }
}
