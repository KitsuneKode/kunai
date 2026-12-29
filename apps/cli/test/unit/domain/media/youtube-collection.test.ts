import { test, expect } from "bun:test";

import { mediaItemFromSearchResult } from "@/domain/media/media-item-adapters";
import { getEpisodeIdentityKey } from "@/domain/media/media-item-identity";
import { collectionVideos, youtubeCollection } from "@/domain/media/youtube-collection";
const row = {
  id: "youtube:abcdefghijk",
  title: "One",
  type: "movie" as const,
  year: "",
  overview: "",
  posterPath: null,
  channelId: "@author",
  channelTitle: "Author",
};
test("a video opens its author and a playlist opens itself", () => {
  expect(youtubeCollection(row)).toEqual({
    id: "youtube-channel:@author",
    title: "Author",
    kind: "author",
  });
  expect(youtubeCollection({ ...row, id: "youtube-playlist:abc" })?.kind).toBe("playlist");
  expect(youtubeCollection({ ...row, channelId: undefined })).toBeUndefined();
});
test("an upload keeps the same queue key across search and reordered channel pages", () => {
  const upload = { label: "#2", index: 2, name: "One", externalIds: { youtubeId: "abcdefghijk" } };
  const videos = collectionVideos("youtube-channel:@author", [
    { label: "missing", index: 1 },
    upload,
    { ...upload, index: 3 },
  ]);
  expect(videos).toHaveLength(1);
  expect(videos[0]?.item.externalIds?.youtubeChannelId).toBe("@author");
  expect(getEpisodeIdentityKey(videos[0]!.item)).toBe(
    getEpisodeIdentityKey(mediaItemFromSearchResult(row)),
  );
});
