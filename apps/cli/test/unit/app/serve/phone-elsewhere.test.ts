import { expect, test } from "bun:test";

import { elsewhere } from "@/app/serve/phone-elsewhere";
import { heardFrom } from "@/app/serve/web/elsewhere.js";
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
