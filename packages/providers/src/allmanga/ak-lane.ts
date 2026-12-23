import { sharedAcrossCopies } from "@kunai/core";
import type { ProviderRuntimeContext } from "@kunai/types";

import { createProviderHttpError, providerFetch } from "../runtime/fetch";
import { TTLCache } from "../shared/provider-cache";
import { createTimeoutSignal } from "../shared/timeout-signal";
import type { StreamLink } from "./api-client";
import { readProviderCacheClock } from "./cache-clock";
import { ALLANIME_PROVIDER_ID } from "./manifest";

export type AllMangaAkRepresentation = {
  readonly url: string;
  readonly mimeType?: string;
  readonly codecs?: string;
  readonly width?: number;
  readonly height?: number;
  readonly bandwidth?: number;
  readonly audioSamplingRate?: number;
  readonly frameRate?: string | number;
  readonly language?: string;
  readonly indexRange?: string;
  readonly initializationRange?: string;
};

export type AllMangaAkDeferredDescriptor = {
  readonly video: AllMangaAkRepresentation;
  readonly audio: AllMangaAkRepresentation;
  readonly duration?: number;
};

const ALLMANGA_AK_DEFERRED_TTL_MS = 5 * 60_000;
const ALLMANGA_AK_DEFERRED_MAX_ENTRIES = 128;

/** Shared: the app opens a locator that a source pack registered. */
const akDeferred = sharedAcrossCopies("allmanga-ak-deferred", () => ({
  count: 0,
  registry: new TTLCache<string, AllMangaAkDeferredDescriptor>(ALLMANGA_AK_DEFERRED_TTL_MS, {
    maxEntries: ALLMANGA_AK_DEFERRED_MAX_ENTRIES,
    now: readProviderCacheClock,
  }),
}));

export function registerAllMangaAkDeferredDescriptor(
  descriptor: AllMangaAkDeferredDescriptor,
): string {
  akDeferred.count += 1;
  const locator = `allmanga-ak:${readProviderCacheClock().toString(36)}-${akDeferred.count.toString(36)}`;
  akDeferred.registry.set(locator, descriptor);
  return locator;
}

export function resolveAllMangaAkDeferredLocator(
  locator: string,
): AllMangaAkDeferredDescriptor | null {
  return akDeferred.registry.get(locator) ?? null;
}

export function releaseAllMangaAkDeferredLocator(locator: string): void {
  akDeferred.registry.delete(locator);
}

export function clearAllMangaAkDeferredRegistry(): void {
  akDeferred.registry.clear();
  akDeferred.count = 0;
}

type AkRawRepresentation = {
  readonly url?: string;
  readonly link?: string;
  readonly mimeType?: string;
  readonly codecs?: string;
  readonly width?: number;
  readonly height?: number;
  readonly bandwidth?: number;
  readonly audioSamplingRate?: number;
  readonly frameRate?: string | number;
  readonly language?: string;
  readonly lang?: string;
  readonly segmentBase?: {
    readonly indexRange?: string;
    readonly Initialization?: { readonly range?: string };
    readonly initialization?: { readonly range?: string };
  };
  readonly indexRange?: string;
  readonly initRange?: string;
  readonly initialization?: { readonly range?: string } | string;
};

type AkSubtitle = {
  readonly lang?: string;
  readonly language?: string;
  readonly src?: string;
  readonly url?: string;
};

