import { describe, expect, it } from "bun:test";

import { resolvePlaybackEpisodeEntry } from "@/app-shell/title-control/smart-auto-launch";
import {
  resolveShareTarget,
  shareTitleCatalogIdForAnimeMapping,
} from "@/app/bootstrap/resolve-share-target";
import type { Container } from "@/container";
import {
  encodePlaybackTargetWebUrl,
  parsePlaybackTargetRef,
} from "@/domain/share/playback-target-ref";
import type { TitleInfo } from "@/domain/types";

import { createContainerFixture } from "../../support/container-fixture";

function createResolverContainer(
  overrides: {
    readonly providerId?: string;
    readonly animeProvider?: string;
    readonly isAnimeProvider?: boolean;
    readonly availableProviders?: readonly string[];
  } = {},
): Container {
  const providerId = overrides.providerId ?? "videasy";
  const available = new Set(overrides.availableProviders ?? [providerId, "allanime"]);
  const base = createContainerFixture({
    config: {
      animeProvider: overrides.animeProvider ?? "allanime",
      animeLanguageProfile: { audio: "ja", subtitle: "en" },
    } as Container["config"],
    providerRegistry: {
      get: (id: string) =>
        available.has(id)
          ? {
              metadata: {
                id,
                isAnimeProvider:
                  id === "allanime" || (id === providerId && overrides.isAnimeProvider === true),
                ...(id === "allanime" ? { catalogIdentity: "anilist" as const } : {}),
              },
              // SAFETY: deliberately partial test stub — the test only exercises the members it defines.
              canHandle: () => true,
              search: async () => [],
            }
          : null,
    } as unknown as Container["providerRegistry"],
    stateManager: {
      getState: () => ({
        provider: providerId,
        mode: overrides.isAnimeProvider || providerId === "allanime" ? "anime" : "series",
        defaultProviders: {
          anime: overrides.animeProvider ?? "allanime",
        },
      }),
      dispatch: () => {},
      subscribe: () => () => {},
    } as unknown as Container["stateManager"],
  });
  return base.container;
}

describe("shareTitleCatalogIdForAnimeMapping", () => {
  it("prefers external anilist ids over prefixed title ids", () => {
    const title: TitleInfo = {
      id: "anilist:21",
      type: "series",
      name: "One Piece",
      externalIds: { anilistId: "21" },
      isAnime: true,
    };
    expect(shareTitleCatalogIdForAnimeMapping(title)).toBe("21");
  });

  it("strips catalog namespace prefixes when external ids are missing", () => {
    expect(
      shareTitleCatalogIdForAnimeMapping({
        id: "mal:21",
        type: "series",
        name: "Test",
      }),
    ).toBe("21");
  });
});

