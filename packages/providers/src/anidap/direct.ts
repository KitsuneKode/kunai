import type { CoreProviderModule } from "@kunai/core";
import type {
  ProviderEpisodeListInput,
  ProviderEpisodeOption,
  ProviderResolveInput,
  ProviderRuntimeContext,
  ProviderSearchInput,
  ProviderSearchResult,
} from "@kunai/types";
import { ProviderHttpError } from "@kunai/types";
import { z } from "zod";

import { resolveAnimeAudioIntent } from "../shared/anime-audio-intent";
import { formatAnimeEpisodeLabel } from "../shared/anime-metadata";
import {
  resolveMultiSourceProvider,
  type MultiSourceEmptySourceInput,
  type MultiSourceResolvePayload,
  type MultiSourceStreamInput,
  type MultiSourceSubtitleInput,
} from "../shared/multi-source-resolver";
import {
  episodeNumberFromProviderIdentity,
  selectProviderEpisodeNumber,
} from "../shared/provider-episode-number";
import { createProviderJsonFetch } from "../shared/provider-json-fetch";
import { matchProviderCatalogTitle } from "../shared/provider-title-match";
import { normalizeIsoLanguageCode } from "../shared/subtitle-helpers";
import { CHROME_137_USER_AGENT } from "../shared/user-agent";
import { ANIDAP_PROVIDER_ID, anidapManifest } from "./manifest";

export { ANIDAP_PROVIDER_ID };

const GRAPHQL_URL = "https://graphql.anidap.lol/graphql";
const REST_BASE = "https://chad.anidap.lol/rest/api";
const SITE_ORIGIN = "https://anidap.lol";
const FETCH_TIMEOUT_MS = 20_000;
const SOURCE_SLOT_TIMEOUT_MS = 4_500;
const MAX_SOURCE_SLOTS = 6;
const USER_AGENT = CHROME_137_USER_AGENT;

const optionalString = z
  .string()
  .nullish()
  .transform((value) => value ?? undefined);
const optionalNumber = z
  .number()
  .nullish()
  .transform((value) => value ?? undefined);

const anidapCoverImageObjectSchema = z.object({
  large: z.string().optional(),
  extraLarge: z.string().optional(),
});

const anidapCoverImageSchema = z
  .union([
    z.string().transform((large): z.infer<typeof anidapCoverImageObjectSchema> => ({ large })),
    anidapCoverImageObjectSchema,
  ])
  .nullish();

const anidapAnimeNodeSchema = z.object({
  id: optionalString,
  anilistId: optionalNumber,
  malId: optionalNumber,
  titleRomaji: optionalString,
  titleEnglish: optionalString,
  titles: z
    .record(z.string(), z.string())
    .nullish()
    .transform((value) => value ?? undefined),
  episodeCount: optionalNumber,
  seasonYear: optionalNumber,
  format: optionalString,
  coverImage: anidapCoverImageSchema,
  bannerImage: optionalString,
  description: optionalString,
  popularity: optionalNumber,
  averageScore: optionalNumber,
});

type AnidapAnimeNode = z.infer<typeof anidapAnimeNodeSchema>;

interface AnidapEpisode {
  readonly number?: number;
  readonly titles?: Record<string, string>;
  readonly img?: string;
  readonly description?: string;
  readonly airDateUtc?: string;
  readonly hasDub?: boolean;
  readonly hasSub?: boolean;
}

const anidapServerEntrySchema = z.union([
  z.string().transform((id) => ({ id, tip: undefined, default: undefined })),
  z.object({
    id: z.string().optional(),
    default: z.boolean().optional(),
    tip: z.string().optional(),
  }),
]);

const anidapServersPayloadSchema = z.object({
  subProviders: z.array(anidapServerEntrySchema).optional(),
  dubProviders: z.array(anidapServerEntrySchema).optional(),
});

type AnidapServersPayload = z.infer<typeof anidapServersPayloadSchema>;

interface AnidapSourceEntry {
  readonly url?: string;
  readonly quality?: string;
  readonly type?: string;
}

interface AnidapTrack {
  readonly id?: string;
  readonly url?: string;
  readonly lang?: string;
  readonly label?: string;
  readonly kind?: string;
  readonly default?: boolean;
}

interface AnidapSourcesPayload {
  readonly sources?: readonly AnidapSourceEntry[];
  readonly tracks?: readonly AnidapTrack[] | null;
  readonly subtitles?: readonly AnidapTrack[];
  readonly headers?: Record<string, string>;
  readonly chapters?: readonly {
    readonly title?: string;
    readonly start?: number;
    readonly end?: number;
  }[];
  readonly intro?: { readonly start?: number; readonly end?: number };
  readonly outro?: { readonly start?: number; readonly end?: number };
}