export async function fetchAkLinks(
  apiPath: string,
  referer: string,
  ua: string,
  context: ProviderRuntimeContext,
  signal?: AbortSignal,
): Promise<StreamLink[]> {
  const response = await providerFetch(context, `https://allanime.day${apiPath}`, {
    signal: createTimeoutSignal(signal, 15_000),
    headers: { Referer: referer, "User-Agent": ua },
  });
  if (!response.ok) {
    throw createProviderHttpError(response, {
      providerId: ALLANIME_PROVIDER_ID,
      stage: "episode-source-links",
    });
  }

  let body = await response.text();
  body = body.replace(/\\u002F/g, "/").replace(/\\\//g, "/");
  const payload = JSON.parse(body) as {
    links?: Array<{
      dash?: boolean;
      rawUrls?: {
        vids?: AkRawRepresentation[];
        audios?: AkRawRepresentation[];
        subtitles?: AkSubtitle[];
        duration?: number;
      };
      subtitles?: AkSubtitle[];
    }>;
    subtitles?: AkSubtitle[];
  };

  const dashLink =
    payload.links?.find((link) => link.dash && link.rawUrls) ??
    payload.links?.find((link) => link.rawUrls);
  const rawUrls = dashLink?.rawUrls;
  const video = selectAkVideo(rawUrls?.vids ?? []);
  const audio = selectAkAudio(rawUrls?.audios ?? []);
  if (!video || !audio) return [];

  const subtitles = normalizeAkSubtitles(
    rawUrls?.subtitles ?? dashLink?.subtitles ?? payload.subtitles ?? [],
  );
  const deferredLocator = registerAllMangaAkDeferredDescriptor({
    video,
    audio,
    duration: rawUrls?.duration,
  });

  return [
    {
      url: deferredLocator,
      deferredLocator,
      quality: `${video.height ?? "auto"}p`,
      referer,
      subtitles,
      subtitle: subtitles.find((subtitle) => subtitle.lang.toLowerCase().startsWith("en"))?.src,
      protocol: "dash",
      container: "mpd",
    },
  ];
}

function selectAkVideo(
  representations: readonly AkRawRepresentation[],
): AllMangaAkRepresentation | null {
  return (
    representations
      .map(normalizeAkRepresentation)
      .filter((rep): rep is AllMangaAkRepresentation => Boolean(rep?.url))
      .sort((left, right) => {
        const leftScore =
          (left.height === 1080 ? 10_000_000 : 0) +
          (left.bandwidth ?? 0) +
          (left.height ?? 0) * 1000;
        const rightScore =
          (right.height === 1080 ? 10_000_000 : 0) +
          (right.bandwidth ?? 0) +
          (right.height ?? 0) * 1000;
        return rightScore - leftScore;
      })[0] ?? null
  );
}

function selectAkAudio(
  representations: readonly AkRawRepresentation[],
): AllMangaAkRepresentation | null {
  return (
    representations
      .map(normalizeAkRepresentation)
      .filter((rep): rep is AllMangaAkRepresentation => Boolean(rep?.url))
      .sort((left, right) => (right.bandwidth ?? 0) - (left.bandwidth ?? 0))[0] ?? null
  );
}

function normalizeAkRepresentation(rep: AkRawRepresentation): AllMangaAkRepresentation | null {
  const url = rep.url ?? rep.link;
  if (!url) return null;
  return {
    url,
    mimeType: rep.mimeType,
    codecs: rep.codecs,
    width: rep.width,
    height: rep.height,
    bandwidth: rep.bandwidth,
    audioSamplingRate: rep.audioSamplingRate,
    frameRate: rep.frameRate,
    language: rep.language ?? rep.lang,
    indexRange: rep.segmentBase?.indexRange ?? rep.indexRange,
    initializationRange:
      typeof rep.initialization === "string"
        ? rep.initialization
        : (rep.segmentBase?.Initialization?.range ??
          rep.segmentBase?.initialization?.range ??
          rep.initialization?.range ??
          rep.initRange),
  };
}

function normalizeAkSubtitles(
  subtitles: readonly AkSubtitle[],
): Array<{ lang: string; src: string }> {
  return subtitles.flatMap((subtitle) => {
    const src = subtitle.src ?? subtitle.url;
    if (!src) return [];
    return [{ lang: subtitle.lang ?? subtitle.language ?? "unknown", src }];
  });
}
