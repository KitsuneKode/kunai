import { afterEach, describe, expect, setSystemTime, test } from "bun:test";

import {
  PhonePlayback,
  type PhoneContainer,
  type PhonePlaybackOptions,
  type PhoneRequest,
} from "@/app/serve/phone-playback";
import type { StreamInfo, TitleInfo } from "@/domain/types";
import { createStreamGateway } from "@/infra/player/stream-gateway";
import { DEFAULT_CONFIG } from "@/services/persistence/ConfigStore";
import type { PlaybackResolveInput } from "@/services/playback/PlaybackResolveService";
import {
  HistoryRepository,
  PlaybackEventRepository,
  ProviderHealthRepository,
} from "@kunai/storage";
import type { CatalogIdGraph, ResolveErrorCode, StreamCandidate } from "@kunai/types";

import { createTempStoreRegistry } from "../../../helpers/temp-store";
import { makeStubProvider } from "./phone-test-fixtures";

const stores = createTempStoreRegistry();
afterEach(() => {
  setSystemTime();
  stores.cleanup();
});

const FAILED = { message: "no", retryable: false, at: "2026-12-26T00:00:00.000Z" } as const;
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

/** Sends the chunks one read at a time, as a network does. */
function inChunks(chunks: readonly string[]): ReadableStream<Uint8Array> {
  const left = [...chunks];
  return new ReadableStream(
    {
      pull(controller) {
        const next = left.shift();
        if (next === undefined) controller.close();
        else controller.enqueue(Uint8Array.from(next, (letter) => letter.charCodeAt(0)));
      },
    },
    { highWaterMark: 0 },
  );
}

/** Real gateway, history and rules; only the sources and the network are made up. */
function harness(input: {
  /** One with a `from` only comes from that source. */
  readonly streams: readonly (StreamInfo & { readonly from?: string })[];
  readonly sources?: readonly string[];
  readonly screenSources?: readonly string[];
  readonly graph?: CatalogIdGraph;
  /** `null` answers and then never sends a byte. */
  readonly files: Readonly<Record<string, string | readonly string[] | null>>;
  readonly wyzieApiKey?: string;
  readonly openingLimitMs?: number;
  readonly direct?: PhonePlaybackOptions["direct"];
  /** What a source without a stream says went wrong. */
  readonly failures?: Readonly<Record<string, ResolveErrorCode>>;
  readonly race?: PhonePlaybackOptions["race"];
  readonly timing?: PhonePlaybackOptions["timing"];
  /** Runs before a source answers, to hold it back. */
  readonly beforeAnswer?: (request: PlaybackResolveInput) => Promise<void>;
}) {
  const db = stores.db(stores.dir("phone-playback"));
  const history = new HistoryRepository(db);
  const asked: PlaybackResolveInput[] = [];
  const fetched: { url: string; referer: string | null }[] = [];
  const saved: string[] = [];
  const providerHealth = new ProviderHealthRepository(
    stores.db(stores.dir("phone-health"), "cache"),
  );
  const container: PhoneContainer = {
    historyRepository: history,
    playbackEventRepository: new PlaybackEventRepository(db),
    catalogIdentityService: { cachedAnime: () => input.graph },
    providerRegistry: {
      getMetadata: () => undefined,
      getCompatible: (_, lane) => {
        const screen = lane === "series" && input.screenSources;
        return (screen || input.sources || ["demo"]).map((id) =>
          makeStubProvider(id, {
            isAnimeProvider: !screen,
            catalogIdentity: screen ? "tmdb" : "anilist",
          }),
        );
      },
    },
    providerHealth,
    diagnosticsService: { record: () => {} },
    config: {
      animeLanguageProfile: PROFILE,
      seriesLanguageProfile: PROFILE,
      movieLanguageProfile: PROFILE,
      youtubeLanguageProfile: PROFILE,
      autoNext: true,
      skipCredits: false,
      skipIntro: true,
      skipRecap: false,
      favoriteSources: [],
      quitNearEndThresholdMode: "credits-or-90-percent",
      recoveryMode: "guided",
      startupPriority: "balanced",
      getRaw: () => ({ ...DEFAULT_CONFIG, wyzieApiKey: input.wyzieApiKey ?? "" }),
    },
    playbackResolveWork: {
      resolve: async (request) => {
        asked.push(request);
        await input.beforeAnswer?.(request);
        const blocked = new Set(request.blockedStreamUrls);
        const { providerId } = request;
        const code = input.failures?.[providerId];
        return {
          stream:
            input.streams.find(
              ({ url, from }) =>
                !blocked.has(url) && (from === undefined || from === request.providerId),
            ) ?? null,
          providerId: request.providerId,
          attempts: code
            ? [{ providerId, stream: null, failure: { ...FAILED, providerId, code } }]
            : [],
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
          if (file === null) return new Response(new ReadableStream());
          return file === undefined
            ? new Response("gone", { status: 404 })
            : new Response(inChunks(typeof file === "string" ? [file] : file));
        },
      }),
    onSaved: (titleId) => saved.push(titleId),
    openingLimitMs: input.openingLimitMs,
    direct: input.direct,
    race: input.race,
    timing: input.timing,
    searchSubtitles: async () => ({
      list: [{ url: "https://subs.example/en.srt", language: "en" }],
      selected: "https://subs.example/en.srt",
      failed: false,
      outcome: "ok",
    }),
  });
  const wanted = (request: Partial<PhoneRequest>): PhoneRequest => ({
    device: "phone",
    known: { title: SHOW, lane: "screen" },
    title: SHOW,
    episode: { season: 1, episode: 3 },
    providerId: "demo",
    start: 0,
    signal: new AbortController().signal,
    ...request,
  });
  const play = (request: Partial<PhoneRequest> = {}) => phone.play(wanted(request));
  const ready = (request: Partial<PhoneRequest> = {}) => phone.ready(wanted(request));
  const row = () =>
    history.getProgressForTitleIdentity(
      { id: SHOW.id, kind: "series", title: SHOW.name, externalIds: SHOW.externalIds },
      { season: 1, episode: 3 },
    );
  const elsewhere = (request: Partial<PhoneRequest> = {}) => phone.elsewhere(wanted(request));
  return { phone, play, elsewhere, ready, row, asked, fetched, saved, providerHealth };
}

