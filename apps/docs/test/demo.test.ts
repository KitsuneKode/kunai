import { describe, expect, test } from "bun:test";
import fs from "node:fs";
import path from "node:path";

import {
  type Demo,
  choices,
  clock,
  current,
  playingEpisode,
  race,
  start,
  step,
  winner,
} from "../lib/demo/machine";
import { TITLES, episodes, search, titleById } from "../lib/demo/titles";

const press = (demo: Demo, ...keys: readonly string[]) =>
  keys.reduce((state, key) => step(state, { type: "key", key }), demo);
const wait = (demo: Demo, ms: number) => step(demo, { type: "tick", ms });
const type = (query: string) => step(start(), { type: "type", query });

describe("the home page terminal", () => {
  test("Enter on home resumes the film where it stopped", () => {
    const finding = press(start("films"), "Enter");
    expect(finding.view).toBe("finding");
    const playing = wait(finding, 5000);
    expect(playing.view).toBe("playing");
    expect(clock(playing.position)).toBe("4:35");
  });

  test("a series opens its episodes first, a film starts at once", () => {
    expect(press(type("moth"), "Enter").view).toBe("title");
    expect(press(type("sintel"), "Enter").view).toBe("finding");
  });

  test("the arrows move over the episodes and stop at the edges", () => {
    const title = press(type("night bus"), "Enter");
    const first = press(title, ...Array.from({ length: 40 }, () => "ArrowLeft"));
    expect(playingEpisode(first)).toMatchObject({ season: 1, number: 1 });
    const last = press(first, ...Array.from({ length: 40 }, () => "ArrowRight"));
    expect(playingEpisode(last)).toMatchObject({ season: 3, number: 8 });
    // Season 2 has more episodes than season 3, so going down lands on its last one.
    const secondSeason = press(
      first,
      "ArrowDown",
      ...Array.from({ length: 11 }, () => "ArrowRight"),
    );
    expect(playingEpisode(secondSeason)).toMatchObject({ season: 2, number: 12 });
    expect(playingEpisode(press(secondSeason, "ArrowDown"))).toMatchObject({
      season: 3,
      number: 8,
    });
  });

  test("the player pauses, seeks within the film and keeps the volume between 0 and 100", () => {
    const playing = wait(press(start("films"), "Enter"), 5000);
    const paused = press(playing, " ");
    expect(wait(paused, 60_000).position).toBe(paused.position);
    expect(press(playing, "ArrowRight").position).toBe(playing.position + 10);
    expect(step(playing, { type: "seek", position: -5 }).position).toBe(0);
    expect(press(playing, ...Array.from({ length: 30 }, () => "ArrowUp")).volume).toBe(100);
    expect(press(playing, ...Array.from({ length: 30 }, () => "ArrowDown")).volume).toBe(0);
  });

  test("another source keeps the place in the film", () => {
    const names = ["A", "B", "C", "D"];
    const playing = wait(press(start("films"), "Enter"), 5000);
    const again = wait(press(playing, "o"), 5000);
    expect(again.position).toBe(playing.position);
    expect(winner(names, again.passed)).not.toBe(winner(names, playing.passed));
  });

  test("an episode that ends starts the next one, and a film goes home", () => {
    const episode = wait(press(type("moth"), "Enter", "Enter"), 5000);
    const next = wait(episode, 3_600_000);
    expect(next.view).toBe("finding");
    expect(next.episode).toBe(episode.episode + 1);
    const film = wait(press(start("films"), "Enter"), 5000);
    expect(wait(film, 3_600_000).view).toBe("home");
  });

  test("leaving returns to the shelf of what was playing", () => {
    const home = press(wait(press(type("moth"), "Enter", "Enter"), 5000), "q");
    expect(home.view).toBe("home");
    expect(home.query).toBe("");
    expect(current(home).id).toBe("moth");
  });

  test("a search with no answer ignores Enter and Escape clears it", () => {
    const nothing = type("zzz");
    expect(choices(nothing)).toHaveLength(0);
    expect(press(nothing, "Enter").view).toBe("results");
    expect(press(nothing, "Escape").view).toBe("home");
  });

  test("the race ends with the source the player names", () => {
    const names = ["A", "B", "C", "D", "E"];
    for (const passed of [0, 1, 4, 5]) {
      const lanes = race(names, 3000, passed);
      expect(lanes.filter((lane) => lane.state === "won").map((lane) => lane.name)).toEqual([
        winner(names, passed),
      ]);
    }
    expect(race(["YouTube"], 3000)).toMatchObject([{ name: "YouTube", state: "won" }]);
  });
});

describe("demo titles", () => {
  test("search matches any word of the name or the kind, names first", () => {
    expect(search("lau").map((title) => title.id)).toEqual(["cosmos"]);
    expect(search("anime").every((title) => title.kind === "anime")).toBe(true);
    expect(search("s")[0]?.name.startsWith("S")).toBe(true);
  });

  test("every title has the pictures and the clip it asks for", () => {
    const files = path.resolve(import.meta.dir, "../public/demo");
    for (const { id, clip } of TITLES) {
      const wanted = [`${id}-wide.avif`, `${id}-card.avif`];
      if (clip) wanted.push(`${clip}.webm`, `${clip}.mp4`);
      for (const file of wanted) expect(fs.existsSync(path.join(files, file)), file).toBe(true);
    }
  });

  test("a stopped episode is one the title has", () => {
    for (const title of TITLES) {
      const at = title.stopped?.episode;
      if (at !== undefined) expect(episodes(titleById(title.id))[at]).toBeDefined();
    }
  });
});
