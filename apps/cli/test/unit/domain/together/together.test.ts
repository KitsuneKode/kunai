import { describe, expect, test } from "bun:test";

import {
  encodePlaybackTargetRef,
  encodePlaybackTargetShortCode,
  parsePlaybackTargetRef,
  type PlaybackTargetRef,
} from "@/domain/share/playback-target-ref";
import {
  cleanName,
  isOperatorRoom,
  newRoomName,
  parseRoom,
  parseServer,
  serverForNewRoom,
  splitServer,
} from "@/domain/together/room";
import {
  fileName,
  hiddenFileName,
  lengthGap,
  matchFile,
  type Watching,
} from "@/domain/together/watched-file";

const first = () => 0;

describe("a room", () => {
  test("typed by hand is a name, or an address and a name", () => {
    expect(parseRoom("movie-night", "")).toEqual({
      name: "movie-night",
      server: "syncplay.pl:8999",
      wait: false,
    });
    expect(parseRoom("movie-night", "my.server:9000")?.server).toBe("my.server:9000");
    expect(parseRoom("syncplay.pl:8995/movie-night", "my.server:9000")).toMatchObject({
      name: "movie-night",
      server: "syncplay.pl:8995",
    });
    expect(parseRoom("us/them", "")?.name).toBe("us/them");
    expect(parseRoom("  ", "")).toBeNull();
    expect(parseRoom("x".repeat(36), "")).toBeNull();
  });

  test("made here fits in what the server allows, and uses the saved server", () => {
    expect(newRoomName(first).length).toBeLessThanOrEqual(35);
    expect(newRoomName((below) => below - 1)).not.toBe(newRoomName(first));
    expect(serverForNewRoom("", first)).toBe("syncplay.pl:8995");
    expect(serverForNewRoom("home.example", first)).toBe("home.example:8999");
  });

  test("has an address that can be connected to", () => {
    expect(parseServer("[2001:db8::1]:8999")).toBe("[2001:db8::1]:8999");
    expect(splitServer("[2001:db8::1]:8999")).toEqual({ host: "2001:db8::1", port: 8999 });
    expect(parseServer("host:99999")).toBeNull();
    expect(parseServer("http://host")).toBeNull();
  });

  test("with operators is recognized", () => {
    expect(isOperatorRoom("+cinema:A1B2C3D4E5F6")).toBe(true);
    expect(isOperatorRoom("cinema")).toBe(false);
  });
});

test("a name is cut, cleaned, and never empty", () => {
  expect(cleanName(" \u001b[31mSam\u001b[0m\n the  Great and Terrible")).toBe("Sam the Great an");
  expect(cleanName("  ")).toBe("Guest");
});

describe("a link that invites", () => {
  const ref: PlaybackTargetRef = {
    anchor: { by: "catalog", ns: "tmdb", id: "95396" },
    kind: "series",
    season: 2,
    episode: 3,
    room: { name: "kunai-abc", server: "syncplay.pl:8997", wait: true },
  };

  test("keeps the room", () => {
    expect(parsePlaybackTargetRef(encodePlaybackTargetRef(ref))).toEqual(ref);
    const bare = { ...ref, room: { name: "a b/c", server: "[::1]:8999", wait: false } };
    expect(parsePlaybackTargetRef(encodePlaybackTargetRef(bare))).toEqual(bare);
  });

  test("is never shortened into one without it", () => {
    expect(encodePlaybackTargetShortCode(ref)).toBeNull();
  });

  test("with a broken room still opens the episode", () => {
    const { room: _, ...plain } = ref;
    const link = encodePlaybackTargetRef(ref).replace("syncplay.pl", "not%20a%20host");
    expect(parsePlaybackTargetRef(link)).toEqual(plain);
  });
});

describe("what someone else has open", () => {
  const mine: Watching = { title: "Frieren: Beyond", episode: { season: 1, episode: 12 } };
  const theirs = (name: string, before?: string, trusted = false) =>
    matchFile(name, mine, { before, trusted });

  test.each([
    "Frieren: Beyond S01E12",
    "Frieren Beyond S01E12",
    "[Subs] Sousou no Frieren - 12 [1080p].mkv",
    "Frieren.Beyond.S01E12.1080p.mkv",
    hiddenFileName("Frieren: Beyond S01E12"),
  ])("%s is the same episode", (name) => {
    expect(theirs(name)).toEqual({ kind: "same" });
  });

  test("another episode of the show is told from another show", () => {
    expect(theirs("Frieren: Beyond S01E13")).toEqual({ kind: "episode", season: 1, episode: 13 });
    expect(theirs("Dune S01E13")).toEqual({ kind: "other" });
    expect(theirs(hiddenFileName("Frieren: Beyond S01E13"))).toMatchObject({ episode: 13 });
  });

  test("a show with another name on their side still moves on", () => {
    expect(theirs("Sousou no Frieren S01E13", "Sousou no Frieren S01E12")).toMatchObject({
      kind: "episode",
      episode: 13,
    });
  });

  test("a name that says nothing is only trusted from Kunai", () => {
    expect(theirs("video.mp4")).toEqual({ kind: "unknown" });
    expect(theirs("Dune", undefined, true)).toEqual({ kind: "other" });
  });

  test("a film matches a file named after it", () => {
    const film: Watching = { title: "Dune" };
    expect(fileName(film)).toBe("Dune");
    const against = (name: string) => matchFile(name, film, { trusted: false }).kind;
    expect(against("Dune.2021.1080p.mkv")).toBe("same");
    expect(against("Severance S02E03")).toBe("other");
  });
});

test("only a real difference in length counts", () => {
  expect(lengthGap(3_002, 3_000)).toBeNull();
  expect(lengthGap(3_012, 3_000)).toBe(12);
  expect(lengthGap(0, 3_000)).toBeNull();
});
