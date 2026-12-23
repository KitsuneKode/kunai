import { expect, test } from "bun:test";

import { lookupYoutubeLink } from "@/services/youtube/youtube-link";

const video = { of: "video", id: "dQw4w9WgXcQ" } as const;

test("names the video and its channel", async () => {
  const [found] = await lookupYoutubeLink(video, undefined, async () =>
    Response.json({ title: "A video", author_name: "A channel" }),
  );
  expect(found).toMatchObject({
    id: "youtube:dQw4w9WgXcQ",
    title: "A video",
    channelTitle: "A channel",
    resolvedLane: "youtube",
  });
});

test("a video that may not be embedded still plays, so it is still offered", async () => {
  const found = await lookupYoutubeLink(
    video,
    undefined,
    async () => new Response("Unauthorized", { status: 401 }),
  );
  expect(found).toHaveLength(1);
});

test("a deleted video is not offered", async () => {
  expect(
    await lookupYoutubeLink(video, undefined, async () => new Response("", { status: 404 })),
  ).toEqual([]);
});
