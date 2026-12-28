import { expect, test } from "bun:test";

import { streamRequestToResolveInput } from "@/services/providers/stream-request-adapter";

test("streamRequestToResolveInput preserves provider-native ids for anime resolve requests", () => {
  const input = streamRequestToResolveInput(
    {
      title: {
        id: "allanime-opaque-id",
        type: "series",
        name: "Provider Native Anime",
        externalIds: {
          anilistId: "21507",
          malId: "32182",
          tmdbId: "85937",
        },
      },
      episode: {
        season: 1,
        episode: 3,
        release: { availableAt: "2026-05-19T12:00:00.000Z", status: "released" },
      },
      audioPreference: "sub",
      subtitlePreference: "en",
      selectedSourceId: " source-a ",
      selectedStreamId: " stream-a-1080 ",
    },
    "anime",
  );

  expect(input.title.id).toBe("allanime-opaque-id");
  expect(input.title.anilistId).toBe("21507");
  expect(input.title.malId).toBe("32182");
  expect(input.title.tmdbId).toBe("85937");
  expect(input.title.externalIds).toEqual({
    anilistId: "21507",
    malId: "32182",
    tmdbId: "85937",
  });
  expect(input.episode?.release?.availableAt).toBe("2026-05-19T12:00:00.000Z");
  expect(input.preferredSourceId).toBe("source-a");
  expect(input.preferredStreamId).toBe("stream-a-1080");
});

test("streamRequestToResolveInput maps en audio preference to dub presentation", () => {
  const input = streamRequestToResolveInput(
    {
      title: {
        id: "allanime-opaque-id",
        type: "series",
        name: "Provider Native Anime",
      },
      episode: { season: 1, episode: 1 },
      audioPreference: "en",
      subtitlePreference: "en",
    },
    "anime",
  );

  expect(input.preferredPresentation).toBe("dub");
  expect(input.preferredAudioLanguage).toBe("en");
});

test("streamRequestToResolveInput maps startup priority", () => {
  const input = streamRequestToResolveInput(
    {
      title: {
        id: "1396",
        type: "series",
        name: "Breaking Bad",
        externalIds: { tmdbId: "1396" },
      },
      episode: { season: 1, episode: 2 },
      audioPreference: "original",
      subtitlePreference: "en",
      startupPriority: "fast",
    },
    "series",
    "play",
    "tmdb",
  );

  expect(input.startupPriority).toBe("fast");
  expect(input.title.tmdbId).toBe("1396");
});

test("streamRequestToResolveInput normalizes anilist catalog ids for miruro", () => {
  const input = streamRequestToResolveInput(
    {
      title: {
        id: "20431",
        type: "series",
        name: "Hozuki's Coolheadedness",
        externalIds: { anilistId: "20431" },
      },
      episode: { season: 1, episode: 1 },
      audioPreference: "original",
      subtitlePreference: "en",
    },
    "anime",
    "play",
    "anilist",
  );

  expect(input.title.id).toBe("20431");
  expect(input.title.anilistId).toBe("20431");
});

test("streamRequestToResolveInput does not infer anilistId without catalog identity", () => {
  const input = streamRequestToResolveInput(
    {
      title: {
        id: "20431",
        type: "series",
        name: "Hozuki's Coolheadedness",
      },
      episode: { season: 1, episode: 1 },
      audioPreference: "original",
      subtitlePreference: "en",
    },
    "anime",
  );

  expect(input.title.anilistId).toBeUndefined();
});

test("streamRequestToResolveInput uses stored provider native id for allanime resolve", () => {
  const input = streamRequestToResolveInput(
    {
      title: {
        id: "20431",
        type: "series",
        name: "Hozuki's Coolheadedness",
        externalIds: {
          anilistId: "20431",
          providerNativeIds: { allanime: "bxCKTnota29uSRnZw" },
        },
      },
      episode: { season: 1, episode: 1 },
      audioPreference: "sub",
      subtitlePreference: "en",
    },
    "anime",
    "play",
    "provider-native",
    "allanime",
  );

  expect(input.title.id).toBe("bxCKTnota29uSRnZw");
  expect(input.title.anilistId).toBe("20431");
});

