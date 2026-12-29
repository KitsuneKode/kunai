import { expect, test } from "bun:test";

import { searchPlaybackSubtitles } from "@/app/playback/subtitle-search";
import { DEFAULT_CONFIG } from "@/services/persistence/ConfigStore";
import { addonTracks, downloadAddonFile, decodeCues } from "@/services/playback/subtitle-addon";

const url = "https://api.thesubtitledb.org/integrations/stremio/s/example.vtt";
const signal = new AbortController().signal;
const input = {
  imdbId: "tt0012345",
  type: "series" as const,
  season: 2,
  episode: 4,
  language: "es",
  signal,
  filename: "/home/private-user/Secret.Name.1080p.BluRay.mkv",
};
const cues = "WEBVTT\n\n00:00:01.000 --> 00:00:02.000\n<i>Hola</i>\n";
test("only public release tags leave the device, with exact episode and language, cached once", async () => {
  const requests: string[] = [];
  const get = async (address: string, init: RequestInit) => {
    requests.push(address);
    expect(init.redirect).toBe("manual");
    expect(init.credentials).toBe("omit");
    expect(init.headers).toBeUndefined();
    return Response.json({
      subtitles: [
        { lang: "eng", url },
        { lang: "spa", url: "http://localhost/s.vtt" },
        { lang: "spa", url: url + "?x=bad" },
        { lang: "spa", url },
      ],
    });
  };
  for (let i = 0; i < 2; i++)
    expect(await addonTracks(input, get)).toEqual([
      { url, language: "es", sourceName: "TheSubtitleDB", sourceKind: "external" },
    ]);
  expect(requests).toHaveLength(1);
  expect(requests[0]).toEndWith("/subtitles/series/tt0012345:2:4/filename=1080p.BluRay.mkv.json");
  expect(requests[0]).not.toContain("Secret");
  expect(await addonTracks({ ...input, episode: 0 }, get)).toEqual([]);
});
test("only timed UTF-8 cues reach a player, with byte and host limits", async () => {
  const bytes = new TextEncoder().encode(cues);
  expect(decodeCues(bytes)).toContain("\nHola\n");
  expect(decodeCues(new TextEncoder().encode("WEBVTT\n\n<html>bad"))).toBeNull();
  const old = Uint8Array.from([...bytes.slice(0, -1), 0xe9]);
  expect(decodeCues(old, "windows-1252")).toContain("Holaé");
  expect(
    await downloadAddonFile(url, signal, async () => new Response(new Uint8Array(524289))),
  ).toBeNull();
  expect(await downloadAddonFile(url + "#bad", signal, async () => new Response(cues))).toBeNull();
  expect(await downloadAddonFile(url, signal, async () => new Response(cues))).toMatchObject({
    extension: "vtt",
  });
});
test("Wyzie gets first choice, then only a high-confidence anime map can ask the addon", async () => {
  const title = {
    id: "123",
    name: "Example",
    type: "series" as const,
    externalIds: { anilistId: "123", tmdbId: "4" },
  };
  const query = {
    title,
    episode: { season: 1, episode: 4 },
    mode: "anime" as const,
    stream: { url: "https://example.org", headers: {}, timestamp: 1 },
    language: "es",
    signal,
  };
  const config = {
    getRaw: () => ({ ...DEFAULT_CONFIG, wyzieApiKey: "fixture", subtitleAddon: true }),
  };
  const services = {
    config,
    catalogIdentityService: {
      cachedAnime: () => ({
        ...title.externalIds,
        imdbId: input.imdbId,
        tmdbSeason: 2,
        source: "arm" as const,
        confidence: "high" as const,
      }),
    },
  };
  const called: string[] = [];
  const wyzie = async () => {
    called.push("key");
    return {
      list: [{ url, language: "es" }],
      selected: url,
      failed: false,
      outcome: "ok" as const,
    };
  };
  const addon = async (request: Parameters<typeof addonTracks>[0]) => {
    called.push("addon");
    expect(request).toMatchObject({ season: 2, episode: 4, imdbId: input.imdbId });
    return [{ url, language: "es" }];
  };
  expect((await searchPlaybackSubtitles({ config }, query, wyzie, addon)).list).toEqual([]);
  expect(called).toEqual([]);
  await searchPlaybackSubtitles(services, query, wyzie, addon);
  expect(called).toEqual(["key"]);
  const miss = async () => ({ ...(await wyzie()), list: [{ url, language: "en" }] });
  await searchPlaybackSubtitles(services, query, miss, addon);
  expect(called).toEqual(["key", "key", "addon"]);
  await searchPlaybackSubtitles(
    { ...services, config: { getRaw: () => ({ ...DEFAULT_CONFIG, subtitleAddon: false }) } },
    query,
    miss,
    addon,
  );
  expect(called).toHaveLength(3);
});

test("manual permission covers one search and cannot turn on background lookups", async () => {
  const config = { getRaw: () => ({ ...DEFAULT_CONFIG, subtitleAddon: false }) };
  const query = {
    title: {
      type: "series" as const,
      id: "tmdb:1",
      name: "Example",
      externalIds: { imdbId: "tt0012345" },
    },
    episode: { season: 1, episode: 1 },
    mode: "series" as const,
    language: "es",
    signal,
    stream: { url: "https://example.org", headers: {}, timestamp: 1 },
  };
  let calls = 0;
  const addon = async () => {
    calls++;
    return [{ language: "es", url }];
  };
  expect(
    (await searchPlaybackSubtitles({ config }, { ...query, manual: true }, undefined, addon))
      .selected,
  ).toBe(url);
  expect((await searchPlaybackSubtitles({ config }, query, undefined, addon)).selected).toBeNull();
  expect(
    (
      await searchPlaybackSubtitles(
        { config },
        { ...query, manual: true, mode: "anime" },
        undefined,
        addon,
      )
    ).message,
  ).toContain("can't tell which episode this is");
  expect(
    (
      await searchPlaybackSubtitles(
        { config },
        { ...query, manual: true },
        undefined,
        async () => [],
      )
    ).message,
  ).toContain("Spanish");
  expect(calls).toBe(1);
});

test("a popular release for another episode cannot win or enter the returned subtitle list", async () => {
  const config = {
    getRaw: () => ({ ...DEFAULT_CONFIG, wyzieApiKey: "fixture", subtitleAddon: false }),
  };
  const list = ["Show.S01E04", "Show.S02E03", "Show.S02E04", "Show.WEB-DL"].map((release, i) => ({
    release,
    language: "es",
    url: "https://subs.example/" + i + ".vtt",
    downloadCount: i < 2 ? 10000 : 1,
  }));
  const result = await searchPlaybackSubtitles(
    { config },
    {
      title: { type: "series", name: "Show", id: "tmdb:1", externalIds: { tmdbId: "1" } },
      episode: { season: 2, episode: 4 },
      mode: "series",
      language: "es",
      signal,
      stream: { url: "https://video.example", timestamp: 1, headers: {} },
    },
    async () => ({ list, selected: null, failed: false, outcome: "ok" }),
  );
  expect(result.selected).toBe("https://subs.example/2.vtt");
  expect(result.list).toEqual(list.slice(2));
});