interface AnidapServerSlot {
  readonly id: string;
  readonly mode: "sub" | "dub";
  readonly tip?: string;
  readonly isDefault: boolean;
}

const fetchJson = createProviderJsonFetch({
  providerId: ANIDAP_PROVIDER_ID,
  label: "Anidap",
  origin: SITE_ORIGIN,
  userAgent: USER_AGENT,
  timeoutMs: FETCH_TIMEOUT_MS,
});

const fetchSlotJson = createProviderJsonFetch({
  providerId: ANIDAP_PROVIDER_ID,
  label: "Anidap",
  origin: SITE_ORIGIN,
  userAgent: USER_AGENT,
  timeoutMs: SOURCE_SLOT_TIMEOUT_MS,
});

type AnidapGraphqlVariables = { readonly q: string } | { readonly value: number };

async function graphql<T>(
  context: ProviderRuntimeContext,
  query: string,
  variables: AnidapGraphqlVariables,
  stage: string,
  schema: z.ZodType<T>,
): Promise<T | null> {
  const payload = await fetchJson<{ data?: unknown; errors?: readonly { message?: string }[] }>(
    context,
    GRAPHQL_URL,
    stage,
    {
      method: "POST",
      body: JSON.stringify({ query, variables }),
      headers: { "Content-Type": "application/json" },
    },
  );
  if (payload?.errors?.length) {
    throw new ProviderHttpError({
      providerId: ANIDAP_PROVIDER_ID,
      stage,
      message: `Anidap GraphQL ${stage} failed: ${payload.errors[0]?.message ?? "unknown error"}`,
      code: "parse-failed",
      retryable: false,
    });
  }
  if (payload?.data === undefined) return null;
  const parsed = schema.safeParse(payload.data);
  if (!parsed.success) {
    throw new ProviderHttpError({
      providerId: ANIDAP_PROVIDER_ID,
      stage,
      message: `Anidap GraphQL ${stage} returned a shape Kunai does not read`,
      code: "parse-failed",
      retryable: false,
    });
  }
  return parsed.data;
}

const ANIME_FIELDS =
  "id anilistId malId titleRomaji titleEnglish episodeCount seasonYear format type coverImage bannerImage description popularity averageScore";

const anidapSearchDataSchema = z.object({
  searchAnime: z.object({ items: z.array(anidapAnimeNodeSchema).nullish() }).nullish(),
});
const anidapLookupDataSchema = z.object({ anime: anidapAnimeNodeSchema.nullish() });

async function searchRows(query: string, context: ProviderRuntimeContext) {
  const data = await graphql(
    context,
    `query($q:String!){ searchAnime(query:$q,limit:20,includeAdult:false){ items{ ${ANIME_FIELDS} } } }`,
    { q: query },
    "search",
    anidapSearchDataSchema,
  );
  return data?.searchAnime?.items ?? [];
}

async function lookupAnime(
  context: ProviderRuntimeContext,
  key: "anilistId" | "malId",
  value: number,
): Promise<AnidapAnimeNode | null> {
  const data = await graphql(
    context,
    `query($value:Int!){ anime(${key}:$value){ ${ANIME_FIELDS} } }`,
    { value },
    "catalog lookup",
    anidapLookupDataSchema,
  );
  return data?.anime ?? null;
}

function nativeId(title: ProviderResolveInput["title"] | ProviderEpisodeListInput["title"]) {
  const native = title.externalIds?.providerNativeIds?.[ANIDAP_PROVIDER_ID];
  if (native) return native;
  if (title.id.startsWith(`${ANIDAP_PROVIDER_ID}:`)) {
    return title.id.slice(ANIDAP_PROVIDER_ID.length + 1);
  }
  return undefined;
}

