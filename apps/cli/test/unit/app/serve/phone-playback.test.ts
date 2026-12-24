import { afterEach, describe, expect, test } from "bun:test";

import { PhonePlayback, type PhoneContainer, type PhoneRequest } from "@/app/serve/phone-playback";
import type { StreamInfo, TitleInfo } from "@/domain/types";
import { createStreamGateway } from "@/infra/player/stream-gateway";
import { DEFAULT_CONFIG } from "@/services/persistence/ConfigStore";
import type { PlaybackResolveInput } from "@/services/playback/PlaybackResolveService";
import { HistoryRepository, PlaybackEventRepository } from "@kunai/storage";

import { createTempStoreRegistry } from "../../../helpers/temp-store";

const stores = createTempStoreRegistry();
afterEach(() => stores.cleanup());

const MP4 = "\0\0\0\x20ftypisom-and-the-rest";
const MKV = "\x1aE\xdf\xa3matroska";
const SHOW: TitleInfo = {
  id: "tmdb:1",
  type: "series",
  name: "Demo Show",
  externalIds: { tmdbId: "1" },
};
const PROFILE = { audio: "original", subtitle: "en", quality: "best" } as const;

const stream = (url: string, extra: Partial<StreamInfo> = {}): StreamInfo => ({
  url,
  headers: { referer: "https://source.example/" },
  timestamp: 0,
  ...extra,
});

/** Real gateway, history and rules; only the sources and the network are made up. */
function harness(input: {
  readonly streams: readonly StreamInfo[];
  readonly files: Readonly<Record<string, string>>;
  readonly wyzieApiKey?: string;
}) {
  const db = stores.db(stores.dir("phone-playback"));
  const history = new HistoryRepository(db);
  const asked: PlaybackResolveInput[] = [];
  const fetched: { url: string; referer: string | null }[] = [];
  const saved: string[] = [];
  const container: PhoneContainer = {
    historyRepository: history,
    playbackEventRepository: new PlaybackEventRepository(db),
    providerRegistry: { getMetadata: () => undefined },
    diagnosticsService: { record: () => {} },
    config: {
      animeLanguageProfile: PROFILE,
      seriesLanguageProfile: PROFILE,
      movieLanguageProfile: PROFILE,
      youtubeLanguageProfile: PROFILE,
      autoNext: true,
      favoriteSources: [],
      quitNearEndThresholdMode: "credits-or-90-percent",
      recoveryMode: "guided",
      startupPriority: "balanced",
      getRaw: () => ({ ...DEFAULT_CONFIG, wyzieApiKey: input.wyzieApiKey ?? "" }),
    },
    playbackResolveWork: {
      resolve: async (request) => {
        asked.push(request);
        const blocked = new Set(request.blockedStreamUrls);
        return {
          stream: input.streams.find(({ url }) => !blocked.has(url)) ?? null,
          providerId: "demo",
        };
      },
    },
  };
  const phone = new PhonePlayback(container, {
    openGateway: () =>
      createStreamGateway({
        mounted: true,
        fetchImpl: async (url, init) => {
          fetched.push({ url, referer: new Headers(init.headers).get("referer") });
          const file = input.files[url];
          return file === undefined
            ? new Response("gone", { status: 404 })
            : new Response(Uint8Array.from(file, (letter) => letter.charCodeAt(0)));
        },
      }),
    onSaved: (titleId) => saved.push(titleId),
    searchSubtitles: async () => ({
      list: [{ url: "https://subs.example/en.srt", language: "en" }],
      selected: "https://subs.example/en.srt",
      failed: false,
      outcome: "ok",
    }),
  });
  const play = (request: Partial<PhoneRequest> = {}) =>
    phone.play({
      device: "phone",
      known: { title: SHOW, lane: "screen" },
      title: SHOW,
      episode: { season: 1, episode: 3 },
      providerId: "demo",
      start: 0,
      signal: new AbortController().signal,
      ...request,
    });
  const row = () =>
    history.getProgressForTitleIdentity(
      { id: SHOW.id, kind: "series", title: SHOW.name, externalIds: SHOW.externalIds },
      { season: 1, episode: 3 },
    );
  return { phone, play, row, asked, fetched, saved };
}

const A = "https://cdn.example/a.mkv";
const B = "https://cdn.example/b.mp4";
const C = "https://cdn.example/c.mp4";