test("anime title with tmdb id adapts to series coordinates for tmdb providers", () => {
  const input = streamRequestToResolveInput(
    {
      title: {
        id: "1535",
        type: "series",
        name: "Death Note",
        isAnime: true,
        externalIds: { anilistId: "1535", tmdbId: "13916" },
      },
      episode: { season: 1, episode: 5 },
      audioPreference: "sub",
      subtitlePreference: "en",
    },
    "anime",
    "play",
    "tmdb",
    "videasy",
    { tmdbSeasonHint: 1 },
  );

  expect(input.mediaKind).toBe("series");
  expect(input.title.id).toBe("13916");
  expect(input.episode?.season).toBe(1);
  expect(input.episode?.episode).toBe(5);
  expect(input.preferredSubtitleDelivery).toBe("external");
});

test("anime title without an episode season map keeps anime kind (fail closed)", () => {
  const input = streamRequestToResolveInput(
    {
      title: {
        id: "1535",
        type: "series",
        name: "Death Note",
        isAnime: true,
        externalIds: { anilistId: "1535", tmdbId: "13916" },
      },
      episode: { season: 1, episode: 5 },
      audioPreference: "sub",
      subtitlePreference: "en",
    },
    "anime",
    "play",
    "tmdb",
    "videasy",
  );

  expect(input.mediaKind).toBe("anime");
});

test("anime movie with tmdb id adapts to movie kind without an episode map", () => {
  const input = streamRequestToResolveInput(
    {
      title: {
        id: "199",
        type: "movie",
        name: "Spirited Away",
        isAnime: true,
        externalIds: { anilistId: "199", tmdbId: "129" },
      },
      audioPreference: "sub",
      subtitlePreference: "en",
    },
    "anime",
    "play",
    "tmdb",
    "videasy",
  );

  expect(input.mediaKind).toBe("movie");
  expect(input.title.id).toBe("129");
});

test("tmdb-lane anime adapts to anime kind for anilist providers on season 1", () => {
  const input = streamRequestToResolveInput(
    {
      title: {
        id: "tmdb:13916",
        type: "series",
        name: "Death Note",
        isAnime: true,
        externalIds: { anilistId: "1535", tmdbId: "13916" },
      },
      episode: { season: 1, episode: 5 },
      audioPreference: "original",
      subtitlePreference: "en",
    },
    "series",
    "play",
    "anilist",
    "miruro",
  );

  expect(input.mediaKind).toBe("anime");
  expect(input.title.id).toBe("1535");
  expect(input.episode?.episode).toBe(5);
});

test("tmdb-lane anime fails closed for unmapped later seasons on anime providers", () => {
  const input = streamRequestToResolveInput(
    {
      title: {
        id: "tmdb:13916",
        type: "series",
        name: "Example Multi-Cour",
        isAnime: true,
        externalIds: { anilistId: "1535", tmdbId: "13916" },
      },
      episode: { season: 2, episode: 3 },
      audioPreference: "original",
      subtitlePreference: "en",
    },
    "series",
    "play",
    "anilist",
    "miruro",
  );

  expect(input.mediaKind).toBe("series");
});

test("western series stays untouched by dual-lane adaptation", () => {
  const input = streamRequestToResolveInput(
    {
      title: {
        id: "tmdb:1396",
        type: "series",
        name: "Breaking Bad",
        externalIds: { tmdbId: "1396" },
      },
      episode: { season: 1, episode: 2 },
      audioPreference: "original",
      subtitlePreference: "en",
    },
    "series",
    "play",
    "tmdb",
    "videasy",
  );

  expect(input.mediaKind).toBe("series");
  expect(input.title.id).toBe("1396");
});

test("preserves absoluteEpisode for anime provider resolution", () => {
  const input = streamRequestToResolveInput(
    {
      title: {
        id: "151807",
        type: "series",
        name: "Solo Leveling",
        isAnime: true,
        externalIds: { anilistId: "151807" },
      },
      episode: { season: 2, episode: 1, absoluteEpisode: 13 },
      audioPreference: "original",
      subtitlePreference: "en",
    },
    "anime",
    "play",
    "provider-native",
    "anidb",
  );

  expect(input.episode).toEqual({ season: 2, episode: 1, absoluteEpisode: 13 });
  expect(input.title.id).toBe("151807");
  expect(input.title.anilistId).toBe("151807");
});

