import { describe, expect, test } from "bun:test";

import { parsePastedLink } from "@/domain/search/pasted-link";
import { encodePlaybackTargetRef } from "@/domain/share/playback-target-ref";

describe("parsePastedLink", () => {
  test.each([
    [
      "https://www.themoviedb.org/tv/95396-severance",
      { kind: "tmdb", type: "series", id: "95396" },
    ],
    ["https://themoviedb.org/movie/438631", { kind: "tmdb", type: "movie", id: "438631" }],
    ["https://www.imdb.com/title/tt11280740/?ref_=hm", { kind: "imdb", id: "tt11280740" }],
    ["https://m.imdb.com/de/title/tt11280740/", { kind: "imdb", id: "tt11280740" }],
    ["imdb.com/title/tt11280740", { kind: "imdb", id: "tt11280740" }],
    ["tt11280740", { kind: "imdb", id: "tt11280740" }],
    ["https://anilist.co/anime/154587/Frieren/", { kind: "anilist", id: "154587" }],
    ["https://myanimelist.net/anime/52991", { kind: "mal", id: "52991" }],
    [
      "https://www.youtube.com/watch?v=dQw4w9WgXcQ&list=PL123456789012",
      { kind: "youtube", of: "video", id: "dQw4w9WgXcQ" },
    ],
    [
      "https://youtu.be/dQw4w9WgXcQ?t=43",
      { kind: "youtube", of: "video", id: "dQw4w9WgXcQ", startSeconds: 43 },
    ],
    [
      "https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=1m30s",
      { kind: "youtube", of: "video", id: "dQw4w9WgXcQ", startSeconds: 90 },
    ],
    [
      "https://www.youtube.com/watch?v=dQw4w9WgXcQ&start=125",
      { kind: "youtube", of: "video", id: "dQw4w9WgXcQ", startSeconds: 125 },
    ],
    [
      "https://www.youtube.com/embed/dQw4w9WgXcQ?t=1h2m3s",
      { kind: "youtube", of: "video", id: "dQw4w9WgXcQ", startSeconds: 3723 },
    ],
    [
      "https://www.youtube.com/shorts/dQw4w9WgXcQ",
      { kind: "youtube", of: "video", id: "dQw4w9WgXcQ" },
    ],
    [
      "https://www.youtube.com/live/dQw4w9WgXcQ",
      { kind: "youtube", of: "video", id: "dQw4w9WgXcQ" },
    ],
    [
      "https://www.youtube.com/playlist?list=PL123456789012",
      { kind: "youtube", of: "playlist", id: "PL123456789012" },
    ],
    [
      "https://www.youtube.com/channel/UCSMOQeBJ2RAnuFungnQOxLg",
      { kind: "youtube", of: "channel", id: "UCSMOQeBJ2RAnuFungnQOxLg" },
    ],
    [
      "https://www.youtube.com/@BlenderOfficial",
      { kind: "youtube", of: "channel", id: "@BlenderOfficial" },
    ],
    ["https://example.com/watch/1", { kind: "unknown", host: "example.com" }],
    ["https://evil.example/?u=youtu.be/dQw4w9WgXcQ", { kind: "unknown", host: "evil.example" }],
  ] as const)("%s", (text, link) => {
    expect(parsePastedLink(text)).toEqual(link);
  });

  test.each(["https://www.youtube.com/@café", "https://www.youtube.com/@caf%C3%A9/videos"])(
    "%s opens the channel",
    (text) => {
      expect(parsePastedLink(text)).toEqual({ kind: "youtube", of: "channel", id: "@café" });
    },
  );

  test("a Kunai share link keeps its episode and minute", () => {
    const ref = {
      anchor: { by: "catalog", ns: "tmdb", id: "95396" },
      kind: "series",
      season: 2,
      episode: 4,
      startSeconds: 90,
    } as const;
    expect(parsePastedLink(encodePlaybackTargetRef(ref))).toEqual({ kind: "share", ref });
  });

  test.each(["dune", "9-1-1", "tt", "S.W.A.T.", "youtube.com", "Mr. Robot", "type:anime dune"])(
    "%s is a search",
    (text) => {
      expect(parsePastedLink(text)).toBeNull();
    },
  );
});
