import { expect, test } from "bun:test";

import { playerAudioPreference } from "@/app/playback/original-audio";
import type { TitleInfo } from "@/domain/types";

const heist: TitleInfo = { id: "71446", type: "series", name: "Money Heist" };
const spanish = async (kind: string, id: string) => (kind === "tv" && id === "71446" ? "es" : null);
const never = () => Promise.withResolvers<string | null>().promise;

test("original audio is asked for by the language the title was made in", async () => {
  const input = { mode: "series", title: heist, audioPreference: "original" };
  expect(await playerAudioPreference(input, spanish)).toBe("es");
});

test("a chosen language, anime and YouTube are left as they are, without a lookup", async () => {
  const input = { mode: "series", title: heist, audioPreference: "original" };
  for (const other of [
    { ...input, audioPreference: "fr" },
    { ...input, mode: "anime" },
    { ...input, mode: "youtube" },
  ]) {
    expect(await playerAudioPreference(other, spanish)).toBe(other.audioPreference);
  }
});

test("a catalog that does not know, or does not answer, changes nothing", async () => {
  const input = { mode: "series", title: { ...heist, id: "1" }, audioPreference: "original" };
  expect(await playerAudioPreference(input, spanish)).toBe("original");
  expect(await playerAudioPreference(input, never, 1)).toBe("original");
});
