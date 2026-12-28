import type { StreamInfo } from "@/domain/types";
import { reselectResolveResultStream } from "@/services/providers/provider-result-adapter";

import type { OpensAlone } from "./phone-opens";

/** Where a stream is, without what it is about: subtitles and title stay the same. */
export type Place = Pick<StreamInfo, "url" | "headers"> &
  Partial<Pick<StreamInfo, "directMedia" | "providerResolveResult">>;

const MORE_PLACES = 3;

/** The source's other streams of the same version, the best picture first. */
export function otherPlaces(stream: StreamInfo, blocked: readonly string[]): readonly Place[] {
  const result = stream.providerResolveResult;
  const chosen = result?.streams.find(({ id }) => id === result.selectedStreamId);
  if (!result || !chosen) return [];
  // Another language or burned-in subtitles is another version, not a faster one.
  const version = (one: typeof chosen) =>
    [one.presentation, one.hardSubLanguage, one.audioLanguages?.join()].join("|");
  return result.streams
    .filter(
      (one) =>
        one.url !== undefined &&
        one.url !== stream.url &&
        !blocked.includes(one.url) &&
        !one.requiresYtdl &&
        (one.protocol === "hls" || one.protocol === "mp4") &&
        version(one) === version(chosen),
    )
    .toSorted((a, b) => (b.qualityRank ?? 0) - (a.qualityRank ?? 0))
    .slice(0, MORE_PLACES)
    .flatMap(({ id, url, headers }) =>
      url
        ? [
            {
              url,
              headers: headers ?? {},
              directMedia: undefined,
              providerResolveResult: reselectResolveResultStream(result, id),
            },
          ]
        : [],
    );
}

/**
 * The stream the source picked, or when its server is slower than the picture, another
 * one of the same source that keeps up. They are only tried when the first one is slow:
 * trying them all at once would share the line and make every one look slow.
 */
export async function quickestPlace(
  stream: StreamInfo,
  blocked: readonly string[],
  opens: (place: Place, signal: AbortSignal) => Promise<OpensAlone | null>,
): Promise<{ readonly place: Place; readonly alone: OpensAlone | null }> {
  const probes = new AbortController();
  try {
    const alone = stream.deferredLocator?.trim() ? null : await opens(stream, probes.signal);
    if (alone?.quick) return { place: stream, alone };
    const alternatives = otherPlaces(stream, blocked);
    if (!alternatives.length) return { place: stream, alone };

    // One fast, verified mirror is sufficient. A slower verified mirror is
    // still useful if the original never opened and none of the others is fast.
    return await new Promise<{ place: Place; alone: OpensAlone | null }>((resolve, reject) => {
      const all = alternatives.map(async (place) => {
        const opened = await opens(place, probes.signal);
        if (opened?.quick) resolve({ place, alone: opened });
        return { place, alone: opened };
      });
      void Promise.all(all).then((results) => {
        const fallback = alone ? undefined : results.find((result) => result.alone);
        return resolve(fallback ?? { place: stream, alone });
      }, reject);
    });
  } finally {
    probes.abort();
  }
}
