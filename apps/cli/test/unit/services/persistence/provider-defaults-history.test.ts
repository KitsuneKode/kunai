import { describe, expect, test } from "bun:test";

import {
  CURRENT_PROVIDER_DEFAULTS_REVISION,
  readProviderDefaultsRevision,
  shouldMigrateInheritedAnimeDefaults,
  shouldMigrateInheritedSeriesDefaults,
} from "@/services/persistence/provider-defaults-history";

describe("provider-defaults-history", () => {
  test("revision 28 only migrates exact inherited lists", () => {
    const saved = {
      providerDefaultsRevision: 28,
      provider: "imovies",
      providerPriority: [
        "vidrock",
        "kaizoku-films",
        "cineruv",
        "rivestream",
        "cyneva",
        "punkflix",
        "movy",
        "vumeto",
        "modiplay",
        "vidlink",
      ],
      animeProvider: "kaizoku",
      animeProviderPriority: [
        "hianime",
        "anizone",
        "kickassanime",
        "koianime",
        "anilight",
        "animelok",
        "piratexplay",
        "animesalt",
        "animegg",
        "anidap",
        "allanime",
        "miruro",
      ],
    };
    expect(shouldMigrateInheritedAnimeDefaults(saved)).toBe(true);
    expect(shouldMigrateInheritedSeriesDefaults(saved)).toBe(true);
    expect(shouldMigrateInheritedAnimeDefaults({ ...saved, animeProvider: "hianime" })).toBe(false);
    expect(
      shouldMigrateInheritedSeriesDefaults({
        ...saved,
        providerPriority: saved.providerPriority.toReversed(),
      }),
    ).toBe(false);
  });

  test("revision 27 only migrates exact inherited lists", () => {
    const saved = {
      providerDefaultsRevision: 27,
      provider: "imovies",
      providerPriority: [
        "vidrock",
        "kaizoku-films",
        "punkflix",
        "movy",
        "cyneva",
        "rivestream",
        "cineruv",
        "vumeto",
        "modiplay",
        "vidlink",
      ],
      animeProvider: "kaizoku",
      animeProviderPriority: [
        "hianime",
        "koianime",
        "anizone",
        "anilight",
        "kickassanime",
        "animegg",
        "piratexplay",
        "animesalt",
        "animelok",
        "anidap",
        "allanime",
        "miruro",
      ],
    };
    expect(shouldMigrateInheritedAnimeDefaults(saved)).toBe(true);
    expect(shouldMigrateInheritedSeriesDefaults(saved)).toBe(true);
    expect(shouldMigrateInheritedAnimeDefaults({ ...saved, animeProvider: "hianime" })).toBe(false);
    expect(
      shouldMigrateInheritedSeriesDefaults({
        ...saved,
        providerPriority: saved.providerPriority.toReversed(),
      }),
    ).toBe(false);
  });

  test("revision 26 only migrates exact inherited lists", () => {
    const saved = {
      providerDefaultsRevision: 26,
      provider: "vidrock",
      providerPriority: [
        "imovies",
        "kaizoku-films",
        "punkflix",
        "movy",
        "cyneva",
        "rivestream",
        "cineruv",
        "vumeto",
        "modiplay",
        "vidlink",
      ],
      animeProvider: "hianime",
      animeProviderPriority: [
        "kaizoku",
        "koianime",
        "anizone",
        "anilight",
        "kickassanime",
        "animegg",
        "piratexplay",
        "animesalt",
        "animelok",
        "anidap",
        "allanime",
        "miruro",
      ],
    };
    expect(shouldMigrateInheritedAnimeDefaults(saved)).toBe(true);
    expect(shouldMigrateInheritedSeriesDefaults(saved)).toBe(true);
    expect(shouldMigrateInheritedAnimeDefaults({ ...saved, animeProvider: "kaizoku" })).toBe(false);
    expect(
      shouldMigrateInheritedSeriesDefaults({
        ...saved,
        providerPriority: saved.providerPriority.toReversed(),
      }),
    ).toBe(false);
  });

  test("revision 25 only migrates exact inherited lists", () => {
    const saved = {
      providerDefaultsRevision: 25,
      provider: "vidrock",
      providerPriority: [
        "imovies",
        "rivestream",
        "cyneva",
        "punkflix",
        "movy",
        "kaizoku-films",
        "cineruv",
        "modiplay",
        "vumeto",
        "vidlink",
      ],
      animeProvider: "hianime",
      animeProviderPriority: [
        "anizone",
        "kaizoku",
        "koianime",
        "piratexplay",
        "kickassanime",
        "animesalt",
        "anilight",
        "animelok",
        "animegg",
        "anidap",
        "allanime",
        "miruro",
      ],
    };
    expect(shouldMigrateInheritedAnimeDefaults(saved)).toBe(true);
    expect(shouldMigrateInheritedSeriesDefaults(saved)).toBe(true);
    expect(shouldMigrateInheritedAnimeDefaults({ ...saved, animeProvider: "kaizoku" })).toBe(false);
    expect(
      shouldMigrateInheritedSeriesDefaults({
        ...saved,
        providerPriority: saved.providerPriority.toReversed(),
      }),
    ).toBe(false);
  });

  test("revision 24 only migrates exact inherited lists", () => {
    const saved = {
      providerDefaultsRevision: 24,
      provider: "vidrock",
      providerPriority: [
        "imovies",
        "rivestream",
        "cineruv",
        "kaizoku-films",
        "punkflix",
        "movy",
        "vidlink",
        "cyneva",
        "modiplay",
      ],
      animeProvider: "anizone",
      animeProviderPriority: [
        "hianime",
        "koianime",
        "kaizoku",
        "kickassanime",
        "anilight",
        "animegg",
        "anidap",
        "piratexplay",
        "animelok",
        "allanime",
        "miruro",
      ],
    };
    expect(shouldMigrateInheritedAnimeDefaults(saved)).toBe(true);
    expect(shouldMigrateInheritedSeriesDefaults(saved)).toBe(true);
    expect(shouldMigrateInheritedAnimeDefaults({ ...saved, animeProvider: "kaizoku" })).toBe(false);
    expect(
      shouldMigrateInheritedSeriesDefaults({
        ...saved,
        providerPriority: saved.providerPriority.toReversed(),
      }),
    ).toBe(false);
  });

  test("readProviderDefaultsRevision returns finite numeric revisions and 0 otherwise", () => {
    expect(readProviderDefaultsRevision({})).toBe(0);
    expect(readProviderDefaultsRevision({ providerDefaultsRevision: Number.NaN })).toBe(0);
    expect(
      readProviderDefaultsRevision({ providerDefaultsRevision: Number.POSITIVE_INFINITY }),
    ).toBe(0);
    expect(readProviderDefaultsRevision({ providerDefaultsRevision: 7 })).toBe(7);
  });

  test("shouldMigrateInheritedAnimeDefaults matches exact revision-tagged defaults only", () => {
    expect(
      shouldMigrateInheritedAnimeDefaults({
        providerDefaultsRevision: 0,
        animeProvider: "anidb",
      }),
    ).toBe(true);
    expect(
      shouldMigrateInheritedAnimeDefaults({
        providerDefaultsRevision: 0,
        animeProvider: "anidb",
        animeProviderPriority: ["anidb", "allanime"],
      }),
    ).toBe(true);
    // Customized order must be left alone.
    expect(
      shouldMigrateInheritedAnimeDefaults({
        providerDefaultsRevision: 0,
        animeProvider: "anidb",
        animeProviderPriority: ["allanime", "anidb"],
      }),
    ).toBe(false);
    // Same pair stamped under a later revision is treated as a deliberate re-pick.
    expect(
      shouldMigrateInheritedAnimeDefaults({
        providerDefaultsRevision: 1,
        animeProvider: "anidb",
        animeProviderPriority: ["anidb", "allanime"],
      }),
    ).toBe(false);
    // Revision already at or above current never migrates.
    expect(
      shouldMigrateInheritedAnimeDefaults({
        providerDefaultsRevision: CURRENT_PROVIDER_DEFAULTS_REVISION,
        animeProvider: "anidb",
      }),
    ).toBe(false);
  });

  test("shouldMigrateInheritedSeriesDefaults handles legacy videasy/vidking and revision pairs", () => {
    // Missing/unreadable priority cannot protect dead videasy default prior to revision 6.
    expect(
      shouldMigrateInheritedSeriesDefaults({
        providerDefaultsRevision: 0,
        provider: "videasy",
      }),
    ).toBe(true);
    expect(
      shouldMigrateInheritedSeriesDefaults({
        providerDefaultsRevision: 0,
        provider: "vidking",
        providerPriority: ["rivestream", "vidlink"],
      }),
    ).toBe(true);
    // Custom list alongside videasy stays intact.
    expect(
      shouldMigrateInheritedSeriesDefaults({
        providerDefaultsRevision: 0,
        provider: "videasy",
        providerPriority: ["vidlink", "movy"],
      }),
    ).toBe(false);
    // At revision 6+, videasy could be a deliberate re-pick.
    expect(
      shouldMigrateInheritedSeriesDefaults({
        providerDefaultsRevision: 6,
        provider: "videasy",
      }),
    ).toBe(false);
    // Non-videasy shipped pair migrates only on matching revision and exact priority order.
    expect(
      shouldMigrateInheritedSeriesDefaults({
        providerDefaultsRevision: 3,
        provider: "vidlink",
        providerPriority: ["rivestream", "vidrock", "videasy"],
      }),
    ).toBe(true);
    expect(
      shouldMigrateInheritedSeriesDefaults({
        providerDefaultsRevision: 3,
        provider: "vidlink",
        providerPriority: ["vidrock", "rivestream", "videasy"],
      }),
    ).toBe(false);
    expect(
      shouldMigrateInheritedSeriesDefaults({
        providerDefaultsRevision: CURRENT_PROVIDER_DEFAULTS_REVISION,
        provider: "vidlink",
        providerPriority: ["rivestream", "vidrock", "videasy"],
      }),
    ).toBe(false);
  });

  test("a settings file v0.4.1 wrote moves off MoanaTV and gains AniZone", () => {
    const written = {
      providerDefaultsRevision: 16,
      provider: "vidlink",
      providerPriority: ["moanatv", "vidbolt", "movy", "vidrock", "rivestream", "filesun"],
      animeProvider: "anilight",
      animeProviderPriority: [
        "hianime",
        "kickassanime",
        "animegg",
        "animeonsen",
        "anidap",
        "animeparadise",
        "allanime",
        "miruro",
      ],
    };
    expect(shouldMigrateInheritedSeriesDefaults(written)).toBe(true);
    expect(shouldMigrateInheritedAnimeDefaults(written)).toBe(true);
    // Any order of one's own is a choice, and stays.
    expect(
      shouldMigrateInheritedSeriesDefaults({ ...written, providerPriority: ["movy", "vidrock"] }),
    ).toBe(false);
  });

  test("a settings file v0.5.0 wrote gains iMovies and KOIanime", () => {
    const written = {
      providerDefaultsRevision: 21,
      provider: "movy",
      providerPriority: [
        "vidrock",
        "punkflix",
        "kaizoku-films",
        "cineruv",
        "vidlink",
        "rivestream",
        "modiplay",
      ],
      animeProvider: "anilight",
      animeProviderPriority: [
        "anizone",
        "kaizoku",
        "anidap",
        "kickassanime",
        "piratexplay",
        "hianime",
        "animegg",
        "allanime",
        "miruro",
      ],
    };
    expect(shouldMigrateInheritedSeriesDefaults(written)).toBe(true);
    expect(shouldMigrateInheritedAnimeDefaults(written)).toBe(true);
    expect(
      shouldMigrateInheritedAnimeDefaults({ ...written, animeProviderPriority: ["hianime"] }),
    ).toBe(false);
  });
});