describe("finding something a phone can play", () => {
  test("a stream mpv would take but a browser cannot is passed over", async () => {
    const { play, asked, fetched } = harness({
      streams: [stream(A), stream(B)],
      files: { [A]: MKV, [B]: MP4 },
    });
    const playing = await play();
    expect(playing?.kind).toBe("file");
    expect(asked.map(({ blockedStreamUrls }) => blockedStreamUrls)).toEqual([[], [A]]);
    // The source sees its own headers, and the phone never sees the source.
    expect(fetched.at(-1)).toEqual({ url: B, referer: "https://source.example/" });
    expect(playing?.media).toMatch(/^\/g\/[0-9a-f]{32}\/media$/);
  });

  test("nothing playable is null, not a guess", async () => {
    const { play } = harness({ streams: [stream(A)], files: { [A]: MKV } });
    expect(await play()).toBeNull();
  });

  test("a version that failed on the phone is not offered again", async () => {
    const { play, fetched } = harness({
      streams: [stream(B), stream(C)],
      files: { [B]: MP4, [C]: MP4 },
    });
    const first = await play();
    await play({ failed: first?.session });
    expect(fetched.map(({ url }) => url)).toEqual([B, C]);
  });

  test("addons are never asked", async () => {
    const { play, asked } = harness({ streams: [stream(B)], files: { [B]: MP4 } });
    await play();
    expect(asked[0]?.excludeStremioAddons).toBe(true);
  });

  test("subtitles the source lacks are searched for with the person's own key", async () => {
    const files = {
      [B]: MP4,
      "https://subs.example/en.srt": "1\n00:00:01,000 --> 00:00:02,000\nHi\n",
    };
    const without = await harness({ streams: [stream(B)], files }).play();
    expect(without).toMatchObject({ showSubtitles: false, subtitles: [] });
    const { play, phone } = harness({ streams: [stream(B)], files, wyzieApiKey: "key" });
    const playing = await play();
    expect(playing?.subtitles.map(({ label }) => label)).toEqual(["English"]);
    const answer = await phone.subtitle("phone", playing?.session ?? "", 0);
    expect(await answer.text()).toStartWith("WEBVTT");
    // Another device cannot read what this one is watching.
    expect((await phone.subtitle("tablet", playing?.session ?? "", 0)).status).toBe(404);
  });
});

describe("keeping the place", () => {
  const watching = async () => {
    const setup = harness({ streams: [stream(B)], files: { [B]: MP4 } });
    const session = (await setup.play())?.session ?? "";
    const tell = (state: "playing" | "paused" | "ended" | "stopped", position: number) =>
      setup.phone.progress("phone", { session, state, position, duration: 1_400 });
    return { ...setup, tell };
  };

  test("stopping partway saves it for every Kunai on this computer", async () => {
    const { tell, row, saved } = await watching();
    tell("playing", 0);
    tell("playing", 400);
    expect(tell("stopped", 412)).toBe(false);
    expect(row()).toMatchObject({ positionSeconds: 412, durationSeconds: 1_400, completed: false });
    expect(saved).toEqual([SHOW.id]);
  });

  test("a few seconds are not a watch", async () => {
    const { tell, row, saved } = await watching();
    tell("playing", 0);
    tell("stopped", 6);
    expect(row()).toBeUndefined();
    expect(saved).toEqual([]);
  });

  test("the end finishes the episode, and a stream that ends early does not", async () => {
    const early = await watching();
    early.tell("playing", 0);
    expect(early.tell("ended", 300)).toBe(false);
    expect(early.row()?.completed).toBe(false);
    const whole = await watching();
    whole.tell("playing", 0);
    expect(whole.tell("ended", 1_399)).toBe(true);
    expect(whole.row()?.completed).toBe(true);
  });

  test("a page that went away and came back goes on from there", async () => {
    const { tell, row } = await watching();
    tell("playing", 0);
    tell("stopped", 400);
    tell("playing", 400);
    tell("paused", 500);
    expect(row()?.positionSeconds).toBe(500);
  });

  test("another device cannot change it", async () => {
    const { phone, play, row } = harness({ streams: [stream(B)], files: { [B]: MP4 } });
    const session = (await play())?.session ?? "";
    phone.progress("tablet", { session, state: "playing", position: 0, duration: 1_400 });
    phone.progress("tablet", { session, state: "ended", position: 1_400, duration: 1_400 });
    expect(row()).toBeUndefined();
  });

  test("stopping Kunai saves what was playing and ends the stream", async () => {
    const { phone, play, row } = harness({ streams: [stream(B)], files: { [B]: MP4 } });
    const playing = await play();
    phone.progress("phone", {
      session: playing?.session ?? "",
      state: "playing",
      position: 700,
      duration: 1_400,
    });
    phone.close();
    expect(row()?.positionSeconds).toBe(700);
    const after = await phone.media(new Request(`http://phone${playing?.media}`));
    expect(after.status).toBe(404);
  });
});
