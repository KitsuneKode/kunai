// Every source Kunai ships, once
//
// The app, the daily status sweep, the hotfix generator and the docs all read
// this list. Adding a source means one entry here, one live fixture, and one
// `test:live:<id>` script; the roster tests name whatever is still missing.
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
  /** A page that answers when the site is up; tells "site down" from "our adapter broke". */
  readonly frontDoor: string;
  /** Loaded on demand, so listing sources does not start any of them. */
  readonly load: () => Promise<CoreProviderModule>;
};

export const PROVIDER_ROSTER: readonly ProviderRosterEntry[] = [
  {
    id: "vidlink",
    lane: "series",
    frontDoor: "https://vidlink.pro",
    load: async () => (await import("./vidlink/direct")).vidlinkProviderModule,
  },
  {
    id: "vidrock",
    lane: "series",
    frontDoor: "https://vidrock.net",
    load: async () => (await import("./vidrock/direct")).vidrockProviderModule,
  },
  {
    id: "rivestream",
    lane: "series",
    frontDoor: "https://www.rivestream.app",
    load: async () => (await import("./rivestream/direct")).rivestreamProviderModule,
  },
  {
    id: "moanatv",
    lane: "series",
    frontDoor: "https://moanatv.live",
    load: async () => (await import("./moanatv/direct")).moanatvProviderModule,
  },
  {
    id: "movy",
    lane: "series",
    frontDoor: "https://api.wecollege.net",
    load: async () => (await import("./movy/direct")).movyProviderModule,
  },
  {
    id: "vidbolt",
    lane: "series",
    frontDoor: "https://vidbolt.pro",
    load: async () => (await import("./vidbolt/direct")).vidboltProviderModule,
  },
  {
    id: "filesun",
    lane: "series",
    frontDoor: "https://pal.hls.lol",
    load: async () => (await import("./filesun/direct")).filesunProviderModule,
  },
  {
    id: "hianime",
    lane: "anime",
    frontDoor: "https://hianime.fm",
    load: async () => (await import("./hianime/direct")).hianimeProviderModule,
  },
  {
    id: "miruro",
    lane: "anime",
    frontDoor: "https://www.miruro.bz",
    load: async () => (await import("./miruro/direct")).miruroProviderModule,
  },
  {
    id: "animegg",
    lane: "anime",
    frontDoor: "https://www.animegg.org",
    load: async () => (await import("./animegg/direct")).animeggProviderModule,
  },
  {
    id: "animeonsen",
    lane: "anime",
    frontDoor: "https://api.animeonsen.xyz",
    load: async () => (await import("./animeonsen/direct")).animeonsenProviderModule,
  },
  {
    id: "kickassanime",
    lane: "anime",
    frontDoor: "https://kaa.al",
    load: async () => (await import("./kickassanime/direct")).kickassanimeProviderModule,
  },
  {
    id: "anilight",
    lane: "anime",
    frontDoor: "https://api.anilight.live",
    load: async () => (await import("./anilight/direct")).anilightProviderModule,
  },
  {
    id: "anizone",
    lane: "anime",
    frontDoor: "https://anizone.to",
    load: async () => (await import("./anizone/direct")).anizoneProviderModule,
  },
  {
    id: "anidap",
    lane: "anime",
    frontDoor: "https://anidap.lol",
    load: async () => (await import("./anidap/direct")).anidapProviderModule,
  },
  {
    id: "animeparadise",
    lane: "anime",
    frontDoor: "https://api.animeparadise.moe",
    load: async () => (await import("./animeparadise/direct")).animeparadiseProviderModule,
  },
  // AllAnime is the upstream; "allmanga" is only the directory name.
  {
    id: "allanime",
    lane: "anime",
    frontDoor: "https://api.allanime.day",
    load: async () => (await import("./allmanga/direct")).allmangaProviderModule,
  },
  {
    id: "youtube",
    lane: "youtube",
    frontDoor: "https://www.youtube.com",
    load: async () => (await import("./youtube/index")).youtubeProviderModule,
  },
];