async function resolveSlug(
  title: ProviderResolveInput["title"] | ProviderEpisodeListInput["title"],
  context: ProviderRuntimeContext,
): Promise<string | null> {
  const direct = nativeId(title);
  if (direct) return direct;
  const anilistId = Number(title.externalIds?.anilistId ?? title.anilistId);
  if (Number.isFinite(anilistId) && anilistId > 0) {
    const bridged = context.titleBridge?.get({
      providerId: ANIDAP_PROVIDER_ID,
      catalogKind: "anime",
      catalogId: `anilist:${anilistId}`,
    });
    if (bridged) return bridged;
    const row = await lookupAnime(context, "anilistId", anilistId).catch(() => null);
    if (row?.id) {
      context.titleBridge?.set({
        providerId: ANIDAP_PROVIDER_ID,
        catalogKind: "anime",
        catalogId: `anilist:${anilistId}`,
        nativeId: row.id,
      });
      return row.id;
    }
  }
  const malId = Number(title.externalIds?.malId ?? title.malId);
  if (Number.isFinite(malId) && malId > 0) {
    const row = await lookupAnime(context, "malId", malId).catch(() => null);
    if (row?.id) return row.id;
  }

  const rows = await searchRows(title.title, context);
  const match = matchProviderCatalogTitle(
    rows.flatMap((row) =>
      row.id
        ? [
            {
              slug: row.id,
              title: row.titleRomaji ?? row.titleEnglish ?? "",
              englishTitle: row.titleEnglish,
              altNames: Object.values(row.titles ?? {}),
              year: row.seasonYear,
            },
          ]
        : [],
    ),
    { title: title.title, year: title.year, altNames: title.aliases },
  );
  return match?.slug ?? rows[0]?.id ?? null;
}

async function fetchEpisodes(slug: string, context: ProviderRuntimeContext) {
  const rows = await fetchJson<readonly AnidapEpisode[]>(
    context,
    `${REST_BASE}/episodes?id=${encodeURIComponent(slug)}`,
    "episode catalog",
  );
  return Array.isArray(rows) ? rows : [];
}

async function fetchServers(
  slug: string,
  episode: number,
  context: ProviderRuntimeContext,
): Promise<AnidapServerSlot[]> {
  const body = await fetchJson<unknown>(
    context,
    `${REST_BASE}/servers?id=${encodeURIComponent(slug)}&epNum=${episode}`,
    "server list",
  );
  const parsed = anidapServersPayloadSchema.safeParse(body);
  const data = parsed.success ? parsed.data : null;
  const slots: AnidapServerSlot[] = [];
  const append = (entries: AnidapServersPayload["subProviders"], mode: "sub" | "dub") => {
    for (const entry of entries ?? []) {
      if (!entry.id) continue;
      slots.push({ id: entry.id, mode, tip: entry.tip, isDefault: entry.default === true });
    }
  };
  append(data?.subProviders, "sub");
  append(data?.dubProviders, "dub");
  return slots;
}

async function fetchSources(
  context: ProviderRuntimeContext,
  input: { readonly slug: string; readonly episode: number; readonly slot: AnidapServerSlot },
): Promise<AnidapSourcesPayload | null> {
  const params = new URLSearchParams({
    id: input.slug,
    epNum: String(input.episode),
    type: input.slot.mode,
    providerId: input.slot.id,
  });
  return fetchSlotJson<AnidapSourcesPayload>(
    context,
    `${REST_BASE}/sources?${params.toString()}`,
    `sources ${input.slot.id}`,
  );
}

function xorHexEncode(value: string, keyByte: number): string {
  const bytes = new TextEncoder().encode(value);
  return [...bytes].map((byte) => (byte ^ keyByte).toString(16).padStart(2, "0")).join("");
}

/** Structural rewrites from Anidap's public player. Browser CORS proxies are not needed for mpv. */
export function transformAnidapSourceUrl(url: string, provider: string): string {
  if (provider === "shiro" && /^https?:\/\//i.test(url)) {
    return `https://hls.dramavideo.se/media/${xorHexEncode(url, 137)}&origin=https://kem.clvd.xyz/`;
  }
  let out = url;
  if (out.includes("vivibebe.site/public/stream/")) {
    out = out.replace(
      "https://vivibebe.site/public/stream/",
      "https://hawk.aniwatchtv.site/media/",
    );
  }
  if (out.startsWith("https://playeng.animeapps.top/r2/")) {
    out = `https://bd.aniwatchtv.site/media${out.replace(/https?:\/\/[^/]+/, "").replace("/r2", "")}`;
  }
  if (provider === "mochi") {
    out = out.replace("https://tools.fast4speed.rsvp", "https://mp4.24stream.xyz/storage");
  }
  if (provider === "beep") {
    if (/^https:\/\/bd\.(?:24stream\.xyz|aniwatchtv\.site)\/media/.test(out)) return out;
    if (out.startsWith("/")) return `https://bd.aniwatchtv.site/media${out.replace("/r2", "")}`;
    if (/^https?:\/\//i.test(out)) {
      return `https://bd.aniwatchtv.site/media${out.replace(/https?:\/\/[^/]+/, "").replace("/r2", "")}`;
    }
  }
  return out;
}

