import { expect, test } from "bun:test";

import { getAnimeEpisodeOptions } from "@/app/playback/playback-episode-catalog";
import type { EpisodePickerOption, TitleInfo } from "@/domain/types";
import type { Provider } from "@/services/providers/Provider";

const title: TitleInfo = { id: "21", type: "series", name: "One Piece" };
const languages = { audioPreference: "original", subtitlePreference: "en" };
const row: EpisodePickerOption = {
  index: 1,
  label: "Episode 1",
  providerEpisodeIdentity: { providerId: "lists", value: "ep:1" },
};

function source(id: string, list?: () => Promise<EpisodePickerOption[] | null>) {
  const asked: string[] = [];
  const provider: Provider = {
    metadata: {
      id,
      name: id,
      description: "",
      isAnimeProvider: true,
      isYoutubeProvider: false,
      providerLane: "anime",
    },
    canHandle: () => true,
    listEpisodes:
      list &&
      (() => {
        asked.push(id);
        return list();
      }),
  };
  return { provider, asked };
}

function ask(provider: Provider, others: readonly Provider[], cache = new Map()) {
  return getAnimeEpisodeOptions({ title, mode: "anime", provider, others, cache, languages });
}

test("a source that cannot list episodes borrows the list from the next one that can", async () => {
  const plays = source("plays").provider;
  const broken = source("broken", async () => {
    throw new Error("down");
  });
  const lists = source("lists", async () => [row]);
  const cache = new Map();
  const others = [plays, broken.provider, lists.provider];
  // The other source's own episode id means nothing to this one.
  expect(await ask(plays, others, cache)).toEqual([{ index: 1, label: "Episode 1" }]);
  await ask(plays, others, cache);
  expect(lists.asked).toHaveLength(1);
});

test("a source with its own list keeps it and asks nobody else", async () => {
  const own = source("own", async () => [row]);
  const other = source("other", async () => [row, row]);
  expect(await ask(own.provider, [own.provider, other.provider])).toEqual([row]);
  expect(other.asked).toEqual([]);
});

test("no list anywhere stays unknown, so the next try asks again", async () => {
  const down = source("down", async () => null);
  const cache = new Map();
  expect(await ask(source("plays").provider, [down.provider], cache)).toBeUndefined();
  expect(cache.size).toBe(0);
});