const A = "https://cdn.example/a.mkv";
const B = "https://cdn.example/b.mp4";
const C = "https://cdn.example/c.mp4";

describe("finding something a phone can play", () => {
  test("a picked source is the only one asked, and a made-up one is not", async () => {
    const { play, asked } = harness({
      sources: ["demo", "other"],
      streams: [
        { ...stream(B), from: "demo" },
        { ...stream(C), from: "other" },
      ],
      files: { [B]: MP4, [C]: MP4 },
    });
    const playing = await play({ source: "other" });
    expect(playing?.sourceId).toBe("other");
    expect(playing?.sources.map(({ id }) => id)).toEqual(["demo", "other"]);
    expect(asked.map(({ providerId }) => providerId)).toEqual(["other"]);
    expect(await play({ source: "elsewhere" })).toBeNull();
  });

  test("a dub is asked for, and the phone is told what it really got", async () => {
    const { play, asked } = harness({
      streams: [stream(B, { audioLanguages: ["ja"] })],
      files: { [B]: MP4 },
    });
    const playing = await play({ audio: "dub", known: { title: SHOW, lane: "anime" } });
    expect(asked[0]?.audioPreference).toBe("dub");
    expect(playing?.audio).toBe("original");
  });

  test("the parts to skip are in seconds, and only the ones with an end", async () => {
    const { phone, play } = harness({
      streams: [stream(B)],
      files: { [B]: MP4 },
      timing: {
        resolve: async () => ({
          tmdbId: "1",
          type: "series",
          intro: [{ startMs: 30_000, endMs: 90_000 }],
          recap: [{ startMs: null, endMs: 20_000 }],
          credits: [{ startMs: 1_300_000, endMs: null }],
          preview: [],
        }),
      },
    });
    const session = (await play())?.session ?? "";
    const quiet = new AbortController().signal;
    expect(await phone.skips("phone", session, quiet)).toEqual([
      { kind: "recap", from: 0, to: 20, alone: false },
      { kind: "intro", from: 30, to: 90, alone: true },
    ]);
    expect(await phone.skips("another phone", session, quiet)).toEqual([]);
  });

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

  test("a source that answers and then goes silent is passed over", async () => {
    const silent = "https://cdn.example/silent";
    const film = "https://cdn.example/film";
    const { play } = harness({
      streams: [stream(silent), stream(film)],
      files: { [silent]: null, [film]: MP4 },
      openingLimitMs: 250,
    });
    expect((await play())?.kind).toBe("file");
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

  test("after a failure the other sources come before the same one again", async () => {
    const { play, asked } = harness({
      sources: ["demo", "empty", "other"],
      streams: [
        { ...stream(A), from: "demo" },
        { ...stream(B), from: "demo" },
        { ...stream(C), from: "other" },
      ],
      files: { [A]: MP4, [B]: MP4, [C]: MP4 },
    });
    const first = await play();
    const second = await play({ failed: first?.session });
    const third = await play({ failed: second?.session });
    expect(third?.source).toBe("demo");
    expect(asked.map(({ providerId }) => providerId)).toEqual(["demo", "empty", "other", "demo"]);
  });

  test("a format named only in the second chunk is still recognised", async () => {
    const { play } = harness({
      streams: [stream(B)],
      files: { [B]: [MP4.slice(0, 4), MP4.slice(4)] },
    });
    expect((await play())?.kind).toBe("file");
  });

  test("an older Play that answers late does not replace the newer one", async () => {
    const older = Promise.withResolvers<void>();
    let asks = 0;
    const { phone, play } = harness({
      streams: [stream(B)],
      files: { [B]: MP4 },
      beforeAnswer: () => ((asks += 1) === 1 ? older.promise : Promise.resolve()),
    });
    const first = play();
    const second = await play();
    older.resolve();
    expect(await first).toBeNull();
    const media = await phone.media(new Request(`http://phone${second?.media}`));
    expect(media.status).toBe(200);
  });

  test("a subtitle too large to be one is refused without reading it all", async () => {
    const { play, phone } = harness({
      streams: [stream(B, { subtitle: "https://subs.example/big.srt" })],
      files: {
        [B]: MP4,
        "https://subs.example/big.srt": Array.from({ length: 12 }, () => "x".repeat(1_024 * 1_024)),
      },
    });
    const playing = await play();
    const answer = await phone.subtitle("phone", playing?.session ?? "", 0);
    expect(answer.status).toBe(415);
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
    let order = 0;
    const tell = (
      state: "playing" | "paused" | "ended" | "stopped",
      position: number,
      sent = (order += 1),
    ) => setup.phone.progress("phone", { session, state, position, duration: 1_400, order: sent });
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

  test("a report that arrives after a newer one changes nothing", async () => {
    const { phone, tell, row } = await watching();
    tell("playing", 0, 1);
    tell("stopped", 412, 3);
    tell("playing", 400, 2);
    phone.close();
    expect(row()?.positionSeconds).toBe(412);
  });

  test("an address that was left works for a while, then no more", async () => {
    const { play, phone } = harness({ streams: [stream(B)], files: { [B]: MP4 } });
    const playing = await play();
    const status = async () =>
      (await phone.media(new Request(`http://phone${playing?.media}`))).status;
    const report = { session: playing?.session ?? "", duration: 1_400 };
    const left = new Date("2026-12-25T10:00:00.000Z");
    setSystemTime(left);
    phone.progress("phone", { ...report, state: "playing", position: 0, order: 1 });
    phone.progress("phone", { ...report, state: "ended", position: 1_400, order: 2 });
    setSystemTime(left.getTime() + 60_000);
    expect(await status()).toBe(200);
    setSystemTime(left.getTime() + 60 * 60_000);
    expect(await status()).toBe(404);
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
    phone.progress("tablet", { session, state: "playing", position: 0, duration: 1_400, order: 1 });
    phone.progress("tablet", {
      session,
      state: "ended",
      position: 1_400,
      duration: 1_400,
      order: 2,
    });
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
      order: 1,
    });
    phone.close();
    expect(row()?.positionSeconds).toBe(700);
    const after = await phone.media(new Request(`http://phone${playing?.media}`));
    expect(after.status).toBe(404);
  });
});

test("a source whose stream does not open keeps saying so", async () => {
  const { play, phone } = harness({
    sources: ["broken"],
    streams: [{ ...stream(B), from: "broken" }],
    files: {},
  });
  await play({ providerId: "broken" }).catch(() => null);
  expect(phone.asked("phone")).toEqual([{ source: "broken", state: "unplayable" }]);
});

test("what the web player plays is kept in the history", async () => {
  const { phone, elsewhere, row } = harness({ streams: [], files: {} });
  const session = elsewhere({ start: 61.5 })?.session ?? "";
  const report = { session, duration: 1_400 } as const;
  phone.progress("phone", { ...report, position: 62, state: "playing", order: 1 });
  phone.progress("phone", { ...report, position: 700, state: "playing", order: 2 });
  phone.stop("phone");
  expect(row()).toMatchObject({ positionSeconds: 700, completed: false });
});

describe("on the phone itself", () => {
  const site = (answers: Readonly<Record<string, string>>) =>
    (async (input: string | URL | Request) => {
      const file = answers[String(input)];
      return file === undefined
        ? new Response("no", { status: 403 })
        : new Response(file, { status: 206 });
    }) as typeof fetch;
  const race = { nextAfterMs: 5, patienceMs: 40, atOnce: 3 };

  test.each([true, false])(
    "a pinned timeout yields to another provider (direct %s)",
    async (direct) => {
      const { play, asked } = harness({
        sources: ["demo", "other"],
        streams: [
          { ...stream(B), from: "demo" },
          { ...stream(C), from: "other" },
        ],
        files: { [B]: MP4, [C]: MP4 },
        direct: direct ? { first: ["demo"], get: site({ [B]: MP4, [C]: MP4 }) } : undefined,
        race,
      });
      const answer = await play({ avoid: "demo", start: 123 });
      expect(asked[0]?.providerId).toBe("other");
      expect(answer).toMatchObject({ sourceId: "other", start: 123 });
    },
  );

  test.each([true, false])(
    "a failed catalog yields to a different player, but a manual choice still wins (direct %s)",
    async (direct) => {
      const sources = ["piratexplay", "animelok", "animesalt", "kaizoku"];
      const { play, asked } = harness({
        sources,
        streams: [
          { ...stream(A), from: "piratexplay" },
          { ...stream(B), from: "animelok" },
          { ...stream(C), from: "kaizoku" },
        ],
        files: { [A]: MP4, [B]: MP4, [C]: MP4 },
        direct: direct
          ? { first: sources, get: site({ [A]: MP4, [B]: MP4, [C]: MP4 }) }
          : undefined,
        race,
      });
      const first = await play({ providerId: "piratexplay" });
      expect(first?.sourceId).toBe("piratexplay");
      const retry = await play({ providerId: "piratexplay", failed: first?.session, start: 37 });
      expect(retry).toMatchObject({ sourceId: "kaizoku", start: 37 });
      expect(asked[1]?.failedStartupProviders).toEqual(["piratexplay"]);
      const manual = await play({ providerId: "piratexplay", source: "animelok" });
      expect(manual?.sourceId).toBe("animelok");
    },
  );

  test("an independent working source beyond the first ten still gets a turn", async () => {
    const sources = [...Array.from({ length: 10 }, (_, i) => "unavailable-" + i), "open"];
    const { play, asked } = harness({
      sources,
      streams: [{ ...stream(C), from: "open" }],
      files: { [C]: MP4 },
      race,
      direct: { first: sources, get: site({ [C]: MP4 }) },
    });
    expect(await play({ providerId: sources[0] })).toMatchObject({ sourceId: "open", direct: C });
    expect(asked).toHaveLength(11);
  });

  const anime = {
    ...SHOW,
    id: "anilist:9",
    isAnime: true,
    externalIds: { anilistId: "9", tmdbId: "1" },
  };
  const mapped = {
    title: anime,
    known: { title: anime, lane: "anime" },
    providerId: "anime1",
  } as const;
  const graph: CatalogIdGraph = {
    ...anime.externalIds,
    confidence: "high",
    source: "arm",
    tmdbSeason: 2,
  };

  test.each([true, false])(
    "linked anime can use a TV backup while retaining the anime episode (direct %s)",
    async (direct) => {
      const { play, asked } = harness({
        graph,
        sources: ["anime1"],
        screenSources: ["punkflix"],
        streams: [{ ...stream(C, { audioLanguages: ["ja"] }), from: "punkflix" }],
        files: { [C]: MP4 },
        race,
        direct: direct ? { first: ["punkflix", "anime1"], get: site({ [C]: MP4 }) } : undefined,
      });
      const result = await play(mapped);
      expect(result?.sourceId).toBe("punkflix");
      expect(asked.map((r) => r.providerId)).toEqual(["anime1", "punkflix"]);
      expect(asked[1]).toMatchObject({
        mode: "anime",
        episode: { season: 1, episode: 3 },
        recoveryMode: "manual",
      });
      expect(result?.sources.map((s) => s.id)).toEqual(["anime1", "punkflix"]);
    },
  );

  test("unknown or mismatched anime mappings cannot unlock a TV source even when pinned", async () => {
    for (const patch of [
      { confidence: "low" as const },
      { tmdbSeason: undefined },
      { tmdbSeason: 0 },
      { tmdbId: "2" },
      { anilistId: "11" },
      { tmdbMedia: "movie" as const },
    ]) {
      const { play, asked } = harness({
        graph: { ...graph, ...patch },
        sources: ["anime1"],
        screenSources: ["punkflix"],
        streams: [],
        files: {},
        race,
        direct: { first: ["punkflix"], get: site({}) },
      });
      expect(await play({ ...mapped, source: "punkflix" })).toBeNull();
      expect(asked).toHaveLength(0);
    }
  });

  test("dedicated sources get the first three turns, then a compatible backup", async () => {
    const { play, asked } = harness({
      graph,
      sources: ["anime1", "anime2", "anime3", "anime4"],
      screenSources: ["vidrock", "movy", "kaizoku-films"],
      streams: [],
      files: {},
      race,
      direct: { first: ["vidrock", "movy"], get: site({}) },
    });
    await play(mapped);
    expect(asked.map((r) => r.providerId)).toEqual([
      "anime1",
      "anime2",
      "anime3",
      "movy",
      "anime4",
      "vidrock",
    ]);
  });

  test("a bilingual backup keeps the requested track and stays pinned", async () => {
    const { play, asked } = harness({
      graph,
      sources: ["anime1"],
      screenSources: ["punkflix"],
      streams: [{ ...stream(C, { audioLanguages: ["jpn", "eng"] }), from: "punkflix" }],
      files: { [C]: MP4 },
      race,
      direct: { first: ["punkflix"], get: site({ [C]: MP4 }) },
    });
    const result = await play({ ...mapped, audio: "dub", source: "punkflix" });
    expect(result?.audio).toBe("dub");
    expect(asked.map((r) => r.providerId)).toEqual(["punkflix"]);
  });

  test("a requested dub cannot silently become a Japanese-only TV stream", async () => {
    const { play, asked, phone } = harness({
      graph,
      sources: ["anime1"],
      screenSources: ["punkflix"],
      streams: [{ ...stream(C, { audioLanguages: ["ja"] }), from: "punkflix" }],
      files: { [C]: MP4 },
      race,
      direct: { first: ["punkflix"], get: site({ [C]: MP4 }) },
    });
    expect(await play({ ...mapped, audio: "dub" })).toBeNull();
    expect(phone.asked("phone")).toContainEqual({ source: "punkflix", state: "audio" });
    expect(asked.map((r) => r.providerId)).toEqual(["anime1", "punkflix"]);
  });

  test("the first round covers independent players before repeating a shared host", async () => {
    const sources = ["piratexplay", "animelok", "animesalt", "other"];
    const { play, asked } = harness({
      sources,
      streams: [],
      files: {},
      race,
      direct: { first: sources, get: site({}) },
    });
    await play({ providerId: "piratexplay" });
    expect(asked.map((r) => r.providerId)).toEqual([
      "piratexplay",
      "other",
      "animelok",
      "animesalt",
    ]);
  });

  test("a stream its own player opens wins over one that needs Kunai", async () => {
    const { play, phone } = harness({
      sources: ["picky", "open"],
      streams: [
        { ...stream(B), from: "picky" },
        { ...stream(C), from: "open" },
      ],
      files: { [B]: MP4, [C]: MP4 },
      race,
      direct: { first: [], get: site({ [C]: MP4 }) },
    });
    expect(await play({ providerId: "picky" })).toMatchObject({ source: "open", direct: C });
    expect(phone.asked("phone")).toEqual([
      { source: "picky", state: "found" },
      { source: "open", state: "found" },
    ]);
  });

  test("a source's quicker server wins over the one it picked, in the same version", async () => {
    const listed = (id: string, url: string, more: Partial<StreamCandidate> = {}) => ({
      id,
      providerId: "open",
      url,
      protocol: "mp4" as const,
      confidence: 1,
      cachePolicy: { ttlClass: "stream-manifest" as const, scope: "local" as const, keyParts: [] },
      ...more,
    });
    const held = Promise.withResolvers<Response>();
    const quick = site({ [A]: MP4, [C]: MP4 });
    const stalled = "https://cdn.example/stalled.mp4";
    const probes: string[] = [];
    const { play } = harness({
      sources: ["open"],
      streams: [
        {
          ...stream(B),
          from: "open",
          providerResolveResult: {
            status: "resolved",
            providerId: "open",
            selectedStreamId: "closed",
            streams: [
              listed("closed", B),
              listed("dubbed", A, { audioLanguages: ["en"] }),
              listed("stalled", stalled),
              listed("quick", C),
            ],
            subtitles: [],
            trace: {
              id: "trace",
              startedAt: FAILED.at,
              title: { id: SHOW.id, kind: "series", title: SHOW.name },
              cacheHit: false,
              steps: [],
              failures: [],
            },
            failures: [],
          },
        },
      ],
      files: { [A]: MP4, [B]: MP4, [C]: MP4 },
      race,
      direct: {
        first: [],
        get: Object.assign(
          async (url: string | Request | URL, init?: RequestInit) => {
            probes.push(String(url));
            return String(url) === stalled ? held.promise : quick(url, init);
          },
          { preconnect: quick.preconnect },
        ),
      },
    });
    const result = play({ providerId: "open" });
    try {
      // The other probes use in-memory responses. No network or timer is needed.
      const first = await Promise.race([
        result,
        new Promise<null>((done) => setImmediate(() => done(null))),
      ]);
      expect(first).toMatchObject({ source: "open", direct: C });
      expect(probes).toContain(stalled);
      expect(probes).not.toContain(A);
    } finally {
      held.resolve(new Response("", { status: 404 }));
      await result;
    }
  });

  test("one that needs Kunai is used when nothing better comes", async () => {
    const { play, phone } = harness({
      sources: ["empty", "picky"],
      streams: [{ ...stream(B), from: "picky" }],
      files: { [B]: MP4 },
      race,
      direct: { first: ["empty"], get: site({}) },
    });
    const playing = await play({ providerId: "picky" });
    expect(playing).toMatchObject({ source: "picky" });
    expect(playing?.direct).toBeUndefined();
    expect(phone.asked("phone")[0]).toEqual({ source: "empty", state: "nothing" });
  });

  test("a source that never answers does not hold the film back", async () => {
    const { play, asked } = harness({
      sources: ["slow", "open"],
      streams: [{ ...stream(C), from: "open" }],
      files: { [C]: MP4 },
      race,
      direct: { first: ["slow"], get: site({ [C]: MP4 }) },
      beforeAnswer: ({ providerId }) =>
        providerId === "slow" ? new Promise(() => {}) : Promise.resolve(),
    });
    expect((await play({ providerId: "open" }))?.direct).toBe(C);
    expect(asked[0]?.signal.aborted).toBe(true);
    // Each source answers for itself: the others are already being asked.
    expect(asked.map(({ recoveryMode }) => recoveryMode)).toEqual(["manual", "manual"]);
  });

  test("a site that did not answer is told apart from one without the title", async () => {
    const { play, phone, providerHealth } = harness({
      sources: ["cut-off", "without", "denied", "busy", "broken"],
      streams: [{ ...stream(B), from: "broken" }],
      files: {},
      failures: {
        "cut-off": "timeout",
        without: "not-found",
        denied: "blocked",
        busy: "rate-limited",
      },
      race,
      direct: { first: ["cut-off", "without", "denied", "busy"], get: site({}) },
    });
    expect(await play({ providerId: "broken" })).toBeNull();
    expect(phone.asked("phone")).toEqual([
      { source: "cut-off", state: "timeout" },
      { source: "without", state: "nothing" },
      { source: "denied", state: "blocked" },
      { source: "busy", state: "busy" },
      { source: "broken", state: "unplayable" },
    ]);
    // The next search knows that its stream could not be watched.
    expect(providerHealth.get("broken")?.consecutiveFailures).toBe(1);
  });

  test("sources that work here come first, and ones that keep failing last", async () => {
    const { play, asked, providerHealth } = harness({
      sources: ["cut-off", "new", "slow", "quick"],
      streams: [],
      files: {},
      race,
      direct: { first: ["cut-off", "new", "slow", "quick"], get: site({}) },
    });
    const checkedAt = new Date().toISOString();
    providerHealth.set({
      providerId: "cut-off",
      status: "down",
      consecutiveFailures: 6,
      checkedAt,
    });
    providerHealth.set({
      providerId: "slow",
      status: "healthy",
      medianResolveMs: 4_000,
      checkedAt,
    });
    providerHealth.set({ providerId: "quick", status: "healthy", medianResolveMs: 900, checkedAt });
    await play({ providerId: "new" });
    expect(asked.map(({ providerId }) => providerId)).toEqual(["quick", "slow", "new", "cut-off"]);
  });

  test("a source that just failed once or failed to open goes behind healthy ones on the phone, and heals when it plays", async () => {
    const { play, phone, asked, providerHealth } = harness({
      sources: ["flaky", "steady"],
      streams: [
        { ...stream(B), from: "flaky" },
        { ...stream(C), from: "steady" },
      ],
      files: { [B]: MP4, [C]: MP4 },
      direct: { first: ["flaky", "steady"], get: site({ [B]: MP4, [C]: MP4 }) },
      race: { nextAfterMs: 25, patienceMs: 40, atOnce: 1 },
    });
    const checkedAt = new Date().toISOString();
    providerHealth.set({
      providerId: "flaky",
      status: "healthy",
      consecutiveFailures: 1,
      checkedAt,
    });
    const first = await play({ providerId: "flaky" });
    expect(first?.sourceId).toBe("steady");
    expect(asked.map(({ providerId }) => providerId)).toEqual(["steady"]);

    // A stream-level failure on steady also yields to flaky once flaky heals via a real play.
    const manual = await play({ source: "flaky" });
    expect(manual?.sourceId).toBe("flaky");
    phone.progress("phone", {
      session: manual!.session,
      state: "playing",
      position: 5,
      duration: 600,
      order: 1,
    });
    expect(providerHealth.get("flaky")?.consecutiveFailures).toBe(0);
    expect(providerHealth.get("flaky")?.lastStreamFailed).toBe(false);
    asked.length = 0;
    const healed = await play({ providerId: "flaky" });
    expect(healed?.sourceId).toBe("flaky");
    expect(asked.map(({ providerId }) => providerId)).toEqual(["flaky"]);
  });

  test("opening a title finds a stream ahead, from two sources at the most", async () => {
    const { ready, phone, asked } = harness({
      sources: ["empty", "without", "third"],
      streams: [{ ...stream(C), from: "third" }],
      files: {},
      direct: { first: ["empty", "without", "third"], get: site({}) },
    });
    await ready();
    expect(asked.map(({ providerId }) => providerId)).toEqual(["empty", "without"]);
    // Nothing is being played, so there is nothing to show either.
    expect(phone.asked("phone")).toEqual([]);
  });
});

test("the fifth attempt can still play a different file from the configured source", async () => {
  const { play, asked } = harness({
    sources: ["demo", "a", "b", "c", "d", "e", "f"],
    streams: [
      { ...stream(B), from: "demo" },
      { ...stream(C), from: "demo" },
    ],
    files: { [B]: MP4, [C]: MP4 },
  });
  const first = await play();
  const second = await play({ failed: first?.session });
  expect(second?.sourceId).toBe("demo");
  expect(asked.at(-1)?.recoveryMode).toBe("manual");
  expect(asked.map((item) => item.providerId)).toEqual(["demo", "a", "b", "c", "d", "demo"]);
});

test("release before the first picture revokes just that device session without recording progress", async () => {
  const { play, phone, row } = harness({ streams: [stream(B)], files: { [B]: MP4 } });
  const first = await play();
  if (!first) throw new Error("missing first session");
  const status = async (media: string) =>
    (await phone.media(new Request("http://phone" + media))).status;
  phone.release("other", first.session);
  expect(await status(first.media)).toBe(200);
  phone.release("phone", first.session);
  expect(await status(first.media)).toBe(404);
  expect(row()).toBeFalsy();
  const second = await play();
  if (!second) throw new Error("missing second session");
  phone.release("phone", first.session);
  expect(await status(second.media)).toBe(200);
  phone.close();
});
