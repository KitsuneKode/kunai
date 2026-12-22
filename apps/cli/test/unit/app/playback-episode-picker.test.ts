import { describe, expect, test } from "bun:test";

import {
  buildEpisodePickerOption,
  buildPlaybackEpisodePickerOptions,
  formatEpisodePickerSubtitle,
  renderEpisodeWatchProgressBar,
} from "@/app/playback/playback-episode-picker";
import type { EpisodePickerOption, TitleInfo } from "@/domain/types";
import type { HistoryProgress } from "@kunai/storage";

const seriesTitle: TitleInfo = {
  id: "series-1",
  name: "Example Series",
  type: "series",
};

function progress(overrides: Partial<HistoryProgress>): HistoryProgress {
  return {
    key: "k",
    titleId: "series-1",
    mediaKind: "series",
    title: "Example Series",
    season: 2,
    episode: 5,
    positionSeconds: 0,
    durationSeconds: 3600,
    completed: false,
    providerId: "vidking",
    updatedAt: "2026-04-29T00:00:00.000Z",
    createdAt: "2026-04-29T00:00:00.000Z",
    ...overrides,
  };
}

const WATCHED_ENTRIES: HistoryProgress[] = [
  progress({ season: 2, episode: 5, positionSeconds: 3600, completed: true }),
  progress({
    season: 2,
    episode: 6,
    positionSeconds: 600,
    completed: false,
    updatedAt: "2026-04-29T01:00:00.000Z",
  }),
];

describe("formatEpisodePickerSubtitle", () => {
  test("formats series context with completion percentage", () => {
    const subtitle = formatEpisodePickerSubtitle({
      seriesName: "Breaking Bad",
      season: 2,
      options: [
        { value: "1", label: "E01", tone: "success" },
        { value: "2", label: "E02", tone: "success" },
        { value: "3", label: "E03", tone: "info" },
        { value: "4", label: "E04" },
      ],
    });

    expect(subtitle).toBe("Breaking Bad  ·  S02  ·  4 eps  ·  50% complete");
  });

  test("omits completion when nothing is watched", () => {
    const subtitle = formatEpisodePickerSubtitle({
      seriesName: "Example Series",
      season: 1,
      options: [
        { value: "1", label: "E01" },
        { value: "2", label: "E02", tone: "info" },
      ],
    });

    expect(subtitle).toBe("Example Series  ·  S01  ·  2 eps");
  });
});

describe("renderEpisodeWatchProgressBar", () => {
  test("renders a ten-block watch bar", () => {
    expect(renderEpisodeWatchProgressBar(47)).toBe("[█████░░░░░]");
    expect(renderEpisodeWatchProgressBar(0)).toBe("[░░░░░░░░░░]");
    expect(renderEpisodeWatchProgressBar(100)).toBe("[██████████]");
  });
});

describe("buildEpisodePickerOption", () => {
  test("in-progress episode: clean detail + percent badge, no inline progress bar", () => {
    const option = buildEpisodePickerOption({
      season: 2,
      episode: 6,
      label: "Episode 6  ·  The Next One",
      baseDetail: "unknown year",
      current: false,
      history: WATCHED_ENTRIES[1],
    });

    // Row detail stays minimal (air date); the glyph badge carries the state.
    expect(option.detail).toBe("unknown year");
    expect(option.tone).toBe("warning");
    expect(option.badge).toBe("17%");
  });

  test("forwards previewBody synopsis", () => {
    const option = buildEpisodePickerOption({
      season: 1,
      episode: 1,
      label: "Episode 1",
      baseDetail: "meta",
      previewBody: "A long synopsis for the preview rail.",
      current: true,
    });

    expect(option.previewBody).toBe("A long synopsis for the preview rail.");
  });

  test("current episode: neutral label + ▸ badge (no ▶ prefix, no rainbow)", () => {
    const option = buildEpisodePickerOption({
      season: 1,
      episode: 2,
      label: "Episode 2",
      current: true,
    });

    expect(option.label).toBe("Episode 2");
    expect(option.tone).toBe("warning");
    expect(option.badge).toBe("▸");
  });

  test("watched episode: ✓ badge in success tone", () => {
    const option = buildEpisodePickerOption({
      season: 2,
      episode: 5,
      label: "Episode 5",
      baseDetail: "2026-01-01",
      current: false,
      history: WATCHED_ENTRIES[0],
    });

    expect(option.label).toBe("Episode 5");
    expect(option.detail).toBe("2026-01-01");
    expect(option.tone).toBe("success");
    expect(option.badge).toBe("✓");
  });

  test("drops a baseDetail that repeats the label verbatim", () => {
    // HiAnime/AniLight/AniDAP catalog rows carry detail "Episode N" next to a
    // label that already reads "Episode N" — rendering both duplicated the row
    // text in the live picker.
    const option = buildEpisodePickerOption({
      season: 1,
      episode: 1,
      label: "Episode 1",
      baseDetail: "Episode 1",
      current: false,
    });

    expect(option.detail).toBeUndefined();
  });

  test("drops a baseDetail that is a prefix of a titled label", () => {
    const option = buildEpisodePickerOption({
      season: 1,
      episode: 1,
      label: "Episode 1 · Enter: Naruto Uzumaki!",
      baseDetail: "Episode 1",
      current: false,
    });

    expect(option.detail).toBeUndefined();
  });

  test("keeps a baseDetail that adds information beyond the label", () => {
    const option = buildEpisodePickerOption({
      season: 1,
      episode: 1,
      label: "Episode 1",
      baseDetail: "aired Oct 2002",
      current: false,
    });

    expect(option.detail).toBe("aired Oct 2002");
  });
});

