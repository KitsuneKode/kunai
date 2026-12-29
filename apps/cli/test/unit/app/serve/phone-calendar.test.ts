import { describe, expect, test } from "bun:test";

import { createPhoneAnswers } from "@/app/serve/phone-answers";
import { createPhoneCalendar, parseCalendarTab } from "@/app/serve/phone-calendar";
import type { SearchResult } from "@/domain/types";

import { createStubPhoneAnswersDeps } from "./phone-test-fixtures";

function makeCalendarResult(input: {
  id: string;
  title: string;
  kind: "anime" | "series" | "movie";
  releaseAt: string;
  episode?: number;
  season?: number;
  inHistory?: boolean;
}): SearchResult {
  const base: SearchResult = {
    id: input.id,
    type: input.kind === "movie" ? "movie" : "series",
    title: input.title,
    year: "2026",
    overview: "",
    posterPath: null,
    metadataSource: "test calendar",
    calendar: {
      source: input.kind === "anime" ? "anilist" : "tmdb",
      titleId: input.id,
      title: input.title,
      contentKind: input.kind,
      episode: input.episode,
      season: input.season,
      releaseAt: input.releaseAt,
      releasePrecision: input.kind === "anime" ? "timestamp" : "date",
      releaseStatus: "upcoming",
      reason: input.kind === "movie" ? "movie-release" : "airing-today",
      inWatchlist: false,
      inHistory: Boolean(input.inHistory),
      newEpisodeCount: 0,
      providerConfirmed: false,
    },
  };
  return input.kind === "anime" ? { ...base, isAnime: true } : base;
}

describe("phone-calendar", () => {
  test("parses calendar tab safely", () => {
    expect(parseCalendarTab("yours")).toBe("yours");
    expect(parseCalendarTab("anime")).toBe("anime");
    expect(parseCalendarTab("bogus")).toBe("all");
    expect(parseCalendarTab(null)).toBe("all");
  });

  test("groups your titles first and registers cards so title pages open", async () => {
    const now = Date.parse("2026-12-29T12:00:00Z");
    const registered = new Map<string, { title: string; lane: string }>();
    const results: SearchResult[] = [
      makeCalendarResult({
        id: "tmdb:100",
        title: "Popular Today",
        kind: "series",
        releaseAt: "2026-12-29",
        season: 1,
        episode: 4,
      }),
      makeCalendarResult({
        id: "anilist:200",
        title: "Followed Anime",
        kind: "anime",
        releaseAt: "2026-12-29T15:00:00Z",
        episode: 9,
      }),
    ];
    const calendar = createPhoneCalendar({
      now: () => now,
      container: {
        listService: {
          isInWatchlist: () => false,
        },
        followedTitleRepository: {
          get: (id: string) =>
            id === "anilist:200"
              ? {
                  titleId: id,
                  mediaKind: "series",
                  title: "Followed Anime",
                  preference: "following",
                  updatedAt: "2026-12-29T12:00:00Z",
                }
              : undefined,
        },
        historyRepository: {
          listByTitle: () => [],
        },
      },
      load: async () => ({ results, missing: [] }),
      readSaved: () => null,
      register: (result, lane) => {
        const key = `${lane}:${result.type}:${result.id}`;
        registered.set(key, { title: result.title, lane });
        return {
          key,
          title: result.title,
          kind: lane === "anime" ? "anime" : result.type === "movie" ? "film" : "series",
        };
      },
    });

    const all = await calendar("all", new AbortController().signal);
    expect(all.summary).toBeUndefined();
    expect(all.groups[0]?.label).toBe("Yours today");
    expect(all.groups[0]?.items[0]?.card.title).toBe("Followed Anime");
    expect(all.groups[0]?.items[0]?.tie).toBe("following");
    // Concise time under "Yours today": no "Comes out today at ..., in 3 hours" repetition.
    expect(all.groups[0]?.items[0]?.when).not.toContain("Comes out");
    expect(all.groups[0]?.items[0]?.when).not.toContain("in ");
    expect(all.groups[0]?.items[0]?.when).toMatch(/\d+:\d+/);
    expect(registered.has("anime:series:anilist:200")).toBe(true);
    expect(registered.has("screen:series:tmdb:100")).toBe(true);

    const yours = await calendar("yours", new AbortController().signal);
    expect(yours.groups).toHaveLength(1);
    expect(yours.groups[0]?.items).toHaveLength(1);
    expect(yours.groups[0]?.items[0]?.card.title).toBe("Followed Anime");
  });

  test("falls back to saved calendar when live load fails", async () => {
    const now = Date.parse("2026-12-29T12:00:00Z");
    const saved = [
      makeCalendarResult({
        id: "tmdb:500",
        title: "Saved Film",
        kind: "movie",
        releaseAt: "2026-12-30",
      }),
    ];
    const calendar = createPhoneCalendar({
      now: () => now,
      container: {
        listService: { isInWatchlist: () => false },
        followedTitleRepository: { get: () => undefined },
        historyRepository: { listByTitle: () => [] },
      },
      load: async () => {
        throw new Error("offline");
      },
      readSaved: () => ({ results: saved, missing: [], savedAtMs: now - 60_000 }),
      register: (result, lane) => ({
        key: `${lane}:${result.type}:${result.id}`,
        title: result.title,
        kind: "film",
      }),
    });

    const answer = await calendar("films", new AbortController().signal);
    expect(answer.stale).toBe(true);
    expect(answer.groups[0]?.label).toBe("Tomorrow");
    expect(answer.groups[0]?.items[0]?.card.title).toBe("Saved Film");
  });

  test("GET /api/calendar routes tab query to calendar handler", async () => {
    let seenTab = "";
    const answers = createPhoneAnswers(
      createStubPhoneAnswersDeps({
        calendar: async (tab) => {
          seenTab = tab;
          return { tab, groups: [] };
        },
      }),
    );
    const res = await answers(
      new Request("http://127.0.0.1:8486/api/calendar?tab=series"),
      {},
      "dev",
      new AbortController().signal,
    );
    expect(res.status).toBe(200);
    expect(seenTab).toBe("series");
    expect(await res.json()).toEqual({ tab: "series", groups: [] });
  });
});
