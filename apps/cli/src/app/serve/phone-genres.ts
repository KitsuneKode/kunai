import type { SearchIntent } from "@/domain/search/SearchIntent";

import type { PhoneLane } from "./phone-types";

/** TMDB files horror and thrillers under films only, and answers with everything when asked for series. */
const FILMS_ONLY: ReadonlySet<string> = new Set(["horror", "thriller"]);

/** What the page offers, by the names the catalogs know. */
export const GENRES: Readonly<Record<PhoneLane, readonly string[]>> = {
  screen: [
    "action",
    "comedy",
    "drama",
    "science-fiction",
    "horror",
    "thriller",
    "crime",
    "mystery",
    "romance",
    "animation",
    "family",
    "documentary",
  ],
  anime: [
    "action",
    "adventure",
    "comedy",
    "drama",
    "fantasy",
    "romance",
    "slice-of-life",
    "sports",
    "supernatural",
    "psychological",
  ],
};

export function genreIntent(name: string, lane: PhoneLane): SearchIntent | null {
  if (!GENRES[lane].includes(name)) return null;
  return {
    query: "",
    mode: lane === "anime" ? "anime" : "all",
    filters: {
      genres: [name],
      type: lane === "anime" ? undefined : FILMS_ONLY.has(name) ? "movie" : "all",
    },
    sort: "popular",
  };
}