describe("buildPlaybackEpisodePickerOptions", () => {
  test("offline picker derives series episodes only from the downloaded index", async () => {
    let loadCalls = 0;
    const result = await buildPlaybackEpisodePickerOptions({
      title: seriesTitle,
      currentEpisode: { season: 2, episode: 5 },
      isAnime: false,
      networkAllowed: false,
      downloadedEpisodes: new Set(["1:9", "2:7", "2:5", "2:6"]),
      watchedEntries: WATCHED_ENTRIES,
      loadEpisodes: async () => {
        loadCalls += 1;
        return [];
      },
    });

    expect(loadCalls).toBe(0);
    expect(result.options.map((option) => option.value)).toEqual(["2:5", "2:6", "2:7"]);
    expect(result.options[0]).toMatchObject({ badge: "✓", tone: "success" });
    expect(result.initialIndex).toBe(0);
  });

  test("a failed season fetch leaves visible retry copy instead of rejecting the picker", async () => {
    const result = await buildPlaybackEpisodePickerOptions({
      title: seriesTitle,
      currentEpisode: { season: 2, episode: 5 },
      isAnime: false,
      loadEpisodes: async () => {
        throw new Error("offline");
      },
    });

    expect(result.options).toEqual([]);
    expect(result.subtitle).toContain("S02");
    expect(result.subtitle).toContain("couldn't load the episodes");
    expect(result.subtitle).toContain("check your connection");
  });

  test("anime path prefers animeEpisodes labels over numbered stubs", async () => {
    const options = await buildPlaybackEpisodePickerOptions({
      title: seriesTitle,
      currentEpisode: { season: 1, episode: 2 },
      isAnime: true,
      animeEpisodeCount: 12,
      animeEpisodes: [
        { index: 1, label: "Episode 1 · Beginnings", detail: "Air date", name: "Beginnings" },
        { index: 2, label: "Episode 2 · Rising", detail: "Air date", name: "Rising" },
      ],
    });

    expect(options.options[1]?.label).toContain("Rising");
    expect(options.options[1]?.label).not.toBe("Episode 2");
  });

  test("uses provider episode catalogs for anime and marks the current episode", async () => {
    const animeEpisodes: EpisodePickerOption[] = [
      { index: 1, label: "Episode 1", detail: "Source episode 1" },
      {
        index: 2,
        label: "Episode 2",
        detail: "Source episode 2",
        previewImageUrl: "https://img.example/anime-e2.jpg",
      },
    ];

    const result = await buildPlaybackEpisodePickerOptions({
      title: seriesTitle,
      currentEpisode: { season: 1, episode: 2 },
      isAnime: true,
      animeEpisodes,
    });

    expect(result.subtitle).toBe("Example Series  ·  S01  ·  2 eps");
    expect(result.initialIndex).toBe(1);
    expect(result.options).toEqual([
      {
        value: "1:1",
        label: "Episode 1",
        detail: "Source episode 1",
        previewBody: "Source episode 1",
        previewImageUrl: undefined,
        tone: undefined,
        badge: undefined,
      },
      {
        value: "1:2",
        label: "Episode 2",
        detail: "Source episode 2",
        previewBody: "Source episode 2",
        previewImageUrl: "https://img.example/anime-e2.jpg",
        tone: "warning",
        badge: "▸",
      },
    ]);
  });

  test("falls back to episode count for anime when provider catalog is missing", async () => {
    const result = await buildPlaybackEpisodePickerOptions({
      title: { ...seriesTitle, episodeCount: 3 },
      currentEpisode: { season: 1, episode: 2 },
      isAnime: true,
    });

    expect(result.subtitle).toBe("Example Series  ·  S01  ·  3 eps");
    expect(result.initialIndex).toBe(1);
    expect(result.options.map((option) => option.value)).toEqual(["1:1", "1:2", "1:3"]);
    expect(result.options[1]).toMatchObject({
      label: "Episode 2",
      tone: "warning",
      badge: "▸",
    });
  });

  test("loads season episodes for series playback", async () => {
    const realDateNow = Date.now;
    Date.now = () => Date.parse("2026-05-17T00:00:00.000Z");
    try {
      const result = await buildPlaybackEpisodePickerOptions({
        title: seriesTitle,
        currentEpisode: { season: 2, episode: 5 },
        isAnime: false,
        watchedEntries: WATCHED_ENTRIES,
        loadEpisodes: async () => [
          {
            number: 5,
            name: "The Current One",
            airDate: "2026-01-01",
            overview: "A test overview",
            stillPath: "https://img.example/s02e05.jpg",
          },
          {
            number: 6,
            name: "The Next One",
            airDate: "",
            overview: "",
          },
        ],
      });

      expect(result.subtitle).toBe("Example Series  ·  S02  ·  2 eps  ·  50% complete");
      expect(result.initialIndex).toBe(0);
      expect(result.options).toEqual([
        {
          value: "2:5",
          label: "Episode 5  ·  The Current One",
          detail: "Jan 1, 2026",
          previewBody: "A test overview",
          previewImageUrl: "https://img.example/s02e05.jpg",
          tone: "success",
          badge: "✓",
        },
        {
          value: "2:6",
          label: "Episode 6  ·  The Next One",
          detail: "unknown air date",
          previewBody: undefined,
          previewImageUrl: undefined,
          tone: "warning",
          badge: "17%",
        },
      ]);
    } finally {
      Date.now = realDateNow;
    }
  });

  test("returns an empty picker for movies", async () => {
    const result = await buildPlaybackEpisodePickerOptions({
      title: { id: "movie-1", name: "Film", type: "movie" },
      currentEpisode: { season: 1, episode: 1 },
      isAnime: false,
    });

    expect(result.options).toEqual([]);
    expect(result.subtitle).toBe("Episode picker is only available for episodic playback");
    expect(result.initialIndex).toBe(0);
  });
});
