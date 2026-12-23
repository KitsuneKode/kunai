import { describe, expect, test } from "bun:test";

import { loadAniListReleaseProgressBatch } from "@/services/catalog/anilist-release-progress";

const DAY = 86_400;
const NEWEST = 1_715_395_200;

type Ask = { readonly query: string; readonly variables?: { readonly ids?: unknown } };

function answering(answers: readonly unknown[]) {
  const asked: unknown[] = [];
  const post = async <T>(body: Ask): Promise<T | null> => {
    asked.push(body.variables?.ids);
    // SAFETY: the canned answers stand in for AniList, whose fields are all read as optional.
    return (answers[asked.length - 1] ?? null) as T | null;
  };
  return { asked, post };
}

const media = [
  { id: 21, episodes: null, status: "RELEASING", nextAiringEpisode: { episode: 61 } },
  { id: 7, episodes: 12, status: "FINISHED", nextAiringEpisode: null },
];
const busy = Array.from({ length: 50 }, (_, back) => ({
  mediaId: 21,
  episode: 60 - back,
  airingAt: NEWEST - back * DAY,
}));

describe("anime release progress", () => {
  test("a finale that fell off the first page of airings still has its date", async () => {
    const finale = { mediaId: 7, episode: 12, airingAt: NEWEST - 55 * DAY };
    const { asked, post } = answering([
      { data: { Page: { media }, aired: { airingSchedules: busy } } },
      { data: { aired: { airingSchedules: [finale] } } },
    ]);
    const progress = await loadAniListReleaseProgressBatch(post, ["21", "7"]);
    expect(progress.get("7")).toMatchObject({
      latestAiredEpisode: 12,
      latestKnownReleaseAt: new Date(finale.airingAt * 1000).toISOString(),
    });
    expect(progress.get("21")).toMatchObject({ latestAiredEpisode: 60 });
    expect(asked).toEqual([[21, 7], [7]]);
  });

  test("a title with no airings on record does not keep it asking", async () => {
    const page = { data: { Page: { media }, aired: { airingSchedules: busy } } };
    const { asked, post } = answering([page, page, page, page, page]);
    await loadAniListReleaseProgressBatch(post, ["21", "7"]);
    expect(asked).toHaveLength(3);
  });

  test.each([
    { errors: [{ message: "Internal Server Error" }], data: null },
    { data: { Page: null } },
  ])('trouble inside a 200 is a failure, not "nothing new"', async (answer) => {
    const { post } = answering([answer]);
    await expect(loadAniListReleaseProgressBatch(post, ["21"])).rejects.toThrow("AniList");
  });
});
