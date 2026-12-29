// Apart from `roster.ts` so that a source pack does not carry the YouTube package.

import type { CoreProviderModule } from "@kunai/core";

export type ProviderLane = "series" | "anime" | "youtube";

export type ProviderRosterEntry = {
  /** The id saved in settings and history. Never rename one. */
  readonly id: string;
  /** `series` is films and shows together: they share one fallback order. */
  readonly lane: ProviderLane;
  /** Loaded on demand, so listing sources does not start any of them. */
  readonly load: () => Promise<CoreProviderModule>;
};

/** Every source a source pack can update: all of them except YouTube. */
export const SOURCE_ROSTER = [
  {
    id: "vidlink",
    lane: "series",
    load: async () => (await import("./vidlink/direct")).vidlinkProviderModule,
  },
  {
    id: "vidrock",
    lane: "series",
    load: async () => (await import("./vidrock/direct")).vidrockProviderModule,
  },
  {
    id: "rivestream",
    lane: "series",
    load: async () => (await import("./rivestream/direct")).rivestreamProviderModule,
  },
  {
    id: "movy",
    lane: "series",
    load: async () => (await import("./movy/direct")).movyProviderModule,
  },
  {
    id: "cineruv",
    lane: "series",
    load: async () => (await import("./cineruv/direct")).cineruvProviderModule,
  },
  {
    id: "modiplay",
    lane: "series",
    load: async () => (await import("./modiplay/direct")).modiplayProviderModule,
  },
  {
    id: "punkflix",
    lane: "series",
    load: async () => (await import("./punkflix/direct")).punkflixProviderModule,
  },
  {
    id: "kaizoku-films",
    lane: "series",
    load: async () => (await import("./kaizoku-films/direct")).kaizokuFilmsProviderModule,
  },
  {
    id: "imovies",
    lane: "series",
    load: async () => (await import("./imovies/direct")).imoviesProviderModule,
  },
  {
    id: "hianime",
    lane: "anime",
    load: async () => (await import("./hianime/direct")).hianimeProviderModule,
  },
  {
    id: "miruro",
    lane: "anime",
    load: async () => (await import("./miruro/direct")).miruroProviderModule,
  },
  {
    id: "animegg",
    lane: "anime",
    load: async () => (await import("./animegg/direct")).animeggProviderModule,
  },
  {
    id: "kickassanime",
    lane: "anime",
    load: async () => (await import("./kickassanime/direct")).kickassanimeProviderModule,
  },
  {
    id: "anilight",
    lane: "anime",
    load: async () => (await import("./anilight/direct")).anilightProviderModule,
  },
  {
    id: "kaizoku",
    lane: "anime",
    load: async () => (await import("./kaizoku/direct")).kaizokuProviderModule,
  },
  {
    id: "anizone",
    lane: "anime",
    load: async () => (await import("./anizone/direct")).anizoneProviderModule,
  },
  {
    id: "piratexplay",
    lane: "anime",
    load: async () => (await import("./piratexplay/direct")).piratexplayProviderModule,
  },
  {
    id: "anidap",
    lane: "anime",
    load: async () => (await import("./anidap/direct")).anidapProviderModule,
  },
  // AllAnime is the upstream; "allmanga" is only the directory name.
  {
    id: "allanime",
    lane: "anime",
    load: async () => (await import("./allmanga/direct")).allmangaProviderModule,
  },
  {
    id: "koianime",
    lane: "anime",
    load: async () => (await import("./koianime/direct")).koianimeProviderModule,
  },
  {
    id: "cyneva",
    lane: "series",
    load: async () => (await import("./cyneva/direct")).cynevaProviderModule,
  },
  {
    id: "vumeto",
    lane: "series",
    load: async () => (await import("./vumeto/direct")).vumetoProviderModule,
  },
  {
    id: "animelok",
    lane: "anime",
    load: async () => (await import("./animelok/direct")).animelokProviderModule,
  },
  {
    id: "animesalt",
    lane: "anime",
    load: async () => (await import("./animesalt/direct")).animesaltProviderModule,
  },
  {
    id: "aniclover",
    lane: "anime",
    load: async () => (await import("./aniclover/direct")).anicloverProviderModule,
  },
] as const satisfies readonly ProviderRosterEntry[];
