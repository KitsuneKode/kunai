import { expect, test } from "bun:test";

import {
  addAnimeOnlyProviderIds,
  isAnimeOnlyProviderId,
  classifyPersistedKind,
  mediaLanguageProfileFor,
  resolveContentKind,
  showsEpisodeLabel,
} from "@/domain/media/content-kind";

test("movie content type wins over mode when the title is not anime", () => {
  expect(resolveContentKind({ type: "movie" }, "series")).toBe("movie");
  expect(resolveContentKind({ type: "movie" }, "anime")).toBe("movie");
});

test("anime identity wins over movie structure — theatrical films stay @ anime", () => {
  expect(resolveContentKind({ type: "movie", externalIds: { anilistId: "181053" } }, "anime")).toBe(
    "anime",
  );
  expect(
    classifyPersistedKind({ type: "movie", externalIds: { anilistId: "181053" } }, "series"),
  ).toBe("anime");
});

test("anime mode renders anime for non-movie titles", () => {
  expect(resolveContentKind({ type: "series" }, "anime")).toBe("anime");
});

test("series is the default for non-movie, non-anime", () => {
  expect(resolveContentKind({ type: "series" }, "series")).toBe("series");
  expect(resolveContentKind(null, "series")).toBe("series");
});

test("episode chrome is hidden for movies even when the kind is anime", () => {
  expect(showsEpisodeLabel({ type: "movie" })).toBe(false);
});

test("youtube mode resolves video content kind for history and profiles", () => {
  expect(resolveContentKind({ type: "movie" }, "youtube")).toBe("video");
  expect(classifyPersistedKind({ type: "movie" }, "youtube", { providerId: "youtube" })).toBe(
    "video",
  );
  expect(classifyPersistedKind({ type: "series" }, "youtube", { providerId: "youtube" })).toBe(
    "video",
  );
});

test("YouTube identity stays video when a standalone title is viewed outside YouTube mode", () => {
  const title = { type: "movie", externalIds: { youtubeId: "jNQXAC9IVRw" } } as const;
  expect(resolveContentKind(title, "series")).toBe("video");
  expect(classifyPersistedKind(title, "series")).toBe("video");
  expect(resolveContentKind({ type: "movie" }, "series", { providerId: "youtube" })).toBe("video");
});

test("mediaLanguageProfileFor uses youtubeLanguageProfile in youtube mode", () => {
  const profiles = {
    animeLanguageProfile: { audio: "ja", subtitle: "en", quality: "1080p" },
    seriesLanguageProfile: { audio: "en", subtitle: "en", quality: "1080p" },
    movieLanguageProfile: { audio: "en", subtitle: "off", quality: "best" },
    youtubeLanguageProfile: { audio: "original", subtitle: "en", quality: "720p" },
  } as const;
  expect(
    mediaLanguageProfileFor({ mode: "youtube", currentTitle: { type: "movie" }, ...profiles }),
  ).toBe(profiles.youtubeLanguageProfile);
});

test("mediaLanguageProfileFor picks the profile matching content kind (movie not series)", () => {
  const profiles = {
    animeLanguageProfile: { audio: "ja", subtitle: "en", quality: "1080p" },
    seriesLanguageProfile: { audio: "en", subtitle: "en", quality: "1080p" },
    movieLanguageProfile: { audio: "en", subtitle: "off", quality: "best" },
  } as const;
  expect(
    mediaLanguageProfileFor({ mode: "series", currentTitle: { type: "movie" }, ...profiles }),
  ).toBe(profiles.movieLanguageProfile);
  expect(
    mediaLanguageProfileFor({
      mode: "anime",
      currentTitle: { type: "movie", externalIds: { anilistId: "181053" } },
      ...profiles,
    }),
  ).toBe(profiles.animeLanguageProfile);
  expect(
    mediaLanguageProfileFor({ mode: "anime", currentTitle: { type: "series" }, ...profiles }),
  ).toBe(profiles.animeLanguageProfile);
  expect(
    mediaLanguageProfileFor({ mode: "series", currentTitle: { type: "series" }, ...profiles }),
  ).toBe(profiles.seriesLanguageProfile);
});

test("an anime source that came with an update is known as one", () => {
  expect(isAnimeOnlyProviderId("came-with-an-update")).toBe(false);
  addAnimeOnlyProviderIds(["came-with-an-update"]);
  expect(isAnimeOnlyProviderId("came-with-an-update")).toBe(true);
});
