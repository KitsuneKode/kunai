// The wide picture for the title in focus
//
// Search rows usually carry one. History and watchlist rows carry a poster at
// most, so the title's catalog entry is asked once the selection has rested.
// Terminals that cannot put a picture behind text never ask.

import { fetchTitleDetail, peekTitleDetail } from "@/services/catalog/TitleDetailService";
import type { ProviderExternalIds } from "@kunai/types";
import { useEffect, useState } from "react";

import { plainTimerAllowed } from "../plain-mode";
import { supportsStageBackdrop } from "./stage-backdrop";

export type StageArtworkSubject = {
  readonly titleId?: string;
  readonly titleType?: "movie" | "series";
  readonly backdropUrl?: string;
  readonly posterUrl?: string;
  readonly externalIds?: ProviderExternalIds;
  readonly isAnime?: boolean;
};

/** Long enough that holding an arrow key asks for nothing. */
const REST_MS = 220;

export function useStageArtwork(
  subject: StageArtworkSubject | undefined,
  options: { readonly online: boolean },
): string | undefined {
  const [url, setUrl] = useState<string | undefined>(subject?.backdropUrl);
  const { titleId, titleType, backdropUrl, posterUrl, externalIds, isAnime } = subject ?? {};
  const { online } = options;

  useEffect(() => {
    if (!supportsStageBackdrop() || !plainTimerAllowed("decorative")) return;
    const cached =
      titleId && titleType ? peekTitleDetail(titleId, titleType)?.artwork?.backdrop : undefined;
    const known = backdropUrl ?? cached;
    const controller = new AbortController();
    const timer = setTimeout(
      () => {
        if (known || !titleId || !titleType || !online) {
          setUrl(known ?? posterUrl);
          return;
        }
        void fetchTitleDetail(titleId, titleType, controller.signal, { externalIds, isAnime })
          .then((detail) => detail.artwork?.backdrop ?? detail.artwork?.poster)
          .catch(() => undefined)
          .then((found) => {
            if (!controller.signal.aborted) setUrl(found ?? posterUrl);
            return undefined;
          });
      },
      known ? 60 : REST_MS,
    );
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [titleId, titleType, backdropUrl, posterUrl, externalIds, isAnime, online]);

  return subject ? url : undefined;
}

/** A list row keeps no poster, so the catalog is asked for one. */
export function useTitlePoster(
  subject: StageArtworkSubject,
  options: { readonly online: boolean },
): string | undefined {
  const { titleId, titleType, posterUrl, externalIds, isAnime } = subject;
  const cached = titleId && titleType ? peekTitleDetail(titleId, titleType)?.artwork?.poster : "";
  const [found, setFound] = useState<{ readonly titleId: string; readonly url?: string }>();
  const wanted = !posterUrl && !cached && options.online && titleId && titleType;

  useEffect(() => {
    if (!wanted || !titleId || !titleType || !plainTimerAllowed("decorative")) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      void fetchTitleDetail(titleId, titleType, controller.signal, { externalIds, isAnime })
        .then((detail) => {
          if (!controller.signal.aborted) setFound({ titleId, url: detail.artwork?.poster });
          return undefined;
        })
        .catch(() => undefined);
    }, REST_MS);
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [wanted, titleId, titleType, externalIds, isAnime]);

  return posterUrl ?? (cached || (found?.titleId === titleId ? found?.url : undefined));
}
