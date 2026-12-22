// Every source Kunai ships, once
//
// The app, the daily status sweep, the hotfix generator and the docs all read
// this list. Adding a source means one entry here, a front door in
// `scripts/front-doors.ts`, one live fixture, and one `test:live:<id>` script; the roster tests name whatever is still missing.
//
// Order here is not the order sources are tried in. That is the shipped
// priority in `@kunai/config`, which a signed hotfix manifest can change.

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

export const PROVIDER_ROSTER = [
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
    id: "vidbolt",
    lane: "series",
    load: async () => (await import("./vidbolt/direct")).vidboltProviderModule,
  },
  {
    id: "filesun",
    lane: "series",
    load: async () => (await import("./filesun/direct")).filesunProviderModule,
  },
  {
    id: "cineruv",
    lane: "series",
    load: async () => (await import("./cineruv/direct")).cineruvProviderModule,
  },
  {
    id: "vidly",
    lane: "series",
    load: async () => (await import("./vidly/direct")).vidlyProviderModule,
  },
  {
    id: "modiplay",
    lane: "series",
    load: async () => (await import("./modiplay/direct")).modiplayProviderModule,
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
    id: "animeonsen",
    lane: "anime",
    load: async () => (await import("./animeonsen/direct")).animeonsenProviderModule,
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
    id: "anizone",
    lane: "anime",
    load: async () => (await import("./anizone/direct")).anizoneProviderModule,
  },
  {
    id: "anidap",
    lane: "anime",
    load: async () => (await import("./anidap/direct")).anidapProviderModule,
  },
  {
    id: "animeparadise",
    lane: "anime",
    load: async () => (await import("./animeparadise/direct")).animeparadiseProviderModule,
  },
  // AllAnime is the upstream; "allmanga" is only the directory name.
  {
    id: "allanime",
    lane: "anime",
    load: async () => (await import("./allmanga/direct")).allmangaProviderModule,
  },
  {
    id: "youtube",
    lane: "youtube",
    load: async () => (await import("./youtube/index")).youtubeProviderModule,
  },
] as const satisfies readonly ProviderRosterEntry[];

export type ProductionProviderId = (typeof PROVIDER_ROSTER)[number]["id"];
