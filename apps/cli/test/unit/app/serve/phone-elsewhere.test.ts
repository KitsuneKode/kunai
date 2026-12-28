import { expect, test } from "bun:test";

import { elsewhere } from "@/app/serve/phone-elsewhere";
import { heardFrom, youtubeTarget } from "@/app/serve/web/elsewhere.js";
import type { TitleInfo } from "@/domain/types";

const at = { season: 2, episode: 5 };
const film: TitleInfo = { id: "550", type: "movie", name: "Film" };
const series: TitleInfo = { id: "1396", type: "series", name: "Series" };
const anime: TitleInfo = {
  id: "anilist:21",
  type: "series",
  name: "Anime",
  externalIds: { anilistId: "21", malId: "21" },
};
const asked = { start: 0, audio: "original" } as const;

test("the web player opens the same title, episode, language and second", () => {
  const screen = { lane: "screen" } as const;
  expect(elsewhere(film, screen, at, { ...asked, start: 90.7 })).toBe(
    "https://vidora.ac/movie/550?autoplay=true&startAt=90",
  );
  expect(elsewhere(series, screen, at, asked)).toBe("https://vidora.ac/tv/1396/2/5?autoplay=true");
  expect(elsewhere(anime, { lane: "anime" }, at, { ...asked, audio: "dub" })).toBe(
    "https://vidora.ac/anime/21/5/dub?autoplay=true",
  );
});

test("a title without the number the site knows it by has no web player", () => {
  expect(elsewhere({ ...anime, externalIds: {} }, { lane: "anime" }, at, asked)).toBeNull();
  const odd = { ...anime, externalIds: { malId: "21/../../x" } };
  expect(elsewhere(odd, { lane: "anime" }, at, asked)).toBeNull();
});

test("only messages the page knows count, and nonsense numbers are zero", () => {
  const says = (data: Record<string, unknown>) => heardFrom({ type: "PLAYER_EVENT", data });
  expect(says({ event: "timeupdate", currentTime: 12.5, duration: 100 })).toEqual({
    event: "timeupdate",
    at: 12.5,
    duration: 100,
  });
  expect(says({ event: "pause", currentTime: "1e9", duration: Number.NaN })).toEqual({
    event: "pause",
    at: 0,
    duration: 0,
  });
  expect(says({ event: "navigate" })).toBeNull();
  expect(heardFrom("PLAYER_EVENT")).toBeNull();
  expect(heardFrom({ type: "MEDIA_DATA", data: {} })).toBeNull();
});

test.each([
  ["https://m.youtube.com/watch?v=jNQXAC9IVRw&si=extra", "watch?v=jNQXAC9IVRw"],
  ["youtu.be/jNQXAC9IVRw", "watch?v=jNQXAC9IVRw"],
  ["https://youtube.com/shorts/jNQXAC9IVRw", "watch?v=jNQXAC9IVRw"],
  ["https://youtube.com/live/jNQXAC9IVRw", "watch?v=jNQXAC9IVRw"],
  ["https://youtube.com/playlist?list=PL_12345678&extra=x", "playlist?list=PL_12345678"],
  ["https://youtube.com/@café", "@caf%C3%A9"],
  ["https://www.youtube.com/results?search_query=A%26B&next=x", "results?search_query=A%26B"],
  [" Dune: Part Two & <more> ", "results?search_query=Dune%3A%20Part%20Two%20%26%20%3Cmore%3E"],
])("YouTube rebuilds %s on its fixed HTTPS origin", (input, suffix) => {
  expect(youtubeTarget(input)).toBe("https://www.youtube.com/" + suffix);
});

test.each([
  " ",
  "https://youtube.com/",
  "https://youtube.com/redirect?q=https://example.invalid/",
  "https://www.youtube.com/watch?v=invalid%26next",
  "https://youtu.be/jNQXAC9IVRw/extra",
  "https://youtube.com.evil.invalid/watch?v=jNQXAC9IVRw",
  "https://user@youtube.com/watch?v=jNQXAC9IVRw",
  "https://youtube.com:8080/watch?v=jNQXAC9IVRw",
  "https://youtu.be:8080/jNQXAC9IVRw",
  "https://youtube.com/@%ZZ",
  "https://youtube.com/playlist?list=abcd%3Cdefghij",
  "file:///watch?v=jNQXAC9IVRw",
  "//example.invalid/",
])("YouTube refuses unsupported input %s", (input) => {
  expect(youtubeTarget(input)).toBeNull();
});
