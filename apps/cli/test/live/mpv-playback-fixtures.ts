import type { TitleInfo } from "@/domain/types";

type MpvFixture = {
  title: TitleInfo;
  mode: "series" | "anime" | "youtube";
  season?: number;
  episode?: number;
};

export const MPV_PLAYBACK_FIXTURES = new Map<string, MpvFixture>([
  [
    "rivestream",
    {
      title: { id: "1396", type: "series", name: "Breaking Bad" },
      mode: "series",
      season: 1,
      episode: 1,
    },
  ],
  [
    "vidlink",
    {
      title: { id: "27205", type: "movie", name: "Inception" },
      mode: "series",
    },
  ],
  [
    "vidrock",
    {
      title: { id: "550", type: "movie", name: "Fight Club" },
      mode: "series",
    },
  ],
  [
    "movy",
    {
      title: { id: "550", type: "movie", name: "Fight Club" },
      mode: "series",
    },
  ],
  [
    "cineruv",
    {
      title: { id: "550", type: "movie", name: "Fight Club", year: "1999" },
      mode: "series",
    },
  ],
  [
    "modiplay",
    {
      title: { id: "550", type: "movie", name: "Fight Club", year: "1999" },
      mode: "series",
    },
  ],
  [
    "punkflix",
    {
      title: { id: "438631", type: "movie", name: "Dune", year: "2021" },
      mode: "series",
    },
  ],
  [
    "kaizoku-films",
    {
      title: { id: "438631", type: "movie", name: "Dune", year: "2021" },
      mode: "series",
    },
  ],
  [
    "imovies",
    {
      title: { id: "438631", type: "movie", name: "Dune", year: "2021" },
      mode: "series",
    },
  ],
  [
    "cyneva",
    {
      title: { id: "438631", type: "movie", name: "Dune", year: "2021" },
      mode: "series",
    },
  ],
  [
    "vumeto",
    {
      title: { id: "438631", type: "movie", name: "Dune", year: "2021" },
      mode: "series",
    },
  ],
  [
    "hianime",
    {
      title: { id: "naruto-1335", type: "series", name: "Naruto", isAnime: true },
      mode: "anime",
      season: 1,
      episode: 1,
    },
  ],
  [
    "miruro",
    {
      title: {
        id: "anilist:21",
        type: "series",
        name: "One Piece",
        isAnime: true,
        externalIds: { anilistId: "21" },
      },
      mode: "anime",
      season: 1,
      episode: 1159,
    },
  ],
  [
    "animegg",
    {
      title: { id: "animegg:naruto", type: "series", name: "Naruto", isAnime: true },
      mode: "anime",
      season: 1,
      episode: 1,
    },
  ],
  [
    "kickassanime",
    {
      title: { id: "kickassanime:naruto", type: "series", name: "Naruto", isAnime: true },
      mode: "anime",
      season: 1,
      episode: 1,
    },
  ],
  [
    "anilight",
    {
      title: {
        id: "anilist:21",
        type: "series",
        name: "One Piece",
        isAnime: true,
        externalIds: { anilistId: "21" },
      },
      mode: "anime",
      season: 1,
      episode: 1,
    },
  ],
  [
    "kaizoku",
    {
      title: {
        id: "anilist:21",
        type: "series",
        name: "One Piece",
        isAnime: true,
        externalIds: { anilistId: "21" },
      },
      mode: "anime",
      season: 1,
      episode: 1,
    },
  ],
  [
    "piratexplay",
    {
      title: {
        id: "anilist:20",
        type: "series",
        name: "Naruto",
        isAnime: true,
        externalIds: { anilistId: "20" },
      },
      mode: "anime",
      season: 1,
      episode: 1,
    },
  ],
  [
    "animelok",
    {
      title: {
        id: "anilist:20",
        type: "series",
        name: "Naruto",
        isAnime: true,
        externalIds: { anilistId: "20" },
      },
      mode: "anime",
      season: 1,
      episode: 1,
    },
  ],
  [
    "animesalt",
    {
      title: {
        id: "anilist:20",
        type: "series",
        name: "Naruto",
        isAnime: true,
        externalIds: { anilistId: "20" },
      },
      mode: "anime",
      season: 1,
      episode: 1,
    },
  ],
  [
    "koianime",
    {
      title: {
        id: "anilist:154587",
        type: "series",
        name: "Frieren: Beyond Journey's End",
        isAnime: true,
        externalIds: { anilistId: "154587" },
      },
      mode: "anime",
      season: 1,
      episode: 1,
    },
  ],
  [
    "aniclover",
    {
      title: {
        id: "anilist:154587",
        type: "series",
        name: "Frieren: Beyond Journey's End",
        isAnime: true,
        externalIds: { anilistId: "154587" },
      },
      mode: "anime",
      season: 1,
      episode: 1,
    },
  ],
  [
    "anidap",
    {
      title: {
        id: "anilist:21",
        type: "series",
        name: "One Piece",
        isAnime: true,
        externalIds: { anilistId: "21" },
      },
      mode: "anime",
      season: 1,
      episode: 1,
    },
  ],
  [
    "anizone",
    {
      title: {
        id: "anilist:21",
        type: "series",
        name: "One Piece",
        year: "1999",
        isAnime: true,
        externalIds: { anilistId: "21" },
      },
      mode: "anime",
      season: 1,
      episode: 1,
    },
  ],
  [
    "allanime",
    {
      title: {
        id: "SJms742bSTrcyJZay",
        type: "series",
        name: "Kimetsu no Yaiba",
        isAnime: true,
      },
      mode: "anime",
      season: 1,
      episode: 1,
    },
  ],
  [
    "youtube",
    {
      title: {
        id: "youtube:jNQXAC9IVRw",
        type: "movie",
        name: "Me at the zoo",
        externalIds: { youtubeId: "jNQXAC9IVRw" },
      },
      mode: "youtube",
    },
  ],
]);