/**
 * A provider-native catalog answers search with its own id and nothing else.
 * AniDB returns `gintama-1816` and only learns the AniList id later, when
 * `listEpisodes` reads the show page — and `EpisodeIdentity` has nowhere to
 * carry it, so it died on the episode rows. Falling back from AniDB to Miruro
 * then handed over a title with no AniList id and was rejected
 * `unsupported-title`, which with AllAnime gated upstream left the default
 * anime provider with no reachable fallback at all.
 */
test("lifts an episode-discovered AniList id onto the title so fallbacks can use it", () => {
  const input = streamRequestToResolveInput(
    {
      title: {
        id: "gintama-1816",
        type: "series",
        name: "Gintama",
        externalIds: { providerNativeIds: { anidb: "gintama-1816" } },
      },
      episode: {
        season: 1,
        episode: 9,
        externalIds: { anilistId: "918", malId: "918" },
      },
      audioPreference: "sub",
      subtitlePreference: "en",
    },
    "anime",
  );

  // What Miruro's resolveMiruroAnilistId() reads.
  expect(input.title.anilistId).toBe("918");
  expect(input.title.malId).toBe("918");
  // The native id must survive: it is how AniDB itself addresses the show.
  expect(input.title.externalIds?.providerNativeIds?.anidb).toBe("gintama-1816");
  expect(input.title.id).toBe("gintama-1816");
});

test("an episode never overrides an identity the title already holds", () => {
  const input = streamRequestToResolveInput(
    {
      title: {
        id: "anilist:21",
        type: "series",
        name: "One Piece",
        externalIds: { anilistId: "21" },
      },
      episode: {
        season: 1,
        episode: 1,
        // Stale row from a mismatched catalog must not rewrite the title.
        externalIds: { anilistId: "999999" },
      },
      audioPreference: "sub",
      subtitlePreference: "en",
    },
    "anime",
  );

  expect(input.title.anilistId).toBe("21");
});

test("forwards non-anime audio languages and strips sentinel subtitle preferences", () => {
  const hindiMovie = streamRequestToResolveInput(
    {
      title: {
        id: "tmdb:438631",
        type: "movie",
        name: "Dune",
        externalIds: { tmdbId: "438631" },
      },
      audioPreference: "hi",
      subtitlePreference: "interactive",
      qualityPreference: "2160p",
    },
    "series",
  );
  expect(hindiMovie.preferredAudioLanguage).toBe("hi");
  expect(hindiMovie.preferredSubtitleLanguage).toBeUndefined();
  expect(hindiMovie.qualityPreference).toBe("2160p");

  const originalMovie = streamRequestToResolveInput(
    {
      title: {
        id: "tmdb:438631",
        type: "movie",
        name: "Dune",
        externalIds: { tmdbId: "438631" },
      },
      audioPreference: "original",
      subtitlePreference: "pt",
    },
    "series",
  );
  expect(originalMovie.preferredAudioLanguage).toBeUndefined();
  expect(originalMovie.preferredSubtitleLanguage).toBe("pt");
});

test("a title's other names reach the source, once each, in both identity shapes", () => {
  const request = {
    title: {
      id: "anilist:97940",
      type: "series" as const,
      name: "Black Clover Season 2",
      titleAliases: [
        { kind: "romaji" as const, value: "Black Clover 2nd Season" },
        { kind: "synonym" as const, value: "Black Clover 2nd Season" },
      ],
    },
    audioPreference: "original",
    subtitlePreference: "en",
  };
  for (const catalogIdentity of [undefined, "anilist" as const]) {
    const input = streamRequestToResolveInput(request, "anime", "play", catalogIdentity);
    expect(input.title.aliases).toEqual(["Black Clover 2nd Season"]);
  }
});

test("a channel row asks for its own video, wherever it now sits in the list", () => {
  const input = streamRequestToResolveInput(
    {
      title: { id: "youtube:@channel", type: "series", name: "Channel" },
      episode: { season: 1, episode: 3, externalIds: { youtubeId: "dQw4w9WgXcQ" } },
      audioPreference: "original",
      subtitlePreference: "none",
    },
    "youtube",
  );
  expect(input.title.id).toBe("youtube:@channel");
  expect(input.title.externalIds?.youtubeId).toBe("dQw4w9WgXcQ");
});
