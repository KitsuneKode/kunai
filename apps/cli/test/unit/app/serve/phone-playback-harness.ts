import { setSystemTime } from "bun:test";

import { PhonePlayback } from "@/app/serve/phone-playback";
import type {
  PhoneContainer,
  PhonePlaybackOptions,
  PhoneRequest,
} from "@/app/serve/phone-playback-types";
import type { StreamInfo, TitleInfo } from "@/domain/types";
import { createStreamGateway } from "@/infra/player/stream-gateway";
import { DEFAULT_CONFIG } from "@/services/persistence/ConfigStore";
import type { PlaybackResolveInput } from "@/services/playback/PlaybackResolveService";
import {
  HistoryRepository,
  PlaybackEventRepository,
  ProviderHealthRepository,
} from "@kunai/storage";
import type { CatalogIdGraph, ResolveErrorCode } from "@kunai/types";

import { createTempStoreRegistry } from "../../../helpers/temp-store";
import { makeStubProvider } from "./phone-test-fixtures";

const stores = createTempStoreRegistry();
export function cleanupPlayback() {
  setSystemTime();
  stores.cleanup();
}

export const FAILED = { message: "no", retryable: false, at: "2026-12-26T00:00:00.000Z" } as const;
export const MP4 = "\0\0\0\x20ftypisom-and-the-rest";
export const MKV = "\x1aE\xdf\xa3matroska";
export const SHOW: TitleInfo = {
  id: "tmdb:1",
  type: "series",
  name: "Demo Show",
  externalIds: { tmdbId: "1" },
};
const PROFILE = { audio: "original", subtitle: "en", quality: "best" } as const;

export const stream = (url: string, extra: Partial<StreamInfo> = {}): StreamInfo => ({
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
export function harness(input: {
  /** One with a `from` only comes from that source. */
  readonly streams: readonly (StreamInfo & { readonly from?: string })[];
  readonly sources?: readonly string[];
  readonly screenSources?: readonly string[];
  readonly graph?: CatalogIdGraph;
  /** `null` answers and then never sends a byte. */
  readonly files: Readonly<Record<string, string | readonly string[] | null>>;
  readonly wyzieApiKey?: string;
  readonly subtitleAddon?: boolean;
  readonly subtitleLanguage?: string;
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
      seriesLanguageProfile: { ...PROFILE, subtitle: input.subtitleLanguage ?? "en" },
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
      getRaw: () => ({
        ...DEFAULT_CONFIG,
        subtitleAddon: input.subtitleAddon === true,
        wyzieApiKey: input.wyzieApiKey ?? "",
      }),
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
