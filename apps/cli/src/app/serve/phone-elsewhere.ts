import { resolveProvenNumericTmdbId } from "@/domain/catalog/tmdb-identity";
import type { EpisodeInfo, TitleInfo } from "@/domain/types";
import type { StreamGateway } from "@/infra/player/stream-gateway";

import { modeOf, type KnownTitle } from "./phone-library";
import type { PhoneAudio } from "./phone-types";

/** The one site whose player the page may show. The page policy names it too. */
export const ELSEWHERE = "https://vidora.ac";

/** Another site's player fetches its video itself, so nobody asks Kunai for it. */
export const NO_GATEWAY: Pick<StreamGateway, "respond" | "stop"> = {
  respond: async () => new Response("not found", { status: 404 }),
  stop() {},
};

/**
 * The address of a player on another site, for when no source has a stream this phone
 * can play. The page keeps it in a closed box, so its ads
 * can open no window. It needs nothing from Kunai, so it also plays when iOS has
 * stopped the script. Null when the site cannot know the title.
 */
export function elsewhere(
  title: TitleInfo,
  { lane }: Pick<KnownTitle, "lane">,
  episode: EpisodeInfo,
  { start, audio }: { readonly start: number; readonly audio: PhoneAudio },
): string | null {
  const mode = modeOf(lane);
  const number = (value: string | undefined) => (value && /^\d+$/.test(value) ? value : null);
  const mal = number(title.externalIds?.malId);
  const tmdb = resolveProvenNumericTmdbId(title, mode);
  let path: string;
  if (mode === "anime") {
    if (!mal) return null;
    path = `/anime/${mal}/${episode.episode}/${audio === "dub" ? "dub" : "sub"}`;
  } else if (!tmdb) return null;
  else if (title.type === "movie") path = `/movie/${tmdb}`;
  else path = `/tv/${tmdb}/${episode.season}/${episode.episode}`;
  const address = new URL(path, ELSEWHERE);
  address.searchParams.set("autoplay", "true");
  if (start > 0) address.searchParams.set("startAt", String(Math.floor(start)));
  return address.href;
}
