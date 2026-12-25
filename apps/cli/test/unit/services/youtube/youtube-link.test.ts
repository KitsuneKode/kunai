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

test("a pasted playlist opens as a series with its playlist id", async () => {
  const [found] = await lookupYoutubeLink(
    { of: "playlist", id: "PL123456789012" },
    undefined,
    async () => Response.json({ title: "Open Movies", author_name: "Blender" }),
  );
  expect(found).toMatchObject({
    id: "youtube-playlist:PL123456789012",
    type: "series",
    title: "Open Movies",
    resultKind: "playlist",
    resolvedLane: "youtube",
    externalIds: { youtubePlaylistId: "PL123456789012" },
  });
});

test("a pasted channel handle opens as a YouTube channel series without network lookup", async () => {
  const [found] = await lookupYoutubeLink({ of: "channel", id: "@BlenderOfficial" });
  expect(found).toMatchObject({
    id: "youtube-channel:@BlenderOfficial",
    type: "series",
    title: "@BlenderOfficial",
    resultKind: "channel",
    resolvedLane: "youtube",
    externalIds: { youtubeChannelId: "@BlenderOfficial" },
  });
});

test("a link's start time stays on the video it names", async () => {
  const [found] = await lookupYoutubeLink(
    { of: "video", id: "jNQXAC9IVRw", startSeconds: 90 },
    undefined,
    async () => Response.json({ title: "Me at the zoo" }),
  );
  expect(found?.startSeconds).toBe(90);
});