function collectProviderPayload(
  payload: AnidapSourcesPayload | null,
  slot: AnidapServerSlot,
  streams: MultiSourceStreamInput[],
  subtitles: MultiSourceSubtitleInput[],
): void {
  const sourceKey = `${slot.mode}-${slot.id}`;
  const sourceLabel = `${slot.mode === "dub" ? "Dub" : "Sub"} ${slot.id}`;
  const headers =
    payload?.headers && Object.keys(payload.headers).length > 0
      ? payload.headers
      : { Origin: SITE_ORIGIN, Referer: `${SITE_ORIGIN}/` };
  const tracks = payload?.tracks ?? payload?.subtitles ?? [];
  const subtitleLanguages = [
    ...new Set(
      tracks
        .filter(
          (track) =>
            track.kind !== "thumbnails" &&
            track.lang !== "thumbnails" &&
            track.label !== "thumbnails",
        )
        .map((track) => normalizeIsoLanguageCode(track.lang ?? track.label) ?? track.lang)
        .filter((language): language is string => Boolean(language)),
    ),
  ];
  for (const track of tracks) {
    if (!track.url || track.kind === "thumbnails" || track.url.includes(":///")) continue;
    subtitles.push({
      sourceKey,
      url: track.url,
      language: normalizeIsoLanguageCode(track.lang ?? track.label) ?? track.lang,
      label: track.label ?? track.lang,
      type: track.url,
    });
  }
  const timing: NonNullable<MultiSourceStreamInput["metadata"]> = {};
  const chapters = payload?.chapters ?? [];
  const intro = payload?.intro ?? chapters.find((chapter) => /intro/i.test(chapter.title ?? ""));
  const outro =
    payload?.outro ?? chapters.find((chapter) => /outro|ed\b|ending/i.test(chapter.title ?? ""));
  if (intro) timing.intro = { start: intro.start ?? 0, end: intro.end ?? 0 };
  if (outro) timing.outro = { start: outro.start ?? 0, end: outro.end ?? 0 };
  for (const source of payload?.sources ?? []) {
    if (!source.url || source.url.includes(":///")) continue;
    const url = transformAnidapSourceUrl(source.url, slot.id);
    if (!/^https?:\/\//i.test(url)) continue;
    const type = source.type?.toLowerCase() ?? "";
    streams.push({
      sourceKey,
      sourceLabel,
      url,
      qualityHint: source.quality,
      protocol:
        type.includes("mpegurl") || type.includes("m3u8")
          ? "hls"
          : type.includes("mp4")
            ? "mp4"
            : undefined,
      audioLanguages: [slot.mode === "dub" ? "en" : "ja"],
      presentation: slot.mode,
      subtitleDelivery: subtitleLanguages.length > 0 ? "external" : undefined,
      subtitleLanguages,
      headers,
      metadata: {
        audioMode: slot.mode,
        upstreamProvider: slot.id,
        upstreamTip: slot.tip,
        defaultServer: slot.isDefault,
        ...timing,
      },
    });
  }
}

type FallbackSlotsState = {
  askRemaining: () => Promise<MultiSourceResolvePayload | null>;
  triedRemaining: boolean;
};

async function fetchAnidapPayload(
  input: ProviderResolveInput,
  context: ProviderRuntimeContext,
  fallbackState: FallbackSlotsState,
): Promise<MultiSourceResolvePayload | null> {
  const slug = await resolveSlug(input.title, context);
  if (!slug) return null;
  const episode =
    episodeNumberFromProviderIdentity(input.episode, ANIDAP_PROVIDER_ID) ??
    selectProviderEpisodeNumber(input.episode);
  const [episodes, slots] = await Promise.all([
    fetchEpisodes(slug, context),
    fetchServers(slug, episode, context),
  ]);
  const episodeRow = episodes.find((row) => row.number === episode);
  if (!episodeRow) return null;
  const preferredSource = /^source:anidap:(sub|dub)[-_]([a-z0-9-]+)$/.exec(
    input.preferredSourceId ?? "",
  );
  const preferredMode =
    preferredSource?.[1] === "dub" ? "dub" : preferredSource?.[1] === "sub" ? "sub" : undefined;
  const mode =
    preferredMode ??
    resolveAnimeAudioIntent(
      input.preferredAudioLanguage ?? input.preferredPresentation ?? "original",
    ).catalogMode;
  if (mode === "dub" && episodeRow.hasDub === false) {
    throw new ProviderHttpError({
      providerId: ANIDAP_PROVIDER_ID,
      stage: "sources",
      message: `Anidap episode ${episode} has no dub audio`,
      code: "not-found",
      retryable: false,
    });
  }
  if (mode === "sub" && episodeRow.hasSub === false) {
    throw new ProviderHttpError({
      providerId: ANIDAP_PROVIDER_ID,
      stage: "sources",
      message: `Anidap episode ${episode} has no sub audio`,
      code: "not-found",
      retryable: false,
    });
  }

  let modeSlots = slots.filter((slot) => slot.mode === mode);
  const preferredServerId = preferredSource?.[2];
  modeSlots = [
    ...modeSlots.filter((slot) => slot.id === preferredServerId),
    ...modeSlots.filter((slot) => slot.id !== preferredServerId && slot.isDefault),
    ...modeSlots.filter((slot) => slot.id !== preferredServerId && !slot.isDefault),
  ];
  if (modeSlots.length === 0) return null;

  const streams: MultiSourceStreamInput[] = [];
  const subtitles: MultiSourceSubtitleInput[] = [];
  const emptySources: MultiSourceEmptySourceInput[] = [];
  const complete =
    input.intent === "refresh" ||
    Boolean(input.preferredSourceId) ||
    Boolean(input.preferredStreamId) ||
    Boolean(input.favoriteSourceNames?.length) ||
    input.startupPriority === "quality-first";
  const candidateSlots = modeSlots.slice(0, MAX_SOURCE_SLOTS);
  const fetchSlot = async (slot: AnidapServerSlot) => {
    try {
      return { slot, payload: await fetchSources(context, { slug, episode, slot }) };
    } catch {
      return { slot, payload: null };
    }
  };
  const collect = (slot: AnidapServerSlot, payload: AnidapSourcesPayload | null) => {
    const before = streams.length;
    collectProviderPayload(payload, slot, streams, subtitles);
    if (streams.length === before) {
      emptySources.push({
        sourceKey: `${slot.mode}-${slot.id}`,
        label: `${slot.mode === "dub" ? "Dub" : "Sub"} ${slot.id}`,
        metadata: { audioMode: slot.mode, upstreamProvider: slot.id, upstreamTip: slot.tip },
      });
    }
  };

  const externalIds = {
    anilistId: input.title.externalIds?.anilistId ?? input.title.anilistId,
    malId: input.title.externalIds?.malId ?? input.title.malId,
    providerNativeIds: { [ANIDAP_PROVIDER_ID]: slug },
  };
  const oppositeSlots = slots.filter((slot) => slot.mode !== mode);
  const appendOpposite = (target: MultiSourceEmptySourceInput[]) => {
    for (const slot of oppositeSlots) {
      target.push({
        sourceKey: `${slot.mode}-${slot.id}`,
        label: `${slot.mode === "dub" ? "Dub" : "Sub"} ${slot.id}`,
        metadata: { audioMode: slot.mode, upstreamProvider: slot.id, upstreamTip: slot.tip },
      });
    }
  };

  if (complete || candidateSlots.length <= 1) {
    fallbackState.triedRemaining = true;
    const results = await Promise.all(candidateSlots.map(fetchSlot));
    for (const { slot, payload } of results) collect(slot, payload);
  } else {
    // Ask the default slot first on automatic starts so we do not hammer slots
    // that currently return opaque tokens or risk 429s when the primary works.
    const [firstSlot, ...restSlots] = candidateSlots;
    fallbackState.askRemaining = async () => {
      if (fallbackState.triedRemaining || restSlots.length === 0 || context.signal?.aborted) {
        return null;
      }
      fallbackState.triedRemaining = true;
      const restStreams: MultiSourceStreamInput[] = [];
      const restSubtitles: MultiSourceSubtitleInput[] = [];
      const restEmpty: MultiSourceEmptySourceInput[] = [];
      const restResults = await Promise.all(restSlots.map(fetchSlot));
      for (const { slot, payload } of restResults) {
        const before = restStreams.length;
        collectProviderPayload(payload, slot, restStreams, restSubtitles);
        if (restStreams.length === before) {
          restEmpty.push({
            sourceKey: `${slot.mode}-${slot.id}`,
            label: `${slot.mode === "dub" ? "Dub" : "Sub"} ${slot.id}`,
            metadata: { audioMode: slot.mode, upstreamProvider: slot.id, upstreamTip: slot.tip },
          });
        }
      }
      if (restStreams.length === 0) return null;
      appendOpposite(restEmpty);
      return {
        streams: restStreams,
        subtitles: restSubtitles,
        emptySources: restEmpty,
        externalIds,
      };
    };
    if (firstSlot) {
      const firstResult = await fetchSlot(firstSlot);
      collect(firstResult.slot, firstResult.payload);
    }
    if (streams.length === 0 && restSlots.length > 0 && !context.signal?.aborted) {
      fallbackState.triedRemaining = true;
      const restResults = await Promise.all(restSlots.map(fetchSlot));
      for (const { slot, payload } of restResults) collect(slot, payload);
    }
  }
  appendOpposite(emptySources);

  return {
    streams,
    subtitles,
    emptySources,
    externalIds,
  };
}

export const anidapProviderModule: CoreProviderModule = {
  providerId: ANIDAP_PROVIDER_ID,
  manifest: anidapManifest,

  async search(
    input: ProviderSearchInput,
    context,
  ): Promise<readonly ProviderSearchResult[] | null> {
    let rows: readonly AnidapAnimeNode[];
    try {
      rows = await searchRows(input.query, context);
    } catch {
      return null;
    }
    return rows.slice(0, 40).map((row) => {
      const title = row.titleEnglish ?? row.titleRomaji ?? row.id ?? "Untitled";
      const cover = row.coverImage?.extraLarge ?? row.coverImage?.large;
      return {
        id: row.id ?? "",
        type: "series" as const,
        title,
        year: row.seasonYear ? String(row.seasonYear) : undefined,
        overview: row.description,
        posterPath: cover ?? null,
        metadataSource: "Anidap",
        rating: row.averageScore ? row.averageScore / 10 : null,
        popularity: row.popularity,
        episodeCount: row.episodeCount ?? undefined,
        subtitleAvailability: "softsub" as const,
        englishTitle: row.titleEnglish,
        nativeTitle: row.titleRomaji,
        externalIds: {
          anilistId: row.anilistId ? String(row.anilistId) : undefined,
          malId: row.malId ? String(row.malId) : undefined,
          providerNativeIds: row.id ? { [ANIDAP_PROVIDER_ID]: row.id } : undefined,
        },
        artwork: { posterUrl: cover, backdropUrl: row.bannerImage },
      };
    });
  },

  async listEpisodes(
    input: ProviderEpisodeListInput,
    context,
  ): Promise<readonly ProviderEpisodeOption[] | null> {
    try {
      const slug = await resolveSlug(input.title, context);
      if (!slug) return null;
      const episodes = await fetchEpisodes(slug, context);
      return episodes.flatMap((row) => {
        if (!row.number) return [];
        const title = row.titles?.en ?? row.titles?.["x-jat"] ?? row.titles?.ja;
        return [
          {
            index: row.number,
            label: formatAnimeEpisodeLabel(row.number, title),
            ...(title ? { name: title } : null),
            detail: `Episode ${row.number}`,
            totalEpisodeCount: episodes.length,
            providerEpisodeIdentity: { providerId: ANIDAP_PROVIDER_ID, value: `ep:${row.number}` },
            release: row.airDateUtc
              ? { airDate: row.airDateUtc, status: "released" as const }
              : undefined,
            artwork: row.img ? { thumbnailUrl: row.img } : undefined,
          },
        ];
      });
    } catch {
      return null;
    }
  },

  async resolve(input, context) {
    const fallbackState: FallbackSlotsState = {
      askRemaining: async () => null,
      triedRemaining: false,
    };
    const resolvePayload = (fetchPayload: () => Promise<MultiSourceResolvePayload | null>) =>
      resolveMultiSourceProvider({
        providerId: ANIDAP_PROVIDER_ID,
        label: "Anidap",
        input,
        context,
        supportedMediaKinds: ["anime"],
        unsupportedMessage: "Anidap only supports anime",
        traceMessage: "Resolved Anidap server-slot stream",
        requireVerifiedStream: true,
        // Every requested server needs a chance when the earlier ones refuse.
        maxGateProbes: MAX_SOURCE_SLOTS,
        fetchPayload,
      });
    const first = await resolvePayload(() => fetchAnidapPayload(input, context, fallbackState));
    if (first.status === "resolved" || fallbackState.triedRemaining || context.signal?.aborted) {
      return first;
    }
    const rest = await fallbackState.askRemaining();
    return rest ? await resolvePayload(async () => rest) : first;
  },
};
