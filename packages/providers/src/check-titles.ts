// The title each source is tried with, by the daily check and by the Sources page.

import type { ProviderResolveInput } from "@kunai/types";

import type { ProviderLane } from "./source-roster";

const MOVIE_INPUT: ProviderResolveInput = {
  allowedRuntimes: ["direct-http"],
  intent: "play",
  mediaKind: "movie",
  title: { id: "tmdb:550", kind: "movie", title: "Fight Club", tmdbId: "550" },
  episode: { season: 1, episode: 1 },
};

const ONE_PIECE_ANILIST: ProviderResolveInput = {
  allowedRuntimes: ["direct-http"],
  intent: "play",
  mediaKind: "anime",
  title: { id: "anilist:21", kind: "anime", title: "One Piece", anilistId: "21" },
  episode: { season: 1, episode: 1 },
};

const ALLMANGA_ONE_PIECE: ProviderResolveInput = {
  allowedRuntimes: ["direct-http"],
  intent: "play",
  mediaKind: "anime",
  title: { id: "allanime:ReooPAxPMsHM4KPMY", kind: "anime", title: "One Piece" },
  episode: { season: 1, episode: 1 },
};

const YOUTUBE_INPUT: ProviderResolveInput = {
  allowedRuntimes: ["direct-http"],
  intent: "play",
  mediaKind: "video",
  title: {
    id: "youtube:dQw4w9WgXcQ",
    kind: "video",
    title: "Rick Astley - Never Gonna Give You Up",
  },
  episode: { season: 1, episode: 1 },
};

const LANE_TITLE = {
  series: MOVIE_INPUT,
  anime: ONE_PIECE_ANILIST,
  youtube: YOUTUBE_INPUT,
} satisfies Record<ProviderLane, ProviderResolveInput>;

/** Sources whose catalogue does not answer the lane's usual title. */
const OWN_TITLE: Readonly<Record<string, ProviderResolveInput>> = {
  allanime: ALLMANGA_ONE_PIECE,
};

/** A well-known title this source should have. */
export function checkTitleFor(sourceId: string, lane: ProviderLane): ProviderResolveInput {
  return OWN_TITLE[sourceId] ?? LANE_TITLE[lane];
}