describe("resolveShareTarget", () => {
  it("maps a youtube catalog anchor to youtube mode", async () => {
    const container = createResolverContainer();
    const out = await resolveShareTarget(
      {
        anchor: { by: "catalog", ns: "youtube", id: "dQw4w9WgXcQ" },
        kind: "video",
        title: "Never Gonna Give You Up",
        startSeconds: 42,
      },
      container,
    );
    expect(out.mode).toBe("youtube");
    expect(out.title.id).toBe("youtube:dQw4w9WgXcQ");
    expect(out.title.externalIds?.youtubeId).toBe("dQw4w9WgXcQ");
    expect(out.startSeconds).toBe(42);
  });

  it("maps a tmdb series catalog anchor to a portable TitleInfo", async () => {
    const container = createResolverContainer();
    const out = await resolveShareTarget(
      {
        anchor: { by: "catalog", ns: "tmdb", id: "1399" },
        kind: "series",
        season: 2,
        episode: 5,
        startSeconds: 90,
      },
      container,
    );
    expect(out.title.id).toBe("tmdb:1399");
    expect(out.title.externalIds?.tmdbId).toBe("1399");
    expect(out.episode).toEqual({ season: 2, episode: 5 });
    expect(out.startSeconds).toBe(90);
    expect(out.mode).toBe("series");
  });

  it("keeps an HTTPS series handoff on the direct catalog path", async () => {
    const container = createResolverContainer();
    const parsed = parsePlaybackTargetRef(
      encodePlaybackTargetWebUrl({
        anchor: { by: "catalog", ns: "tmdb", id: "1396" },
        kind: "series",
        season: 1,
        episode: 3,
      }),
    );

    expect(parsed?.anchor).toEqual({ by: "catalog", ns: "tmdb", id: "1396" });
    if (!parsed) throw new Error("expected the generated HTTPS share link to parse");
    const out = await resolveShareTarget(parsed, container);
    expect(out.title.id).toBe("tmdb:1396");
    expect(out.episode).toEqual({ season: 1, episode: 3 });
    expect(out.searchQuery).toBeUndefined();
    expect(out.autoPickIndex).toBeUndefined();
  });

  it("maps movie and imdb catalog anchors", async () => {
    const container = createResolverContainer();
    const out = await resolveShareTarget(
      {
        anchor: { by: "catalog", ns: "imdb", id: "tt1375666" },
        kind: "movie",
        title: "Inception",
      },
      container,
    );
    expect(out.title.type).toBe("movie");
    expect(out.title.externalIds?.imdbId).toBe("tt1375666");
    expect(out.mode).toBe("series");
  });

  it("maps absoluteEpisode to a synthetic season 1 episode", async () => {
    const container = createResolverContainer({ providerId: "allanime", isAnimeProvider: true });
    const out = await resolveShareTarget(
      {
        anchor: { by: "catalog", ns: "anilist", id: "21" },
        kind: "anime",
        absoluteEpisode: 1075,
      },
      container,
    );
    expect(out.episode).toEqual({ season: 1, episode: 1075 });
  });

  it("falls back to search anchor with auto-pick", async () => {
    const container = createResolverContainer({ isAnimeProvider: true });
    const out = await resolveShareTarget(
      { anchor: { by: "search", query: "naruto" }, kind: "anime" },
      container,
    );
    expect(out.searchQuery).toBe("naruto");
    expect(out.autoPickIndex).toBe(1);
    expect(out.mode).toBe("anime");
    expect(out.title.isAnime).toBe(true);
  });

  it("notes when a shared provider hint is unavailable", async () => {
    const container = createResolverContainer();
    const out = await resolveShareTarget(
      {
        anchor: { by: "catalog", ns: "tmdb", id: "1399" },
        kind: "series",
        hint: { providerId: "missing-provider" },
      },
      container,
    );
    expect(out.note).toContain("missing-provider");
  });

  it("rejects a non-anime provider hint for anime refs", async () => {
    // The active provider must be the anime one: rejecting the hint means
    // falling back to the user's default, and for an anime ref that default is
    // `allanime`. Leaving `videasy` active sent the anime mapping down its
    // provider-native remap path, which calls the live AllManga API -- a unit
    // test that needed the network and timed out at 5s when it was slow.
    const container = createResolverContainer({
      providerId: "allanime",
      availableProviders: ["videasy", "allanime"],
    });
    const out = await resolveShareTarget(
      {
        anchor: { by: "catalog", ns: "anilist", id: "21" },
        kind: "anime",
        hint: { providerId: "videasy" },
      },
      container,
    );
    expect(out.note).toContain("doesn't have anime here");
  });

  it("preserves portable catalog ids when anime mapping returns the same id", async () => {
    const container = createResolverContainer({ providerId: "allanime", isAnimeProvider: true });
    const out = await resolveShareTarget(
      {
        anchor: { by: "catalog", ns: "anilist", id: "21" },
        kind: "anime",
        title: "One Piece",
      },
      container,
    );
    expect(out.title.externalIds?.anilistId).toBe("21");
    expect(out.mode).toBe("anime");
    expect(shareTitleCatalogIdForAnimeMapping(out.title)).toBe("21");
  });

  it("marks download action on resolved targets", async () => {
    const container = createResolverContainer();
    const out = await resolveShareTarget(
      {
        anchor: { by: "catalog", ns: "tmdb", id: "438631" },
        kind: "movie",
      },
      container,
      { action: "download" },
    );
    expect(out.download).toBe(true);
    expect(out.title.type).toBe("movie");
  });
});

describe("a link that names an episode", () => {
  it.each(["cat=tmdb:1396&kind=series", "cat=anilist:21&kind=anime"])(
    "plays it without asking where to start: %s",
    async (what) => {
      const ref = parsePlaybackTargetRef(`kunai://play?${what}&s=1&e=3`);
      if (!ref) throw new Error("the link did not parse");
      const { title, episode } = await resolveShareTarget(ref, createResolverContainer());
      const entry = resolvePlaybackEpisodeEntry({
        titleId: title.id,
        titleType: title.type,
        isAnime: title.isAnime === true,
        launchSource: title.launchSource,
        preselectedEpisode: episode,
        history: { season: 1, episode: 7, positionSeconds: 600, completed: false },
        flags: {},
      });

      expect(entry).toMatchObject({ kind: "auto", selection: { season: 1, episode: 3 } });
    },
  );
});
